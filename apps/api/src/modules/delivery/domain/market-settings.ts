import type { MarketId } from '@mondapac-drive/shared-kernel';
import type { ConsolidationSettings } from './consolidation';
import type { ScanningSettings } from './parcel-scanning';
import type { ReturnsSettings } from './returns-settings';
import type { VerificationSettings } from './verification';
import type { Temperature } from './parcel';
import type { VehicleType } from './vehicle';

/** Whether ready gating holds on-demand offers (`on`), only measures (`shadow`), or neither. */
export type ReadyGating = 'off' | 'shadow' | 'on';

/** The seller SLA (package 101, config `delivery.sellers.sla`); minutes and whole percents. */
export interface SellerSlaSettings {
  readonly readyGating: ReadyGating;
  /** The prep time of a booking that names none; 0 gives such a booking no ready time. */
  readonly defaultPrepMinutes: number;
  /** The longest prep time a booking may name. */
  readonly maxPrepMinutes: number;
  /** Offers go out this many minutes before the ready time while gating is on. */
  readonly offerLeadMinutes: number;
  /** A ready signal within the promised time plus this counts as on time. */
  readonly prepGraceMinutes: number;
  readonly prepOnTimeTargetPercent: number;
  readonly notReadyMaxPercent: number;
  readonly waitTargetMinutes: number;
}

/** What a quote tells beside its price (package 109, config `delivery.quoteTerms`). */
export interface QuoteTerms {
  /** The quote's `expiresAt` is this many minutes after it. */
  readonly validMinutes: number;
  /** An on-demand quote's pickup ETA, minutes. */
  readonly pickupEtaMinutes: number;
  /** The speed the drop-off ETA takes over the quoted distance. */
  readonly averageSpeedKmh: number;
  /** Minutes at the drop-off added to its ETA. */
  readonly dropoffStopMinutes: number;
}

/** One vehicle's prices and limits. Money values are minor units of the Market's currency. */
export interface VehicleRate {
  readonly baseFee: number;
  readonly perKm: number;
  readonly maxDistanceMetres: number;
  readonly maxWeightGrams: number;
  readonly maxVolumeLitres: number;
  readonly temperatures: readonly Temperature[];
}

/** One day's opening, local `HH:MM` times, `open` before `close`; null when closed all day. */
export type DayHours = { readonly open: string; readonly close: string } | null;

/** The Market's opening hours by weekday (Monday first) and its closed dates (`YYYY-MM-DD`). */
export interface OperatingHours {
  readonly week: Readonly<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', DayHours>>;
  readonly closedDates: readonly { readonly date: string; readonly label: string }[];
}

export type Weekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

/** Waiting at the stops, charged to the merchant: minutes beyond the free ones, capped. */
export interface WaitingCharge {
  readonly freeMinutes: number;
  /** Minor units per whole minute; 0 charges nothing. */
  readonly perMinute: number;
  readonly maxChargedMinutes: number;
}

/** The Market's surcharges; local times and dates in its zone. */
export interface Surcharges {
  readonly peak: {
    readonly bps: number;
    readonly windows: readonly {
      readonly days: readonly Weekday[];
      readonly start: string;
      readonly end: string;
    }[];
  };
  readonly weather: { readonly bps: number; readonly active: boolean };
  readonly holiday: {
    readonly amount: number;
    readonly dates: readonly { readonly date: string; readonly label: string }[];
  };
}

/**
 * Everything about delivery that differs by Market: the `delivery` and `tax` sections and the
 * conventions of `config/markets/<CODE>.json`, read through the platform's MarketRegistry.
 */
export interface MarketDeliverySettings {
  readonly marketId: MarketId;
  readonly currency: string;
  readonly timezone: string;
  readonly pricesIncludeTax: boolean;
  readonly taxRateBps: number;
  readonly rateCard: {
    readonly vehicles: Partial<Record<VehicleType, VehicleRate>>;
    readonly coldChainSurcharge: Readonly<Record<Temperature, number>>;
    readonly scheduledDiscountBps: number;
    /** The least the fare (base plus distance) may be; 0 is none. */
    readonly minimumFare: number;
    /** Waiting charged to the merchant after delivery (billing), never in the quote. */
    readonly waiting: WaitingCharge;
  };
  /** Peak, bad-weather and holiday surcharges (config `delivery.surcharges`). */
  readonly surcharges: Surcharges;
  readonly coldChain: Readonly<Record<'chilled' | 'frozen', { readonly maxCelsius: number }>>;
  readonly scheduling: {
    readonly minLeadMinutes: number;
    readonly maxDaysAhead: number;
    readonly minWindowMinutes: number;
  };
  /** An on-demand delivery is promised within this many minutes of booking (config `delivery.promise`). */
  readonly promise: { readonly onDemandMinutes: number };
  readonly proofOfDelivery: {
    /** Digits of the recipient's PIN. */
    readonly pinLength: number;
    /** Wrong PINs a delivery takes before only a photo proves the hand-over. */
    readonly maxPinAttempts: number;
  };
  /** How long a quote or a booking waits on the map provider (config `delivery.responseBudget`). */
  readonly responseBudget: {
    readonly geocodeMs: number;
    readonly routeMs: number;
    /** Road distance over straight-line distance, for a distance estimated without a route. */
    readonly estimateRoadFactor: number;
    readonly geocodeCacheSeconds: number;
  };
  /**
   * When the Market takes deliveries (config `delivery.operatingHours`, package 69); absent, at
   * any time.
   */
  readonly operatingHours?: OperatingHours;
  /**
   * Hours of single service areas, by area code (config `delivery.areaHours`, owner decision
   * 2026-12-16): replace {@link operatingHours} in that area. Absent or unlisted: the Market's.
   */
  readonly areaHours?: Readonly<Record<string, OperatingHours>>;
  /** What the dashboard measures on-time against (config `delivery.serviceLevel`). */
  readonly serviceLevel: {
    readonly onDemandMinutes: number;
    readonly onTimeTargetPercent: number;
  };
  /** Credit notes (config `delivery.credit`): the most one request may ask back, minor units. */
  readonly credit: { readonly maxAmount: number };
  /**
   * The share of the fee a cancellation costs, by the status code it was cancelled from (config
   * `billing.cancellationFeeBps`); a credit is only taken on a delivery that was billed.
   */
  readonly cancellationFeeBps: Readonly<Record<string, number | undefined>>;
  /**
   * The sellers view (config `delivery.sellers`): the wait at the pickup that makes it late, and
   * the seller SLA of package 101 (settings section `seller-sla`).
   */
  readonly sellers: {
    readonly latePickupMinutes: number;
    readonly sla: SellerSlaSettings;
  };
  /** Parcel scanning and labels (config `delivery.scanning`, package 93); absent is none. */
  readonly scanning?: ScanningSettings;
  /** The quote's ETA and validity (package 109, settings section `quote-terms`). */
  readonly quoteTerms: QuoteTerms;
  /** Reverse pickups (config `delivery.returns`, package 102); absent is none. */
  readonly returns?: ReturnsSettings;
  /** Multi-seller orders (config `delivery.consolidation`, package 102); absent is off. */
  readonly consolidation?: ConsolidationSettings;
  /** ID and age checks at the drop-off (config `delivery.verification`, package 102). */
  readonly verification?: VerificationSettings;
}
