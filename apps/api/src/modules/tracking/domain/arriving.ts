import { straightLineMetres } from './geo-distance';
import type { LivePosition } from './live-position';
import type { TrackedDelivery } from './tracked-delivery';

/**
 * Whether the courier carrying a delivery is arriving: the delivery is picked up and running,
 * the position is its own courier's, and the courier is within `radiusMetres` (straight line,
 * boundary included) of the drop-off. A delivery whose pickup is itself within the radius never
 * arrives this way: the recipient was just told it is on the way, so a second SMS would only
 * repeat it.
 */
export function isArriving(
  delivery: TrackedDelivery,
  position: LivePosition | undefined,
  radiusMetres: number,
): boolean {
  if (delivery.status !== 'PICKED_UP' || delivery.endedAt !== undefined) return false;
  if (position === undefined || delivery.courierId !== position.courierId) return false;
  if (straightLineMetres(delivery.pickup, delivery.dropoff) <= radiusMetres) return false;
  return straightLineMetres(position.point, delivery.dropoff) <= radiusMetres;
}
