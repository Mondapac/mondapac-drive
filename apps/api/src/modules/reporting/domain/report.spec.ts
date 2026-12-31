import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  MAX_CUSTOM_DAYS,
  MAX_LOOKBACK_DAYS,
  bookingsByHour,
  byGroup,
  sellerKeyOf,
  courierFigures,
  dailyAreaLines,
  dispatchFigures,
  reasonCounts,
  reportFigures,
  reportPeriod,
  reportReadFrom,
  reportSeries,
  parseReportSections,
  REPORT_SECTIONS,
  type ReportPeriod,
  type ReportRow,
} from './report';
import type { DeliveryFact, DispatchFact } from './report-facts';

// Each rule runs in the zones of AU and of the synthetic ZZ market (the fixtures' `timezone` and
// `delivery.serviceLevel`), so nothing passes only for Brisbane.
const MARKETS = [
  {
    code: 'AU',
    zone: 'Australia/Brisbane',
    currency: 'AUD',
    level: { onDemandMinutes: 90, onTimeTargetPercent: 95 },
  },
  {
    code: 'ZZ',
    zone: 'Pacific/Auckland',
    currency: 'NZD',
    level: { onDemandMinutes: 45, onTimeTargetPercent: 90 },
  },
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

const at = (zone: string, day: number, hour: number, minute = 0) =>
  Temporal.ZonedDateTime.from({
    year: 2026,
    month: 12,
    day,
    hour,
    minute,
    timeZone: zone,
  }).toInstant();

let seq = 0;
function row(
  bookedAt: Temporal.Instant,
  over: Partial<DeliveryFact> = {},
  dispatch?: Partial<DispatchFact>,
  costMinor?: number,
): ReportRow {
  seq += 1;
  const deliveryId = `d-${seq}`;
  return {
    fact: {
      deliveryId,
      deliveryVersion: 1,
      number: seq,
      merchantId: 'm-1',
      sellerName: 'Seller A',
      serviceAreaCode: 'area-1',
      dropoffSuburb: null,
      mode: 'on_demand',
      temperature: 'ambient',
      vehicle: 'car',
      bookedAt,
      windowEnd: null,
      status: 'DISPATCHING',
      courierId: null,
      dispatchOpenedAt: bookedAt,
      assignedAt: null,
      pickedUpAt: null,
      deliveredAt: null,
      failedAt: null,
      cancelledAt: null,
      failureReason: null,
      cancelReason: null,
      coldBreach: false,
      feeMinor: 1000,
      currency: 'XXX',
      ...over,
    },
    dispatch:
      dispatch === undefined
        ? undefined
        : {
            deliveryId,
            offersSent: 1,
            rounds: 1,
            acceptedRound: null,
            assignMethod: null,
            exhausted: false,
            ...dispatch,
          },
    cost:
      costMinor === undefined ? undefined : { deliveryId, amountMinor: costMinor, currency: 'XXX' },
  };
}

/** Booked at `booked`, assigned after 5 minutes, picked up after `pickup`, delivered after `drop` more. */
const delivered = (
  booked: Temporal.Instant,
  pickup: number,
  drop: number,
  over: Partial<DeliveryFact> = {},
  costMinor?: number,
) =>
  row(
    booked,
    {
      status: 'DELIVERED',
      courierId: 'courier-1',
      assignedAt: booked.add({ minutes: 5 }),
      pickedUpAt: booked.add({ minutes: pickup }),
      deliveredAt: booked.add({ minutes: pickup + drop }),
      ...over,
    },
    undefined,
    costMinor,
  );

const period = (value: ReportPeriod | string): ReportPeriod => {
  if (typeof value === 'string') throw new Error(value);
  return value;
};

describe.each(MARKETS)('reports in market $code', ({ zone, level }) => {
  const now = nowIn(zone);

  describe('periods in the Market zone', () => {
    it('today runs from local midnight by hour, against the same hours a week ago', () => {
      const p = period(reportPeriod('today', now, zone));
      expect(p.from).toEqual(at(zone, 12, 0));
      expect(p.to).toEqual(now);
      expect(p.previousFrom).toEqual(at(zone, 5, 0));
      expect(p.previousTo).toEqual(at(zone, 5, 14, 30));
      expect(p).toMatchObject({ bucket: 'hour', buckets: 24 });
      expect(p.firstDay.toString()).toBe('2026-12-12');
    });

    it('7 days ends today and compares with the 7 days before', () => {
      const p = period(reportPeriod('7d', now, zone));
      expect(p.from).toEqual(at(zone, 6, 0));
      expect(p.previousFrom).toEqual(
        at(zone, 6, 0).toZonedDateTimeISO(zone).subtract({ days: 7 }).toInstant(),
      );
      expect(p).toMatchObject({ bucket: 'day', buckets: 7 });
      expect(`${p.firstDay.toString()}..${p.lastDay.toString()}`).toBe('2026-12-06..2026-12-12');
    });

    it('a custom period covers whole local days, `to` included, cut at now', () => {
      const p = period(
        reportPeriod('custom', now, zone, {
          from: Temporal.PlainDate.from('2026-12-01'),
          to: Temporal.PlainDate.from('2026-12-03'),
        }),
      );
      expect(p.from).toEqual(at(zone, 1, 0));
      expect(p.to).toEqual(at(zone, 4, 0));
      expect(p.previousFrom).toEqual(
        at(zone, 1, 0).toZonedDateTimeISO(zone).subtract({ days: 3 }).toInstant(),
      );
      expect(p).toMatchObject({ bucket: 'day', buckets: 3 });

      const toToday = period(
        reportPeriod('custom', now, zone, {
          from: Temporal.PlainDate.from('2026-12-12'),
          to: Temporal.PlainDate.from('2026-12-20'),
        }),
      );
      expect(toToday.to).toEqual(now);
      expect(toToday).toMatchObject({ bucket: 'hour', buckets: 24 });
      expect(toToday.lastDay.toString()).toBe('2026-12-12');
    });

    it('refuses dates out of order, in the future, or longer than the limit', () => {
      const custom = (from: string, to: string) =>
        reportPeriod('custom', now, zone, {
          from: Temporal.PlainDate.from(from),
          to: Temporal.PlainDate.from(to),
        });
      expect(custom('2026-12-05', '2026-12-01')).toBe('report.period-invalid');
      expect(custom('2026-12-13', '2026-12-14')).toBe('report.period-invalid');
      expect(reportPeriod('custom', now, zone)).toBe('report.period-invalid');
      const start = Temporal.PlainDate.from('2026-12-12').subtract({ days: MAX_CUSTOM_DAYS });
      expect(custom(start.toString(), '2026-12-12')).toBe('report.period-too-long');
      expect(typeof custom(start.add({ days: 1 }).toString(), '2026-12-12')).toBe('object');
      const today = Temporal.PlainDate.from('2026-12-12');
      const oldest = today.subtract({ days: MAX_LOOKBACK_DAYS });
      expect(typeof custom(oldest.toString(), oldest.add({ days: 5 }).toString())).toBe('object');
      expect(custom('0001-01-01', '0001-03-01')).toBe('report.period-invalid');
    });

    it('reads back far enough for a scheduled booking made days ahead', () => {
      const p = period(reportPeriod('7d', now, zone));
      expect(reportReadFrom(p, 14)).toEqual(p.previousFrom.subtract({ hours: 14 * 24 }));
    });
  });

  describe('figures', () => {
    it('counts bookings, deliveries, on-time against the promise, medians, failures and fees', () => {
      const p = period(reportPeriod('today', now, zone));
      const nine = at(zone, 12, 9);
      const rows = [
        delivered(nine, 10, 20, {}, 700),
        delivered(nine, 20, level.onDemandMinutes, {}, 900),
        row(nine, {
          status: 'DELIVERY_FAILED',
          courierId: 'courier-2',
          assignedAt: nine.add({ minutes: 5 }),
          pickedUpAt: nine.add({ minutes: 30 }),
          failedAt: nine.add({ minutes: 60 }),
          failureReason: 'recipient-not-home',
        }),
        row(nine, {
          status: 'CANCELLED',
          cancelledAt: nine.add({ minutes: 2 }),
          cancelReason: 'merchant-cancelled',
        }),
        row(nine, { temperature: 'chilled', coldBreach: true }),
        // Booked before the period: counts for its hand-over only.
        delivered(at(zone, 11, 23, 50), 10, 15),
      ];
      const f = reportFigures(rows, p.from, p.to, level);
      expect(f.booked).toBe(5);
      expect(f.delivered).toBe(3);
      // The second is late: 20 + onDemandMinutes after booking.
      expect(f.onTimePercent).toBe(66.7);
      expect(f.toPickupMinutes).toBe(15);
      expect(f.failed).toBe(1);
      expect(f.failedPercent).toBe(25);
      expect(f.cancelled).toBe(1);
      expect(f).toMatchObject({ coldBookings: 1, coldBreaches: 1 });
      // Fees of the bookings not cancelled; courier pay of the delivered ones that have it.
      expect(f.feesMinor).toBe(4000);
      expect(f.feePerDeliveryMinor).toBe(1000);
      expect(f.courierCostMinor).toBe(1600);
      expect(f.courierCostPerDeliveryMinor).toBe(800);
      expect(f.courierCostPercent).toBe(80);
    });

    it('answers null, not zero, for a rate or a median with nothing to measure', () => {
      const p = period(reportPeriod('today', now, zone));
      const f = reportFigures([], p.from, p.to, level);
      expect(f).toMatchObject({
        booked: 0,
        onTimePercent: null,
        toPickupMinutes: null,
        failedPercent: null,
        feePerDeliveryMinor: null,
        courierCostPercent: null,
      });
    });

    it('measures a scheduled delivery against its window end', () => {
      const p = period(reportPeriod('today', now, zone));
      const booked = at(zone, 12, 8);
      const rows = [
        delivered(booked, 200, 20, { mode: 'scheduled', windowEnd: at(zone, 12, 12) }),
        delivered(booked, 200, 20, { mode: 'scheduled', windowEnd: at(zone, 12, 11) }),
      ];
      expect(reportFigures(rows, p.from, p.to, level).onTimePercent).toBe(50);
    });
  });

  describe('breakdowns', () => {
    it('series by local hour against the same hours a week ago; future hours left out', () => {
      const p = period(reportPeriod('today', now, zone));
      const rows = [
        row(at(zone, 12, 9, 15)),
        row(at(zone, 12, 9, 45)),
        delivered(at(zone, 12, 10), 5, 10),
        row(at(zone, 5, 9, 10)),
      ];
      const series = reportSeries(rows, p, zone, level);
      expect(series).toHaveLength(15);
      expect(series[9]).toMatchObject({ booked: 2, previousBooked: 1, delivered: 0 });
      expect(series[10]).toMatchObject({ booked: 1, delivered: 1, onTimePercent: 100 });
      expect(bookingsByHour(rows, p, zone)[9]).toBe(2);
    });

    it('reasons, most frequent first, the courier app text as courier-reported', () => {
      const p = period(reportPeriod('today', now, zone));
      const nine = at(zone, 12, 9);
      const failed = (reason: DeliveryFact['failureReason']) =>
        row(nine, { failedAt: nine.add({ minutes: 50 }), failureReason: reason });
      const rows = [
        failed('wrong-address'),
        failed('recipient-not-home'),
        failed('recipient-not-home'),
        failed(null),
        row(nine, { cancelledAt: nine.add({ minutes: 1 }), cancelReason: 'operator-cancelled' }),
      ];
      expect(reasonCounts(rows, p)).toEqual({
        failed: [
          { reason: 'recipient-not-home', count: 2 },
          { reason: 'wrong-address', count: 1 },
          { reason: 'courier-reported', count: 1 },
        ],
        cancelled: [{ reason: 'operator-cancelled', count: 1 }],
      });
    });

    it('groups by service area and seller, most bookings first, with a limit', () => {
      const p = period(reportPeriod('7d', now, zone));
      const day = at(zone, 10, 12);
      const rows = [
        delivered(day, 10, 10, { serviceAreaCode: 'north', sellerName: 'B' }),
        delivered(day, 10, 10, { serviceAreaCode: 'north', sellerName: 'A' }),
        row(day, { serviceAreaCode: 'south', sellerName: 'A' }),
      ];
      expect(
        byGroup(rows, p, level, (f) => f.serviceAreaCode).map((g) => [g.name, g.booked]),
      ).toEqual([
        ['north', 2],
        ['south', 1],
      ]);
      expect(byGroup(rows, p, level, (f) => f.sellerName, 1)).toEqual([
        expect.objectContaining({ name: 'A', booked: 2, delivered: 1, onTimePercent: 100 }),
      ]);
    });

    it('groups sellers by seller key and shows the name most rows carry', () => {
      const p = period(reportPeriod('today', now, zone));
      const day = at(zone, 12, 9);
      const rows = [
        row(day, { sellerName: 'Halal Butcher' }),
        row(day, { sellerName: ' halal butcher ' }),
        row(day, { sellerName: 'Halal Butcher' }),
        row(day, { sellerName: '   ' }),
      ];
      const sellers = byGroup(
        rows,
        p,
        level,
        (f) => sellerKeyOf(f.sellerName),
        undefined,
        (f) => f.sellerName,
      );
      expect(sellers).toEqual([
        expect.objectContaining({ key: 'halal butcher', name: 'Halal Butcher', booked: 3 }),
      ]);
    });

    it('dispatch outcomes by accepted round, by hand, or no courier', () => {
      const p = period(reportPeriod('today', now, zone));
      const nine = at(zone, 12, 9);
      const rows = [
        row(nine, { assignedAt: nine }, { assignMethod: 'offer', acceptedRound: 1, offersSent: 2 }),
        row(nine, { assignedAt: nine }, { assignMethod: 'offer', acceptedRound: 2, offersSent: 4 }),
        row(nine, { assignedAt: nine }, { assignMethod: 'offer', acceptedRound: 4, offersSent: 6 }),
        row(nine, { assignedAt: nine }, { assignMethod: 'manual', exhausted: true, offersSent: 3 }),
        row(nine, {}, { exhausted: true, offersSent: 3 }),
        row(nine, {}),
      ];
      const d = dispatchFigures(rows, p);
      expect(Object.fromEntries(d.outcomes.map((o) => [o.outcome, o.count]))).toEqual({
        'round-1': 1,
        'round-2': 1,
        'round-3-plus': 1,
        direct: 0,
        manual: 1,
        'no-courier': 1,
      });
      expect(d.offersPerDelivery).toBe(3.6);
    });

    it("couriers' workload: active couriers, deliveries each and busy time", () => {
      const p = period(reportPeriod('today', now, zone));
      const nine = at(zone, 12, 9);
      const rows = [
        delivered(nine, 10, 20, { courierId: 'c-1' }),
        delivered(nine, 10, 30, { courierId: 'c-1' }),
        delivered(nine, 10, 40, { courierId: 'c-2' }),
      ];
      expect(courierFigures(rows, p)).toEqual({
        activeCouriers: 2,
        deliveriesPerCourier: 1.5,
        // Assigned 5 minutes after booking: 25, 35 and 45 minutes busy.
        busyMinutesPerDelivery: 35,
        busyHours: 1.8,
      });
    });

    it('daily lines by local day and area for the export, empty lines left out', () => {
      const p = period(reportPeriod('7d', now, zone));
      const rows = [
        delivered(at(zone, 10, 23, 30), 20, 20, { serviceAreaCode: 'north' }),
        row(at(zone, 11, 0, 30), { serviceAreaCode: 'south' }),
      ];
      const lines = dailyAreaLines(rows, p, zone, level);
      expect(
        lines.map((l) => [
          l.day.toString(),
          l.serviceAreaCode,
          l.figures.booked,
          l.figures.delivered,
        ]),
      ).toEqual([
        ['2026-12-10', 'north', 1, 0],
        ['2026-12-11', 'north', 0, 1],
        ['2026-12-11', 'south', 1, 0],
      ]);
    });
  });

  describe('sections a page asks for (package 108)', () => {
    it('reads every part when none is named, and the named ones otherwise', () => {
      expect(parseReportSections(undefined)).toEqual({ ok: true, value: null });
      const named = parseReportSections('reasons, by-hour');
      expect(named.ok && [...(named.value ?? [])]).toEqual(['reasons', 'by-hour']);
      const all = parseReportSections(REPORT_SECTIONS.join(','));
      expect(all.ok && all.value?.size).toBe(REPORT_SECTIONS.length);
      const none = parseReportSections('');
      expect(none.ok && none.value?.size).toBe(0);
    });

    it('refuses a list it cannot read, with one code', () => {
      expect(parseReportSections(['areas', 'sellers'])).toEqual({ ok: false, error: 'format' });
      expect(parseReportSections('areas,')).toEqual({ ok: false, error: 'required' });
      expect(parseReportSections('areas,money')).toEqual({ ok: false, error: 'enum' });
      expect(parseReportSections('areas,areas')).toEqual({ ok: false, error: 'duplicate' });
    });
  });
});
