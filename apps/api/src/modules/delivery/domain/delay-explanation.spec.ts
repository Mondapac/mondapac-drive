import { geoPoint, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import { failureEntry, markFailed } from './admin-operations';
import {
  acceptedSuggestion,
  DELAY_EXPLANATION_MAX_CHARS,
  delayExplanationInput,
} from './delay-explanation';
import { applyDeliveryEvent, createDelivery, type DeliveryState } from './delivery';
import { parcel } from './parcel';
import { priceDelivery } from './pricing';

const at = Temporal.Instant.from('2026-12-16T00:00:00Z');

/** The parts of the input the tests read. */
interface Input {
  readonly timeline: { readonly event: string; readonly reason?: string }[];
  readonly [field: string]: unknown;
}
const parsed = (text: string) => JSON.parse(text) as Input;
const later = (minutes: number) => at.add({ minutes });
const pickup = {
  address: '1 Pickup Lane',
  suburb: 'Pickupville',
  postcode: '4000',
  point: geoPoint(-27.4711, 153.0211),
  contactName: 'Sender Person',
  contactPhone: '+61 400 000 001',
  notes: 'Back door code 4455',
};
const dropoff = {
  ...pickup,
  address: '9 Recipient Road',
  suburb: 'Dropton',
  contactName: 'Recipient Person',
  contactPhone: '+61 400 000 002',
  notes: 'Leave with neighbour Kim',
};

describe.each([AU, ZZ])('delay explanation input in %s', (marketId) => {
  const settings = markets.get(marketId);

  function lateDelivery(): DeliveryState {
    const p = parcel(5000, 20, 'chilled');
    let d = createDelivery({
      id: '0190a000-0000-7000-8000-000000000009' as Id<'Delivery'>,
      marketId,
      merchantId: 'merchant-secret-1',
      externalReference: 'order-secret-1',
      serviceAreaCode: 'area',
      pickup,
      dropoff,
      parcel: p,
      mode: 'on_demand',
      quote: priceDelivery(settings, { parcel: p, distanceMetres: 3000, mode: 'on_demand' }),
      createdAt: at,
    });
    const steps: [number, Parameters<typeof applyDeliveryEvent>[1]][] = [
      [5, { type: 'courier_assigned', courierId: 'courier-secret-1', vehicle: 'car' }],
      [9, { type: 'courier_unassigned' }],
      [30, { type: 'courier_assigned', courierId: 'courier-secret-2', vehicle: 'van' }],
      [45, { type: 'arrived_at_pickup' }],
      [70, { type: 'picked_up', temperatureCelsius: 3 }],
      [95, { type: 'arrived_at_dropoff' }],
    ];
    for (const [minutes, event] of steps) {
      d = applyDeliveryEvent(d, event, later(minutes), settings);
    }
    const failed = markFailed(d, 'recipient-not-home', later(100), settings);
    // A history reason may carry an admin's note after the code: only the code may reach a model.
    const last = failed.history.at(-1)!;
    return {
      ...failed,
      history: [
        ...failed.history.slice(0, -1),
        {
          ...last,
          reason: failureEntry('recipient-not-home', 'Called Recipient Person on +61 400 000 002'),
        },
        { ...last, type: 'cancelled', reason: 'Recipient Person asked to cancel' },
      ],
    };
  }

  const facts = {
    promisedBy: later(60),
    late: true,
    now: later(110),
    onDemandPromiseMinutes: 60,
    coldLimitCelsius: 5,
  };

  it('carries the timeline in minutes, the suburbs, the vehicle and the promise', () => {
    const input = parsed(delayExplanationInput(lateDelivery(), facts));
    expect(input).toMatchObject({
      mode: 'on_demand',
      status: 'DELIVERY_FAILED',
      pickupSuburb: 'Pickupville',
      dropoffSuburb: 'Dropton',
      late: true,
      minutesSinceBooking: 110,
      courierChanges: 1,
      promise: { onDemandMinutes: 60, promisedByMinutesAfterBooking: 60 },
      parcel: { temperature: 'chilled', coldLimitCelsius: 5 },
    });
    expect(input.timeline[0]).toMatchObject({ minutesAfterBooking: 0 });
    expect(input.timeline).toContainEqual(
      expect.objectContaining({
        event: 'courier_assigned',
        minutesAfterBooking: 5,
        vehicle: 'car',
      }),
    );
  });

  it('keeps the failure reason code and drops its note', () => {
    const input = parsed(delayExplanationInput(lateDelivery(), facts));
    const failed = input.timeline.find(
      (entry: { event: string }) => entry.event === 'delivery_failed',
    );
    expect(failed?.reason).toBe('recipient-not-home');
  });

  it('never carries a name, phone, address, note, coordinates, courier, merchant or reference', () => {
    const text = delayExplanationInput(lateDelivery(), facts);
    for (const secret of [
      'Person',
      '+61',
      'Lane',
      'Road',
      'Back door',
      'neighbour',
      '-27.47',
      '153.02',
      '4000',
      'courier-secret',
      'merchant-secret',
      'order-secret',
      'Called',
    ]) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('acceptedSuggestion (delay explanation)', () => {
  it('refuses an answer over the limit rather than cutting it', () => {
    expect(
      acceptedSuggestion('x'.repeat(DELAY_EXPLANATION_MAX_CHARS + 1), DELAY_EXPLANATION_MAX_CHARS),
    ).toBeNull();
    expect(
      acceptedSuggestion('The pickup wait took 25 minutes.', DELAY_EXPLANATION_MAX_CHARS),
    ).toBe('The pickup wait took 25 minutes.');
  });
});
