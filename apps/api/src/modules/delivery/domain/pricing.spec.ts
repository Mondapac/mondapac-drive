import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import type { MarketDeliverySettings } from './market-settings';
import { parcel } from './parcel';
import { priceDelivery, surchargesAt, waitingCharge } from './pricing';

describe('priceDelivery', () => {
  const au = markets.get(AU);
  const zz = markets.get(ZZ);

  it('picks the cheapest vehicle that can carry the parcel, tax included', () => {
    const quote = priceDelivery(au, {
      parcel: parcel(5000, 20, 'ambient'),
      distanceMetres: 4000,
      mode: 'on_demand',
    });
    expect(quote.vehicle).toBe('bicycle');
    expect(quote.total).toEqual({ amount: 1180n, currency: 'AUD' });
    expect(quote.tax).toEqual({ amount: 107n, currency: 'AUD' });
  });

  it('only offers vehicles that can keep a frozen parcel frozen', () => {
    const quote = priceDelivery(au, {
      parcel: parcel(5000, 20, 'frozen'),
      distanceMetres: 4000,
      mode: 'on_demand',
    });
    expect(quote.vehicle).toBe('car');
    expect(quote.breakdown.coldChain.amount).toBe(500n);
    expect(quote.total.amount).toBe(2100n);
  });

  it('discounts scheduled deliveries', () => {
    const quote = priceDelivery(au, {
      parcel: parcel(5000, 20, 'chilled'),
      distanceMetres: 4000,
      mode: 'scheduled',
    });
    expect(quote.breakdown.scheduledDiscount.amount).toBe(-148n);
    expect(quote.total.amount).toBe(1332n);
    expect(quote.tax.amount).toBe(121n);
  });

  it('honours a requested vehicle', () => {
    const quote = priceDelivery(au, {
      parcel: parcel(5000, 20, 'ambient'),
      distanceMetres: 4000,
      mode: 'on_demand',
      vehicle: 'van',
    });
    expect(quote.vehicle).toBe('van');
    expect(quote.total.amount).toBe(3380n);
  });

  it('adds tax on top in a Market that quotes prices without tax', () => {
    const quote = priceDelivery(zz, {
      parcel: parcel(5000, 20, 'ambient'),
      distanceMetres: 4000,
      mode: 'on_demand',
    });
    expect(quote.vehicle).toBe('motorbike');
    expect(quote.tax).toEqual({ amount: 135n, currency: 'JPY' });
    expect(quote.total).toEqual({ amount: 1035n, currency: 'JPY' });
  });

  it('uses each Market’s own vehicles and surcharges', () => {
    const quote = priceDelivery(zz, {
      parcel: parcel(5000, 20, 'chilled'),
      distanceMetres: 4000,
      mode: 'scheduled',
    });
    expect(quote.vehicle).toBe('van');
    expect(quote.total.amount).toBe(3050n + 458n);
  });

  it('refuses a parcel no vehicle can carry', () => {
    expect(() =>
      priceDelivery(au, {
        parcel: parcel(600_000, 20, 'ambient'),
        distanceMetres: 4000,
        mode: 'on_demand',
      }),
    ).toThrow(expect.objectContaining({ code: 'quote.no-vehicle' }) as Error);
  });
});

// Minimum fare and surcharges (panel gaps, 2026-12-16), on both Markets: the rules come from the
// settings, and local times are read in each Market's own zone.
describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
] as const)('surcharges in %s', (_code, marketId) => {
  const base = markets.get(marketId);
  const with_ = (changes: Partial<MarketDeliverySettings>): MarketDeliverySettings => ({
    ...base,
    ...changes,
  });
  const local = (text: string) =>
    Temporal.PlainDateTime.from(text).toZonedDateTime(base.timezone).toInstant();
  const surcharges = {
    peak: { bps: 1000, windows: [{ days: ['mon' as const], start: '17:00', end: '19:00' }] },
    weather: { bps: 2000, active: false },
    holiday: { amount: 300, dates: [{ date: '2026-12-25', label: 'Christmas Day' }] },
  };
  const request = {
    parcel: parcel(1000, 5, 'ambient'),
    distanceMetres: 1000,
    mode: 'on_demand' as const,
  };
  const plain = priceDelivery(
    with_({ surcharges: { ...surcharges, peak: { ...surcharges.peak, bps: 0 } } }),
    request,
  );

  it('lifts a short fare to the minimum fare', () => {
    const fare = plain.breakdown.base.amount + plain.breakdown.distance.amount;
    const settings = with_({ rateCard: { ...base.rateCard, minimumFare: Number(fare) + 250 } });
    const quote = priceDelivery(settings, request);
    expect(quote.breakdown.minimumFare.amount).toBe(250n);
    const longer = priceDelivery(settings, {
      ...request,
      distanceMetres: 5000,
      vehicle: quote.vehicle,
    });
    expect(longer.breakdown.minimumFare.amount).toBe(0n);
  });

  it('adds peak in its local window only, start included and end excluded', () => {
    const settings = with_({ surcharges });
    // 2026-12-14 is a Monday.
    const inPeak = priceDelivery(settings, { ...request, at: local('2026-12-14T17:00') });
    const after = priceDelivery(settings, { ...request, at: local('2026-12-14T19:00') });
    const tuesday = priceDelivery(settings, { ...request, at: local('2026-12-15T17:30') });
    expect(inPeak.breakdown.peak.amount).toBeGreaterThan(0n);
    expect(after.breakdown.peak.amount).toBe(0n);
    expect(tuesday.breakdown.peak.amount).toBe(0n);
    expect(inPeak.total.amount).toBeGreaterThan(after.total.amount);
  });

  it('adds weather only while switched on, and the holiday amount on its date', () => {
    const on = priceDelivery(
      with_({ surcharges: { ...surcharges, weather: { bps: 2000, active: true } } }),
      { ...request, at: local('2026-12-25T10:00') },
    );
    expect(on.breakdown.weather.amount).toBeGreaterThan(0n);
    expect(on.breakdown.holiday.amount).toBe(300n);
    const off = priceDelivery(with_({ surcharges }), { ...request, at: local('2026-12-24T10:00') });
    expect(off.breakdown.weather.amount).toBe(0n);
    expect(off.breakdown.holiday.amount).toBe(0n);
  });

  it('reads the window in the Market zone, not UTC', () => {
    const at = local('2026-12-14T17:30');
    expect(surchargesAt(surcharges, at, base.timezone).peakBps).toBe(1000);
    const utcSeventeenThirty = Temporal.Instant.from('2026-12-14T17:30:00Z');
    const shifted = surchargesAt(surcharges, utcSeventeenThirty, base.timezone).peakBps;
    expect(shifted).toBe(base.timezone === 'UTC' ? 1000 : 0);
  });

  it('charges waiting beyond the free minutes, capped, with tax as the Market states prices', () => {
    const rule = { freeMinutes: 5, perMinute: 30, maxChargedMinutes: 10 };
    expect(waitingCharge(base, rule, { pickupSeconds: 299, dropoffSeconds: 0 })).toBeUndefined();
    const charge = waitingCharge(base, rule, {
      pickupSeconds: 8 * 60 + 59,
      dropoffSeconds: 6 * 60,
    });
    expect(charge?.minutes).toBe(4);
    const capped = waitingCharge(base, rule, { pickupSeconds: 60 * 60, dropoffSeconds: 0 });
    expect(capped?.minutes).toBe(10);
    expect(
      waitingCharge(base, { ...rule, perMinute: 0 }, { pickupSeconds: 3600, dropoffSeconds: 0 }),
    ).toBeUndefined();
    if (base.pricesIncludeTax) expect(charge?.total.amount).toBe(120n);
    else expect(charge!.total.amount).toBe(120n + charge!.tax.amount);
  });
});
