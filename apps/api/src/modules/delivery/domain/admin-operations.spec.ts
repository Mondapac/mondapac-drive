import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import {
  assertCreditBillable,
  assertCreditCeiling,
  assertCreditShare,
  changedFields,
  creditAmount,
  deliveredAt,
  editDropoff,
  failureEntry,
  isLate,
  likeText,
  markFailed,
  promisedBy,
  rebookedReference,
  searchFor,
} from './admin-operations';
import { applyDeliveryEvent, createDelivery, MAX_ATTEMPTS, type DeliveryState } from './delivery';
import { DeliveryDomainError } from './errors';
import { parcel, type Temperature } from './parcel';
import { priceDelivery } from './pricing';

const at = Temporal.Instant.from('2026-11-02T00:00:00Z');
const stop = {
  address: '1 Example St',
  postcode: '4000',
  point: geoPoint(-27.47, 153.02),
  contactName: 'Sam',
  contactPhone: '+61 400 000 000',
};

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('admin operations on a delivery in market %s', (marketId) => {
  const settings = markets.get(marketId);

  function booked(temperature: Temperature = 'ambient'): DeliveryState {
    const p = parcel(5000, 20, temperature);
    return createDelivery({
      id: '0190a000-0000-7000-8000-000000000001' as Id<'Delivery'>,
      marketId,
      merchantId: 'm1',
      externalReference: 'order-1',
      serviceAreaCode: 'area',
      pickup: stop,
      dropoff: stop,
      parcel: p,
      mode: 'on_demand',
      quote: priceDelivery(settings, { parcel: p, distanceMetres: 3000, mode: 'on_demand' }),
      createdAt: at,
    });
  }
  const run = (delivery: DeliveryState, ...events: Parameters<typeof applyDeliveryEvent>[1][]) =>
    events.reduce((d, e) => applyDeliveryEvent(d, e, at, settings), delivery);
  const atDoor = (delivery: DeliveryState) =>
    run(
      delivery,
      { type: 'courier_assigned', courierId: 'c1', vehicle: 'bicycle' },
      { type: 'arrived_at_pickup' },
      { type: 'picked_up' },
      { type: 'arrived_at_dropoff' },
    );

  describe('drop-off edit', () => {
    it('changes the contact and notes before pickup, one version on, and names the fields', () => {
      const delivery = booked();
      expect(changedFields(delivery.dropoff, { contactName: 'Sam', notes: 'Gate 2' })).toEqual([
        'notes',
      ]);
      const edited = editDropoff(delivery, { contactPhone: ' +61 400 111 222 ', notes: 'Gate 2' });
      expect(edited.dropoff).toEqual({
        ...stop,
        contactPhone: '+61 400 111 222',
        notes: 'Gate 2',
      });
      expect(edited.version).toBe(delivery.version + 1);
      expect(editDropoff(edited, { notes: '' }).dropoff).toEqual({
        ...stop,
        contactPhone: '+61 400 111 222',
      });
    });

    it('refuses a change that changes nothing, and any change once the parcel is picked up', () => {
      expect(refusal(() => editDropoff(booked(), { contactName: 'Sam' }))).toBe(
        'delivery.nothing-changed',
      );
      const picked = run(
        booked(),
        { type: 'courier_assigned', courierId: 'c1', vehicle: 'bicycle' },
        { type: 'arrived_at_pickup' },
        { type: 'picked_up' },
      );
      expect(refusal(() => editDropoff(picked, { notes: 'x' }))).toBe('delivery.edit-after-pickup');
    });
  });

  describe('failure, re-attempt and return', () => {
    it('marks a delivery failed at the door with the reason code only, then re-attempts it', () => {
      const failed = markFailed(atDoor(booked()), 'recipient-not-home', at, settings);
      expect(failed.status).toBe('DELIVERY_FAILED');
      // The history is shared with the merchant and the courier: the admin's note stays out.
      expect(failed.history.at(-1)).toMatchObject({
        type: 'delivery_failed',
        reason: 'recipient-not-home',
      });
      expect(failureEntry('recipient-not-home', 'rang twice')).toBe(
        'recipient-not-home: rang twice',
      );
      expect(failureEntry('other', undefined)).toBe('other');

      const again = run(failed, { type: 'reattempt_started' });
      expect(again).toMatchObject({ status: 'PICKED_UP', attempt: 2, courierId: 'c1' });
      const returning = run(
        markFailed(run(again, { type: 'arrived_at_dropoff' }), 'other', at, settings),
        { type: 'return_started' },
      );
      expect(returning.status).toBe('RETURNING');
    });

    it('refuses a failure before the courier has the parcel', () => {
      expect(refusal(() => markFailed(booked(), 'wrong-address', at, settings))).toBe(
        'delivery.invalid-transition',
      );
    });

    it(`stops after ${MAX_ATTEMPTS} attempts`, () => {
      let delivery = atDoor(booked());
      for (let n = 1; n < MAX_ATTEMPTS; n++) {
        delivery = run(
          markFailed(delivery, 'recipient-not-home', at, settings),
          { type: 'reattempt_started' },
          { type: 'arrived_at_dropoff' },
        );
      }
      expect(delivery.attempt).toBe(MAX_ATTEMPTS);
      const failed = markFailed(delivery, 'recipient-not-home', at, settings);
      expect(refusal(() => run(failed, { type: 'reattempt_started' }))).toBe(
        'delivery.attempts-exhausted',
      );
    });
  });

  describe('promise and lateness', () => {
    it("promises an on-demand delivery the Market's minutes after booking, a window by its end", () => {
      const delivery = booked();
      expect(promisedBy(delivery, settings)).toEqual(
        at.add({ minutes: settings.promise.onDemandMinutes }),
      );
      const end = at.add({ hours: 5 });
      expect(promisedBy({ ...delivery, window: { start: at, end } }, settings)).toEqual(end);
    });

    it('is late when under way past the promise or delivered after it, never when cancelled', () => {
      const promise = at.add({ minutes: 30 });
      const after = promise.add({ seconds: 1 });
      expect(isLate('PICKED_UP', promise, undefined, after)).toBe(true);
      expect(isLate('PICKED_UP', promise, undefined, promise)).toBe(false);
      expect(isLate('DELIVERED', promise, after, after)).toBe(true);
      expect(isLate('DELIVERED', promise, promise, after)).toBe(false);
      expect(isLate('CANCELLED', promise, undefined, after)).toBe(false);
    });

    it('reads the delivered instant from the history', () => {
      const delivery = atDoor(booked());
      expect(deliveredAt(delivery)).toBeUndefined();
      const later = at.add({ minutes: 40 });
      const history = [...delivery.history, { type: 'delivered' as const, at: later }];
      expect(deliveredAt({ history: history as DeliveryState['history'] })).toEqual(later);
    });
  });

  describe('credit note', () => {
    it('asks the whole fee, half of it (rounded down), or the cold-chain fee', () => {
      const chilled = booked('chilled');
      const total = chilled.quote.total.amount;
      expect(creditAmount(chilled, 'full')).toBe(total);
      expect(creditAmount(chilled, 'half')).toBe(total / 2n);
      expect(creditAmount(chilled, 'cold-chain')).toBe(chilled.quote.breakdown.coldChain.amount);
      expect(() => assertCreditShare(chilled, 'cold-chain')).not.toThrow();
    });

    it('refuses a cold-chain credit for an ambient parcel', () => {
      expect(refusal(() => assertCreditShare(booked(), 'cold-chain'))).toBe(
        'credit.no-cold-chain-fee',
      );
    });
  });

  describe('credit billable', () => {
    const assigned = (d: DeliveryState) =>
      run(d, { type: 'courier_assigned', courierId: 'c1', vehicle: 'bicycle' });

    it('takes a delivered delivery', () => {
      expect(() => assertCreditBillable(atDoor(booked()), settings)).toThrow(DeliveryDomainError);
      const delivered = run(atDoor(booked()), {
        type: 'delivered',
        proof: { kind: 'pin', pin: '0000' },
      } as never);
      expect(() => assertCreditBillable(delivered, settings)).not.toThrow();
    });

    it('refuses a delivery that is still open or was never billed', () => {
      expect(refusal(() => assertCreditBillable(booked(), settings))).toBe('credit.not-billable');
    });

    it('refuses a cancel from a status that costs nothing (dispatching)', () => {
      const cancelled = run(booked(), {
        type: 'cancelled',
        reason: 'changed mind',
        reasonCode: 'operator-cancelled',
      });
      expect(settings.cancellationFeeBps['dispatching'] ?? 0).toBe(0);
      expect(refusal(() => assertCreditBillable(cancelled, settings))).toBe('credit.not-billable');
    });

    it('refuses a cancel from scheduled, which has no history before the cancel', () => {
      const cancelled = {
        status: 'CANCELLED',
        mode: 'scheduled',
        history: [{ type: 'cancelled', status: 'CANCELLED', at }],
      } as const;
      expect(refusal(() => assertCreditBillable(cancelled as never, settings))).toBe(
        'credit.not-billable',
      );
    });

    it('takes a cancel from a status that costs a share of the fee (assigned)', () => {
      expect(settings.cancellationFeeBps['assigned']).toBeGreaterThan(0);
      const cancelled = run(assigned(booked()), {
        type: 'cancelled',
        reason: 'changed mind',
        reasonCode: 'operator-cancelled',
      });
      expect(() => assertCreditBillable(cancelled, settings)).not.toThrow();
    });
  });

  describe('credit ceiling', () => {
    const ceiling = BigInt(settings.credit.maxAmount);

    it('takes an amount up to the Market ceiling', () => {
      expect(() => assertCreditCeiling(ceiling, settings)).not.toThrow();
      expect(() => assertCreditCeiling(1n, settings)).not.toThrow();
    });

    it('refuses an amount above the ceiling', () => {
      expect(refusal(() => assertCreditCeiling(ceiling + 1n, settings))).toBe(
        'credit.above-ceiling',
      );
    });
  });

  it('searches the days of the Market time zone, with LIKE wildcards made literal', () => {
    const day = Temporal.PlainDate.from('2026-11-02');
    const search = searchFor(
      { text: ' 50%_Off\\ ', seller: '  ', bookedFrom: day, bookedTo: day, scheduledOn: day },
      settings.timezone,
    );
    const start = day.toZonedDateTime({ timeZone: settings.timezone }).toInstant();
    const end = day.add({ days: 1 }).toZonedDateTime({ timeZone: settings.timezone }).toInstant();
    expect(search).toEqual({
      text: '50off',
      bookedFrom: start,
      bookedTo: end,
      windowFrom: start,
      windowTo: end,
    });
    expect(likeText('%%')).toBeUndefined();
  });
});

describe('a delivery booked again', () => {
  it('keeps the reference with -R<n>, within 128 characters', () => {
    expect(rebookedReference('order-1', 1)).toBe('order-1-R1');
    const long = 'x'.repeat(128);
    expect(rebookedReference(long, 12)).toHaveLength(128);
    expect(rebookedReference(long, 12).endsWith('-R12')).toBe(true);
  });
});
