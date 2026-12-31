import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import type { DeliveryHistoryEntry } from './delivery';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings } from './market-settings';
import { waitingCharge } from './pricing';
import type { SellerBooking } from './sellers';
import {
  assertReadyOpen,
  csvCell,
  offerNotBefore,
  percentOf,
  prepMinutesOf,
  readyFactsOf,
  scoreOf,
  scorecardCsv,
  scorecards,
  wasNotReady,
  weekOf,
} from './sellers-sla';

const now = Temporal.Instant.from('2026-11-12T03:00:00Z');
const at = (iso: string) => Temporal.Instant.from(iso);

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('seller SLA in market %s', (marketId) => {
  const settings = markets.get(marketId);
  const { sla, latePickupMinutes } = settings.sellers;
  const withGating = (readyGating: 'off' | 'shadow' | 'on') => ({ ...sla, readyGating });

  describe('prep minutes and the ready time', () => {
    it('takes the booking’s own prep minutes up to the longest', () => {
      expect(prepMinutesOf(12, 'on_demand', sla)).toBe(12);
      expect(prepMinutesOf(0, 'on_demand', sla)).toBe(0);
      expect(prepMinutesOf(sla.maxPrepMinutes, 'scheduled', sla)).toBe(sla.maxPrepMinutes);
      expect(refusal(() => prepMinutesOf(sla.maxPrepMinutes + 1, 'on_demand', sla))).toBe(
        'ready.prep-too-long',
      );
      expect(refusal(() => prepMinutesOf(-1, 'on_demand', sla))).toBe('ready.prep-too-long');
      expect(refusal(() => prepMinutesOf(1.5, 'on_demand', sla))).toBe('ready.prep-too-long');
    });

    it('falls back to the Market default for on-demand only, and 0 means none', () => {
      expect(prepMinutesOf(undefined, 'on_demand', { ...sla, defaultPrepMinutes: 15 })).toBe(15);
      expect(prepMinutesOf(undefined, 'on_demand', { ...sla, defaultPrepMinutes: 0 })).toBeNull();
      expect(prepMinutesOf(undefined, 'scheduled', { ...sla, defaultPrepMinutes: 15 })).toBeNull();
    });

    it('expects the order ready the prep minutes after booking', () => {
      const facts = readyFactsOf(20, at('2026-11-12T01:00:00Z'));
      expect(facts.readyBy?.toString()).toBe('2026-11-12T01:20:00Z');
      expect(facts.readyAt).toBeNull();
      expect(readyFactsOf(null, now)).toEqual({ prepMinutes: null, readyBy: null, readyAt: null });
    });
  });

  describe('holding offers until the order is about to be ready', () => {
    const booked = now;
    const facts = readyFactsOf(30, booked);

    it('holds an on-demand offer until the offer lead before the ready time, only when on', () => {
      const held = offerNotBefore(facts, 'on_demand', withGating('on'), now);
      expect(held?.toString()).toBe(booked.add({ minutes: 30 - sla.offerLeadMinutes }).toString());
      expect(offerNotBefore(facts, 'on_demand', withGating('shadow'), now)).toBeUndefined();
      expect(offerNotBefore(facts, 'on_demand', withGating('off'), now)).toBeUndefined();
    });

    it('never holds a scheduled delivery, an order without a ready time or one already ready', () => {
      const on = withGating('on');
      expect(offerNotBefore(facts, 'scheduled', on, now)).toBeUndefined();
      expect(offerNotBefore(readyFactsOf(null, booked), 'on_demand', on, now)).toBeUndefined();
      expect(offerNotBefore({ ...facts, readyAt: now }, 'on_demand', on, now)).toBeUndefined();
    });

    it('offers at once when the hold has passed or the prep is shorter than the lead', () => {
      const on = withGating('on');
      expect(offerNotBefore(facts, 'on_demand', on, now.add({ minutes: 30 }))).toBeUndefined();
      const quick = readyFactsOf(Math.max(0, sla.offerLeadMinutes - 1), booked);
      expect(offerNotBefore(quick, 'on_demand', on, now)).toBeUndefined();
    });

    it('takes a ready signal only before the pickup', () => {
      for (const status of ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'AT_PICKUP'] as const) {
        expect(refusal(() => assertReadyOpen(status))).toBeUndefined();
      }
      for (const status of ['PICKED_UP', 'DELIVERED', 'CANCELLED', 'RETURNED'] as const) {
        expect(refusal(() => assertReadyOpen(status))).toBe('ready.too-late');
      }
    });
  });

  describe('the scorecard', () => {
    let n = 0;
    /** A booking whose courier arrived `arrivedAfter` minutes after booking and waited `wait`. */
    const pickup = (
      seller: string,
      options: {
        readonly arrivedAfter?: number;
        readonly wait?: number;
        readonly prep?: number | null;
        readonly readyAfter?: number | null;
        readonly cold?: boolean;
      } = {},
    ): SellerBooking => {
      n += 1;
      const createdAt = at('2026-11-11T00:00:00Z').add({ minutes: n });
      const history: DeliveryHistoryEntry[] = [];
      if (options.arrivedAfter !== undefined) {
        const arrived = createdAt.add({ minutes: options.arrivedAfter });
        history.push(
          { type: 'courier_assigned', status: 'ASSIGNED', at: createdAt.add({ minutes: 1 }) },
          { type: 'arrived_at_pickup', status: 'AT_PICKUP', at: arrived },
          {
            type: 'picked_up',
            status: 'PICKED_UP',
            at: arrived.add({ minutes: options.wait ?? 0 }),
          },
        );
      }
      return {
        deliveryId: `d-${n}`,
        number: n,
        externalReference: `ref-${n}`,
        status: options.arrivedAfter === undefined ? 'DISPATCHING' : 'PICKED_UP',
        createdAt,
        contactName: seller,
        pickupAddress: '1 Example St',
        pickupSuburb: null,
        pickupPostcode: '4000',
        history,
        prepMinutes: options.prep ?? null,
        readyAt:
          options.readyAfter === undefined || options.readyAfter === null
            ? null
            : createdAt.add({ minutes: options.readyAfter }),
        pickupColdBreach: options.cold === true,
      };
    };

    it('counts prep on time against the promise plus the grace minutes', () => {
      const score = scoreOf(
        'grill',
        [
          pickup('Grill', { prep: 10, readyAfter: 10 }),
          pickup('Grill', { prep: 10, readyAfter: 10 + sla.prepGraceMinutes }),
          pickup('Grill', { prep: 10, readyAfter: 11 + sla.prepGraceMinutes }),
          pickup('Grill', { prep: null, readyAfter: 7 }),
          pickup('Grill', { prep: 10 }),
        ],
        settings,
        now,
      );
      expect(score.readySignals).toBe(4);
      expect(score.prepMeasured).toBe(3);
      expect(score.prepOnTime).toBe(2);
      expect(score.prepOnTimePercent).toBe(67);
      expect(score.avgPromisedMinutes).toBe(10);
    });

    it('a long wait for an order not marked ready is the seller’s fault, not one marked ready', () => {
      const long = latePickupMinutes + 5;
      const notMarked = pickup('Grill', { arrivedAfter: 10, wait: long });
      const readyLate = pickup('Grill', { arrivedAfter: 10, wait: long, readyAfter: 12 });
      const readyEarly = pickup('Grill', { arrivedAfter: 10, wait: long, readyAfter: 5 });
      const short = pickup('Grill', { arrivedAfter: 10, wait: latePickupMinutes });
      expect(wasNotReady(notMarked, latePickupMinutes, now)).toBe(true);
      expect(wasNotReady(readyLate, latePickupMinutes, now)).toBe(true);
      expect(wasNotReady(readyEarly, latePickupMinutes, now)).toBe(false);
      expect(wasNotReady(short, latePickupMinutes, now)).toBe(false);
      expect(wasNotReady(pickup('Grill'), latePickupMinutes, now)).toBe(false);

      const score = scoreOf('grill', [notMarked, readyLate, readyEarly, short], settings, now);
      expect(score.pickups).toBe(4);
      expect(score.notReady).toBe(2);
      expect(score.notReadyPercent).toBe(50);
      // Only the courier's minutes before the late signal: 2 minutes.
      expect(score.waitBeforeReadySeconds).toBe(120);
    });

    it('charges the seller only the waiting of not-ready pickups, at the Market rate card', () => {
      const long = latePickupMinutes + 20;
      const bookings = [
        pickup('Grill', { arrivedAfter: 10, wait: long }),
        pickup('Grill', { arrivedAfter: 10, wait: long, readyAfter: 1 }),
      ];
      const one = (
        waitingCharge(settings, settings.rateCard.waiting, {
          pickupSeconds: long * 60,
          dropoffSeconds: 0,
        })?.total.amount ?? 0n
      ).valueOf();
      const score = scoreOf('grill', bookings, settings, now);
      expect(score.pickupChargeMinor).toBe(Number(one) * 2);
      expect(score.sellerFaultChargeMinor).toBe(Number(one));
      expect(score.currency).toBe(settings.currency);
    });

    it('counts cold-chain breaches at the pickup and leaves the rating empty until couriers rate', () => {
      const score = scoreOf(
        'cold store',
        [pickup('Cold Store', { cold: true }), pickup('Cold Store')],
        settings,
        now,
      );
      expect(score.coldBreachesAtPickup).toBe(1);
      expect(score.pickupRating).toBeNull();
    });

    it('marks each figure against its target, or no data', () => {
      const empty = scoreOf('quiet', [pickup('Quiet')], settings, now);
      expect(empty.targets).toEqual({
        prepOnTime: 'no-data',
        notReady: 'no-data',
        wait: 'no-data',
      });
      const good = scoreOf(
        'good',
        [pickup('Good', { arrivedAfter: 10, wait: 0, prep: 10, readyAfter: 9 })],
        settings,
        now,
      );
      expect(good.targets).toEqual({ prepOnTime: 'meets', notReady: 'meets', wait: 'meets' });
      const bad = scoreOf(
        'bad',
        [
          pickup('Bad', {
            arrivedAfter: 10,
            wait: latePickupMinutes + 30,
            prep: 5,
            readyAfter: 60,
          }),
        ],
        settings,
        now,
      );
      expect(bad.targets).toEqual({ prepOnTime: 'misses', notReady: 'misses', wait: 'misses' });
    });

    it('lists the sellers with most orders not ready first, and keeps one seller when asked', () => {
      const long = latePickupMinutes + 1;
      const all = [
        pickup('Busy', {}),
        pickup('Busy', {}),
        pickup('Slow', { arrivedAfter: 10, wait: long }),
      ];
      expect(scorecards(all, settings, now).map((s) => s.sellerKey)).toEqual(['slow', 'busy']);
      expect(scorecards(all, settings, now, 'busy').map((s) => s.sellerKey)).toEqual(['busy']);
    });
  });

  describe('weeks in the Market zone', () => {
    const zone = settings.timezone;

    it('runs Monday to Sunday and starts at local midnight', () => {
      const week = weekOf('2026-11-11', now, zone);
      expect(week.firstDay).toBe('2026-11-09');
      expect(week.lastDay).toBe('2026-11-15');
      expect(week.from.toZonedDateTimeISO(zone).toPlainTime().toString()).toBe('00:00:00');
      expect(Temporal.Instant.compare(week.to, week.from.add({ hours: 24 * 7 + 2 })) <= 0).toBe(
        true,
      );
    });

    it('is the current week when none is asked, and refuses a week ahead or a bad date', () => {
      const today = now.toZonedDateTimeISO(zone).toPlainDate();
      const week = weekOf(undefined, now, zone);
      expect(week.firstDay).toBe(today.subtract({ days: today.dayOfWeek - 1 }).toString());
      expect(refusal(() => weekOf('2027-06-01', now, zone))).toBe('scorecard.week-ahead');
      expect(refusal(() => weekOf('2026-02-30', now, zone))).toBe('validation.failed');
    });
  });
});

describe('scorecard CSV', () => {
  const settings: MarketDeliverySettings = markets.get(AU);

  it('writes one line per seller, money in minor units, formula cells neutralised', () => {
    const scores = scorecards([], settings, now);
    expect(scorecardCsv(scores).split('\r\n')[0]).toMatch(/^seller,deliveries,pickups,/u);
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('Grill, "Best"')).toBe('"Grill, ""Best"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(-2)).toBe('-2');
  });

  it('rounds percentages half up and has none without a base', () => {
    expect(percentOf(1, 3)).toBe(33);
    expect(percentOf(2, 3)).toBe(67);
    expect(percentOf(1, 2)).toBe(50);
    expect(percentOf(0, 0)).toBeNull();
  });
});
