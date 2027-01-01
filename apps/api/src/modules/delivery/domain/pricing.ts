import {
  addMoney,
  money,
  scaleMoney,
  subtractMoney,
  type Money,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { DeliveryDomainError } from './errors';
import type {
  MarketDeliverySettings,
  Surcharges,
  VehicleRate,
  WaitingCharge,
  Weekday,
} from './market-settings';
import type { Parcel } from './parcel';
import type { DeliveryMode } from './schedule';
import { VEHICLE_TYPES, type VehicleType } from './vehicle';

export interface PriceBreakdown {
  readonly base: Money;
  readonly distance: Money;
  readonly coldChain: Money;
  /** Zero or negative. */
  readonly scheduledDiscount: Money;
  /** What lifts base plus distance to the Market's minimum fare; zero when above it. */
  readonly minimumFare: Money;
  /** Peak-hours surcharge: a share of the price after the discount; zero outside peak. */
  readonly peak: Money;
  /** Bad-weather surcharge, while a dispatcher has it switched on. */
  readonly weather: Money;
  /** Public-holiday surcharge, a fixed amount on the Market's holiday dates. */
  readonly holiday: Money;
  /** A return booking's fee (package 102); absent on every other delivery. */
  readonly returnFee?: Money;
}

/** The fee the merchant pays for one delivery, fixed before booking. */
export interface DeliveryQuote {
  readonly vehicle: VehicleType;
  readonly distanceMetres: number;
  /**
   * True when the distance is the straight line times a road factor, not a road route: the map
   * provider was slow or down. The price is still binding for this quote.
   */
  readonly distanceEstimated: boolean;
  readonly breakdown: PriceBreakdown;
  /** What the merchant pays, tax included. */
  readonly total: Money;
  /** The tax inside `total`. */
  readonly tax: Money;
}

export interface QuoteRequest {
  readonly parcel: Parcel;
  readonly distanceMetres: number;
  /** See {@link DeliveryQuote.distanceEstimated}; false when left out. */
  readonly distanceEstimated?: boolean;
  readonly mode: DeliveryMode;
  /**
   * When the delivery happens, for the surcharges: a scheduled delivery's window start, an
   * on-demand delivery's booking. Absent, only the weather surcharge can apply.
   */
  readonly at?: Temporal.Instant;
  /** Ask for a specific vehicle; otherwise the cheapest one that can carry the parcel. */
  readonly vehicle?: VehicleType;
}

const BASIS_POINTS = 10_000n;

export function priceDelivery(
  settings: MarketDeliverySettings,
  request: QuoteRequest,
): DeliveryQuote {
  const candidates = VEHICLE_TYPES.filter(
    (type) => request.vehicle === undefined || type === request.vehicle,
  )
    .flatMap((type) => {
      const rate = settings.rateCard.vehicles[type];
      return rate && canCarry(rate, request) ? [quoteFor(settings, type, rate, request)] : [];
    })
    .sort((a, b) =>
      a.total.amount < b.total.amount ? -1 : a.total.amount > b.total.amount ? 1 : 0,
    );

  const cheapest = candidates[0];
  if (!cheapest) {
    throw new DeliveryDomainError(
      'quote.no-vehicle',
      request.vehicle
        ? `A ${request.vehicle} cannot carry this parcel over this distance`
        : 'No vehicle in this Market can carry this parcel over this distance',
    );
  }
  return cheapest;
}

function canCarry(rate: VehicleRate, request: QuoteRequest): boolean {
  return (
    request.distanceMetres <= rate.maxDistanceMetres &&
    request.parcel.weightGrams <= rate.maxWeightGrams &&
    request.parcel.volumeLitres <= rate.maxVolumeLitres &&
    rate.temperatures.includes(request.parcel.temperature)
  );
}

function quoteFor(
  settings: MarketDeliverySettings,
  vehicle: VehicleType,
  rate: VehicleRate,
  request: QuoteRequest,
): DeliveryQuote {
  const currency = settings.currency;
  const minor = (amount: number) => money(BigInt(amount), currency);
  const base = minor(rate.baseFee);
  // Rounded half-up, as every rate in the kernel (marketplace ADR-0007 decision 2).
  const distance = scaleMoney(minor(rate.perKm), BigInt(request.distanceMetres), 1000n);
  const fare = addMoney(base, distance);
  const floor = minor(settings.rateCard.minimumFare);
  const minimumFare = fare.amount < floor.amount ? subtractMoney(floor, fare) : minor(0);
  const coldChain = minor(settings.rateCard.coldChainSurcharge[request.parcel.temperature]);
  const beforeDiscount = addMoney(addMoney(fare, minimumFare), coldChain);
  const discount =
    request.mode === 'scheduled'
      ? scaleMoney(beforeDiscount, BigInt(settings.rateCard.scheduledDiscountBps), BASIS_POINTS)
      : minor(0);
  const discounted = subtractMoney(beforeDiscount, discount);
  const applying =
    request.at === undefined
      ? {
          peakBps: 0,
          weatherBps: settings.surcharges.weather.active ? settings.surcharges.weather.bps : 0,
          holidayAmount: 0,
        }
      : surchargesAt(settings.surcharges, request.at, settings.timezone);
  const share = (bps: number) =>
    bps > 0 ? scaleMoney(discounted, BigInt(bps), BASIS_POINTS) : minor(0);
  const peak = share(applying.peakBps);
  const weather = share(applying.weatherBps);
  const holiday = minor(applying.holidayAmount);
  const price = addMoney(addMoney(addMoney(discounted, peak), weather), holiday);

  // A rate card states prices the way the Market quotes them: tax-inclusive or not.
  const rateBps = BigInt(settings.taxRateBps);
  const tax = settings.pricesIncludeTax
    ? scaleMoney(price, rateBps, BASIS_POINTS + rateBps)
    : scaleMoney(price, rateBps, BASIS_POINTS);
  const total = settings.pricesIncludeTax ? price : addMoney(price, tax);

  return {
    vehicle,
    distanceMetres: request.distanceMetres,
    distanceEstimated: request.distanceEstimated ?? false,
    breakdown: {
      base,
      distance,
      coldChain,
      scheduledDiscount: subtractMoney(minor(0), discount),
      minimumFare,
      peak,
      weather,
      holiday,
    },
    total,
    tax,
  };
}

const WEEKDAY_OF: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

/** The surcharges that apply at an instant, read in the Market's zone. */
export interface ApplyingSurcharges {
  readonly peakBps: number;
  readonly weatherBps: number;
  readonly holidayAmount: number;
}

/**
 * Which surcharges apply at `at`: peak when its local time falls in a window of its weekday
 * (start included, end excluded), weather while switched on, holiday on a listed local date.
 */
export function surchargesAt(
  surcharges: Surcharges,
  at: Temporal.Instant,
  timeZone: string,
): ApplyingSurcharges {
  const local = at.toZonedDateTimeISO(timeZone);
  const day = WEEKDAY_OF[local.dayOfWeek - 1] as Weekday;
  const time = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
  const date = local.toPlainDate().toString();
  const inPeak = surcharges.peak.windows.some(
    (window) => window.days.includes(day) && window.start <= time && time < window.end,
  );
  return {
    peakBps: inPeak ? surcharges.peak.bps : 0,
    weatherBps: surcharges.weather.active ? surcharges.weather.bps : 0,
    holidayAmount: surcharges.holiday.dates.some((item) => item.date === date)
      ? surcharges.holiday.amount
      : 0,
  };
}

/**
 * What a delivery's waiting costs the merchant, tax as the rate card states prices: the whole
 * minutes at each stop beyond the free minutes, both stops together capped, at the rate per
 * minute. Undefined when nothing is charged (no rate, or no minute beyond the free ones).
 * Arrivals are the courier's own reports, so the cap bounds what a false report can cost.
 */
export function waitingCharge(
  settings: Pick<MarketDeliverySettings, 'currency' | 'pricesIncludeTax' | 'taxRateBps'>,
  rule: WaitingCharge,
  waited: { readonly pickupSeconds: number; readonly dropoffSeconds: number },
): { readonly minutes: number; readonly total: Money; readonly tax: Money } | undefined {
  if (rule.perMinute <= 0) return undefined;
  const beyond = (seconds: number) => Math.max(0, Math.floor(seconds / 60) - rule.freeMinutes);
  const minutes = Math.min(
    beyond(waited.pickupSeconds) + beyond(waited.dropoffSeconds),
    rule.maxChargedMinutes,
  );
  if (minutes <= 0) return undefined;
  const price = money(BigInt(rule.perMinute) * BigInt(minutes), settings.currency);
  const rateBps = BigInt(settings.taxRateBps);
  const tax = settings.pricesIncludeTax
    ? scaleMoney(price, rateBps, BASIS_POINTS + rateBps)
    : scaleMoney(price, rateBps, BASIS_POINTS);
  const total = settings.pricesIncludeTax ? price : addMoney(price, tax);
  return { minutes, total, tax };
}
