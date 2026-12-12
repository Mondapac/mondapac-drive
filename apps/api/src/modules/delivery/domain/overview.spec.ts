import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  bookingSeries,
  busiest,
  isOnTime,
  median,
  onTimeByDay,
  overviewFigures,
  overviewPeriod,
  overviewReadFrom,
  type OverviewDelivery,
} from './overview';

// Each rule runs in the zones of AU and of the synthetic ZZ market (the fixtures' `timezone` and
// `delivery.serviceLevel`), so nothing passes only for Brisbane.
const MARKETS = [
  {
    code: 'AU',
    zone: 'Australia/Brisbane',
    level: { onDemandMinutes: 90, onTimeTargetPercent: 95 },
  },
  { code: 'ZZ', zone: 'Pacific/Auckland', level: { onDemandMinutes: 45, onTimeTargetPercent: 90 } },
] as const;

/** 14:30 local time on a Saturday in each zone. */
const nowIn = (zone: string) =>
  Temporal.ZonedDateTime.from({
    year: 2026,
    month: 12,
    day: 12,
    hour: 14,
    minute: 30,
    timeZone: zone,
  }).toInstant();

function delivery(
  createdAt: Temporal.Instant,
  over: Partial<OverviewDelivery> = {},
): OverviewDelivery {
  return {
    createdAt,
    mode: 'on_demand',
    windowEnd: null,
    status: 'DISPATCHING',
    serviceAreaCode: 'area-1',
    sellerName: 'Seller A',
    dropoffSuburb: 'Suburb 1',
    coldBreach: false,
    totalMinor: 1000,
    dispatchOpenedAt: null,
    pickedUpAt: null,
    deliveredAt: null,
    failedAt: null,
    cancelledAt: null,
    ...over,
  };
}

/** A delivery booked at `createdAt`, picked up after `pickup` and handed over after `drop` minutes. */
const done = (
  createdAt: Temporal.Instant,
  pickup: number,
  drop: number,
  over: Partial<OverviewDelivery> = {},
) =>
  delivery(createdAt, {
    status: 'DELIVERED',
    pickedUpAt: createdAt.add({ minutes: pickup }),
    deliveredAt: createdAt.add({ minutes: pickup + drop }),
    ...over,
  });

describe.each(MARKETS)('dashboard overview in $code', ({ zone, level }) => {
  const now = nowIn(zone);
  const local = (hour: number, minute = 0, daysAgo = 0) =>
    now.toZonedDateTimeISO(zone).subtract({ days: daysAgo }).with({ hour, minute }).toInstant();

  it('reads today from local midnight and compares with the same time a week ago', () => {
    const period = overviewPeriod('today', now, zone);
    expect(period.from.toZonedDateTimeISO(zone).hour).toBe(0);
    expect(period.from.toZonedDateTimeISO(zone).day).toBe(12);
    expect(period.previousFrom.toZonedDateTimeISO(zone).day).toBe(5);
    expect(period.previousTo.toZonedDateTimeISO(zone).hour).toBe(14);
    expect(period.bucket).toBe('hour');
    expect(period.buckets).toBe(24);
  });

  it('reads 7 and 30 days as whole local days ending today, against the days before', () => {
    const week = overviewPeriod('7d', now, zone);
    expect(week.from.toZonedDateTimeISO(zone).day).toBe(6);
    expect(week.previousFrom.toZonedDateTimeISO(zone).toPlainDate().toString()).toBe('2026-11-29');
    const month = overviewPeriod('30d', now, zone);
    expect(month.buckets).toBe(30);
    expect(month.from.toZonedDateTimeISO(zone).toPlainDate().toString()).toBe('2026-11-13');
    // The on-time chart needs 14 days even for today; 30 days need the previous 30 too.
    expect(
      overviewReadFrom(overviewPeriod('today', now, zone), now, zone).toZonedDateTimeISO(zone).day,
    ).toBe(29);
    expect(overviewReadFrom(month, now, zone)).toEqual(month.previousFrom);
  });

  it('is on time by the service level on demand, and by the window end when scheduled', () => {
    const booked = local(9);
    expect(isOnTime(done(booked, 10, level.onDemandMinutes - 10), level)).toBe(true);
    expect(isOnTime(done(booked, 10, level.onDemandMinutes), level)).toBe(false);
    const windowEnd = local(13);
    expect(isOnTime(done(booked, 200, 30, { mode: 'scheduled', windowEnd }), level)).toBe(true);
    expect(isOnTime(done(booked, 200, 300, { mode: 'scheduled', windowEnd }), level)).toBe(false);
    expect(isOnTime(delivery(booked), level)).toBe(false);
  });

  it('counts the period and the one before it separately', () => {
    const period = overviewPeriod('today', now, zone);
    const rows = [
      done(local(8), 10, 20, { totalMinor: 1500 }),
      done(local(9), 10, level.onDemandMinutes, { totalMinor: 2500, coldBreach: true }),
      delivery(local(10), { status: 'CANCELLED', cancelledAt: local(10, 5), totalMinor: 900 }),
      delivery(local(11), {
        status: 'DELIVERY_FAILED',
        pickedUpAt: local(11, 30),
        failedAt: local(12),
      }),
      // Last week, same morning: only in the previous figures.
      done(local(8, 0, 7), 10, 20),
      // Last week after 14:30: in neither period.
      done(local(16, 0, 7), 10, 20),
    ];
    const current = overviewFigures(rows, period.from, period.to, level);
    expect(current).toEqual({
      booked: 4,
      delivered: 2,
      onTimePercent: 50,
      toPickupMinutes: 10,
      toDropoffMinutes: Math.round((20 + level.onDemandMinutes) / 2),
      failedPercent: 33.3,
      cancelled: 1,
      coldBreaches: 1,
      feesMinor: 1000 + 1500 + 2500,
    });
    const previous = overviewFigures(rows, period.previousFrom, period.previousTo, level);
    expect(previous.booked).toBe(1);
    expect(previous.onTimePercent).toBe(100);
  });

  it('counts from dispatch opening to pickup when dispatch opened later', () => {
    const period = overviewPeriod('today', now, zone);
    const scheduled = delivery(local(6), {
      mode: 'scheduled',
      dispatchOpenedAt: local(9),
      pickedUpAt: local(9, 20),
    });
    expect(overviewFigures([scheduled], period.from, period.to, level).toPickupMinutes).toBe(20);
  });

  it('has no rates and no medians when nothing happened', () => {
    const period = overviewPeriod('7d', now, zone);
    expect(overviewFigures([], period.from, period.to, level)).toMatchObject({
      booked: 0,
      onTimePercent: null,
      toPickupMinutes: null,
      failedPercent: null,
      feesMinor: 0,
    });
  });

  it('puts bookings in local hours and leaves the hours after now empty', () => {
    const period = overviewPeriod('today', now, zone);
    const series = bookingSeries(
      [
        delivery(local(8, 10)),
        delivery(local(8, 50)),
        delivery(local(13)),
        delivery(local(20, 0, 7)),
      ],
      period,
      zone,
    );
    expect(series.starts).toHaveLength(24);
    expect(series.starts[8]!.toZonedDateTimeISO(zone).hour).toBe(8);
    expect(series.current[8]).toBe(2);
    expect(series.current[13]).toBe(1);
    expect(series.current[14]).toBe(0);
    expect(series.current[15]).toBeNull();
    // The week before shows its whole day.
    expect(series.previous[20]).toBe(1);
  });

  it('puts bookings in local days for 7 days', () => {
    const period = overviewPeriod('7d', now, zone);
    const series = bookingSeries(
      [delivery(local(23, 30, 1)), delivery(local(0, 15))],
      period,
      zone,
    );
    expect(series.current).toEqual([0, 0, 0, 0, 0, 1, 1]);
  });

  it('gives the on-time rate of each of the last 14 days', () => {
    const period = overviewPeriod('today', now, zone);
    const days = onTimeByDay(
      [done(local(9, 0, 2), 10, 10), done(local(10, 0, 2), 10, level.onDemandMinutes + 5)],
      period,
      now,
      zone,
      level,
    );
    expect(days).toHaveLength(14);
    expect(days[11]).toMatchObject({ delivered: 2, percent: 50 });
    expect(days[13]).toMatchObject({ delivered: 0, percent: null });
  });

  it('ranks the busiest groups of the period, most first, without blanks', () => {
    const period = overviewPeriod('today', now, zone);
    const rows = [
      done(local(8), 5, 5, { sellerName: 'B' }),
      delivery(local(9), { sellerName: 'B' }),
      delivery(local(9), { sellerName: 'A' }),
      delivery(local(9), { sellerName: '' }),
      delivery(local(9, 0, 7), { sellerName: 'C' }),
    ];
    expect(busiest(rows, period.from, period.to, level, (d) => d.sellerName)).toEqual([
      { name: 'B', deliveries: 2, onTimePercent: 100 },
      { name: 'A', deliveries: 1, onTimePercent: null },
    ]);
  });
});

describe('median', () => {
  it('takes the middle value, or the mean of the two middle values', () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});
