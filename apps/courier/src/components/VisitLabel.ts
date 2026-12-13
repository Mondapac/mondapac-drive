import type { RouteVisit } from '../api/schemas';
import { shortId } from '../domain/format';
import { t } from '../i18n';

/** "Pick up #AB12CD34" or "Drop off #AB12CD34" for one visit of a route. */
export function visitName(visit: Pick<RouteVisit, 'kind' | 'deliveryId'>): string {
  return t(visit.kind === 'pickup' ? 'route.pickup' : 'route.dropoff', {
    id: shortId(visit.deliveryId),
  });
}

/** The first visit not done yet, or null once the route is finished. */
export function nextVisit<T extends Pick<RouteVisit, 'done'>>(visits: readonly T[]): T | null {
  return visits.find((visit) => !visit.done) ?? null;
}
