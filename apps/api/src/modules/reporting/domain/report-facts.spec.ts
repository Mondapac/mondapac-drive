import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  nextDeliveryFact,
  withAssignment,
  withExhausted,
  withOfferSent,
  type DeliveryFact,
} from './report-facts';

const AT = Temporal.Instant.from('2026-12-12T00:00:00Z');

const fact = (over: Partial<DeliveryFact> = {}): DeliveryFact => ({
  deliveryId: '01990000-0000-7000-8000-000000000001',
  deliveryVersion: 1,
  number: 1,
  merchantId: 'm-1',
  sellerName: 'Seller A',
  serviceAreaCode: 'area-1',
  dropoffSuburb: null,
  mode: 'on_demand',
  temperature: 'ambient',
  vehicle: 'car',
  bookedAt: AT,
  windowEnd: null,
  status: 'DISPATCHING',
  courierId: null,
  dispatchOpenedAt: AT,
  assignedAt: null,
  pickedUpAt: null,
  deliveredAt: null,
  failedAt: null,
  cancelledAt: null,
  failureReason: null,
  cancelReason: null,
  coldBreach: false,
  feeMinor: 1500,
  currency: 'AUD',
  ...over,
});

describe('the delivery facts reporting keeps', () => {
  it('stores the first read, and a newer version over an older one', () => {
    const first = fact();
    expect(nextDeliveryFact(undefined, first)).toBe(first);
    const newer = fact({ deliveryVersion: 3, status: 'ASSIGNED' });
    expect(nextDeliveryFact(first, newer)).toEqual(newer);
  });

  it('never replaces a newer row with an older or equal read (events in any order)', () => {
    const stored = fact({ deliveryVersion: 4, status: 'DELIVERED' });
    expect(nextDeliveryFact(stored, fact({ deliveryVersion: 2 }))).toBeUndefined();
    expect(nextDeliveryFact(stored, fact({ deliveryVersion: 4 }))).toBeUndefined();
  });

  it('keeps the cancel reason, which only the cancel event carries', () => {
    const cancelled = fact({ deliveryVersion: 2, status: 'CANCELLED' });
    const withReason = nextDeliveryFact(cancelled, {
      ...cancelled,
      cancelReason: 'merchant-cancelled',
    });
    expect(withReason?.cancelReason).toBe('merchant-cancelled');
    expect(nextDeliveryFact(withReason, fact({ deliveryVersion: 3 }))?.cancelReason).toBe(
      'merchant-cancelled',
    );
  });
});

describe('the dispatch facts reporting keeps', () => {
  const id = 'd-1';

  it('counts offers and the highest round, and the round of the accepted offer', () => {
    let d = withOfferSent(undefined, id, 1);
    d = withOfferSent(d, id, 2);
    d = withOfferSent(d, id, 2);
    expect(d).toMatchObject({ offersSent: 3, rounds: 2, assignMethod: null });
    expect(withAssignment(d, id, 'offer')).toMatchObject({
      assignMethod: 'offer',
      acceptedRound: 2,
    });
  });

  it('records a dispatcher assignment without a round, and an exhausted job', () => {
    const exhausted = withExhausted(withOfferSent(undefined, id, 1), id, 3);
    expect(exhausted).toMatchObject({ exhausted: true, rounds: 3 });
    expect(withAssignment(exhausted, id, 'manual')).toMatchObject({
      assignMethod: 'manual',
      acceptedRound: null,
      exhausted: true,
    });
  });

  it('starts a row from any event, whichever arrives first', () => {
    expect(withAssignment(undefined, id, 'offer')).toMatchObject({
      acceptedRound: 1,
      offersSent: 0,
    });
    expect(withExhausted(undefined, id, 2)).toMatchObject({ rounds: 2, offersSent: 0 });
  });
});
