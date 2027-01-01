import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import { applyDeliveryEvent, type DeliveryState } from './delivery';
import { changeEvents } from './events/delivery-events';
import { waitingSecondsOf } from './waiting-time';

const START = Temporal.Instant.from('2026-11-02T00:00:00Z');
const at = (seconds: number) => START.add({ seconds });
const COURIER = '01990000-0000-7000-8000-0000000000c1';

function assigned(status: 'ASSIGNED' | 'PICKED_UP'): DeliveryState {
  const stop = { address: '1 A St', postcode: '1', point: geoPoint(0, 0) };
  return {
    id: '01990000-0000-7000-8000-0000000000d1' as Id<'Delivery'>,
    status,
    courierId: COURIER,
    history: [],
    version: 1,
    pickup: { ...stop, contactName: 'a', contactPhone: '1' },
    dropoff: { ...stop, contactName: 'b', contactPhone: '2' },
  } as unknown as DeliveryState;
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('undoing an automatic arrival in %s', (_code, marketId) => {
  const settings = markets.get(marketId);

  it.each([
    ['ASSIGNED', 'arrived_at_pickup'],
    ['PICKED_UP', 'arrived_at_dropoff'],
  ] as const)('goes back to %s and drops the waiting', (status, type) => {
    const arrived = applyDeliveryEvent(
      assigned(status),
      { type, courierId: COURIER, reason: 'geofence' },
      at(0),
      settings,
    );
    const undone = applyDeliveryEvent(
      arrived,
      { type: 'arrival_undone', courierId: COURIER },
      at(60),
      settings,
    );
    expect(undone.status).toBe(status);
    expect(waitingSecondsOf(undone.history, at(600))).toEqual({ pickup: 0, dropoff: 0 });
    expect(changeEvents(arrived, undone)).toHaveLength(1);
  });

  it('refuses a manual arrival, another courier and a later step', () => {
    const undo = { type: 'arrival_undone', courierId: COURIER } as const;
    const manual = applyDeliveryEvent(
      assigned('ASSIGNED'),
      { type: 'arrived_at_pickup' },
      at(0),
      settings,
    );
    expect(() => applyDeliveryEvent(manual, undo, at(1), settings)).toThrow(/automatic/);
    const auto = applyDeliveryEvent(
      assigned('ASSIGNED'),
      { type: 'arrived_at_pickup', courierId: COURIER, reason: 'geofence' },
      at(0),
      settings,
    );
    expect(() =>
      applyDeliveryEvent(auto, { ...undo, courierId: 'other' }, at(1), settings),
    ).toThrow(/automatic/);
    expect(() => applyDeliveryEvent(assigned('ASSIGNED'), undo, at(1), settings)).toThrow();
  });
});
