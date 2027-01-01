import type { DeliveryEventInput, DeliveryState } from './delivery';
import { DeliveryDomainError } from './errors';
import type { MarketDeliverySettings } from './market-settings';
import { needsColdChain } from './parcel';

// The courier a sandbox Market simulates (public API v1, package 104): a merchant testing its
// integration moves its own delivery one step at a time, and its webhooks fire as for a real
// courier. Only in a Market whose file allows a sandbox (`sandboxCourierId` present); a live
// Market never simulates.

export const SIMULATION_STEPS = ['next', 'fail'] as const;
export type SimulationStep = (typeof SIMULATION_STEPS)[number];

/**
 * The event a simulated courier records next: open dispatch, take the job, arrive, pick up with
 * a reading 1 °C under the limit, arrive at the drop-off, hand over with a PIN; or fail at the
 * door once it has the parcel. Refused with `sandbox.no-next-step` when nothing is left to do.
 */
export function simulatedEvent(
  delivery: DeliveryState,
  step: SimulationStep,
  settings: Pick<MarketDeliverySettings, 'coldChain' | 'sandboxCourierId'>,
): DeliveryEventInput {
  const courierId = settings.sandboxCourierId;
  if (courierId === undefined) {
    throw new DeliveryDomainError('sandbox.not-sandbox', 'This Market does not simulate couriers');
  }
  const reading = needsColdChain(delivery.parcel.temperature)
    ? { temperatureCelsius: settings.coldChain[delivery.parcel.temperature].maxCelsius - 1 }
    : {};
  if (step === 'fail') {
    if (delivery.status !== 'PICKED_UP' && delivery.status !== 'AT_DROPOFF') {
      throw new DeliveryDomainError(
        'sandbox.no-next-step',
        'A simulated failure needs the parcel picked up',
      );
    }
    return { type: 'delivery_failed', reason: 'Sandbox: simulated failure at the door' };
  }
  switch (delivery.status) {
    case 'SCHEDULED':
      return { type: 'dispatch_opened' };
    case 'DISPATCHING':
      return { type: 'courier_assigned', courierId, vehicle: delivery.quote.vehicle };
    case 'ASSIGNED':
      return { type: 'arrived_at_pickup' };
    case 'AT_PICKUP':
      return { type: 'picked_up', ...reading };
    case 'PICKED_UP':
      return { type: 'arrived_at_dropoff' };
    case 'AT_DROPOFF':
      return { type: 'delivered', proof: { kind: 'pin' }, ...reading };
    default:
      throw new DeliveryDomainError(
        'sandbox.no-next-step',
        `Nothing is left to simulate while the delivery is ${delivery.status}`,
      );
  }
}
