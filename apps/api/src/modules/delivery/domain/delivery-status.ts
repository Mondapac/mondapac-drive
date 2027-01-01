/**
 * Delivery lifecycle. A scheduled delivery waits in SCHEDULED until dispatch opens; an on-demand
 * one starts in DISPATCHING. DELIVERED, CANCELLED and RETURNED are final.
 */
export const DELIVERY_STATUSES = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERED',
  'DELIVERY_FAILED',
  'RETURNING',
  'RETURNED',
  'CANCELLED',
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const DELIVERY_EVENT_TYPES = [
  'dispatch_opened',
  'courier_assigned',
  'courier_unassigned',
  'arrived_at_pickup',
  'picked_up',
  'arrived_at_dropoff',
  'delivered',
  'delivery_failed',
  'return_started',
  'returned',
  'cancelled',
  'reattempt_started',
  'arrival_undone',
] as const;
export type DeliveryEventType = (typeof DELIVERY_EVENT_TYPES)[number];

/** Each event: the statuses it may happen in, and the status it leads to. */
export const TRANSITIONS: Record<
  DeliveryEventType,
  { readonly from: readonly DeliveryStatus[]; readonly to: DeliveryStatus }
> = {
  dispatch_opened: { from: ['SCHEDULED'], to: 'DISPATCHING' },
  courier_assigned: { from: ['DISPATCHING'], to: 'ASSIGNED' },
  courier_unassigned: { from: ['ASSIGNED', 'AT_PICKUP'], to: 'DISPATCHING' },
  arrived_at_pickup: { from: ['ASSIGNED'], to: 'AT_PICKUP' },
  picked_up: { from: ['AT_PICKUP'], to: 'PICKED_UP' },
  arrived_at_dropoff: { from: ['PICKED_UP'], to: 'AT_DROPOFF' },
  delivered: { from: ['AT_DROPOFF'], to: 'DELIVERED' },
  delivery_failed: { from: ['PICKED_UP', 'AT_DROPOFF'], to: 'DELIVERY_FAILED' },
  return_started: { from: ['DELIVERY_FAILED'], to: 'RETURNING' },
  returned: { from: ['RETURNING'], to: 'RETURNED' },
  cancelled: { from: ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'AT_PICKUP'], to: 'CANCELLED' },
  // A dispatcher sends the courier who still holds the parcel back to the door (package 64).
  reattempt_started: { from: ['DELIVERY_FAILED'], to: 'PICKED_UP' },
  // The courier takes back an automatic arrival (package 94). From AT_DROPOFF it goes back to
  // PICKED_UP instead (applyDeliveryEvent).
  arrival_undone: { from: ['AT_PICKUP', 'AT_DROPOFF'], to: 'ASSIGNED' },
};

/** The statuses before the courier has the parcel: the drop-off may still be edited. */
export const BEFORE_PICKUP: readonly DeliveryStatus[] = Object.freeze([
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
]);

export function isFinal(status: DeliveryStatus): boolean {
  return status === 'DELIVERED' || status === 'RETURNED' || status === 'CANCELLED';
}
