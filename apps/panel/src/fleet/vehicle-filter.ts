// The Vehicles page's filters, kept in the URL: `type`, `state` (in-use or out-of-use),
// `cold` (yes or no) and the page cursor `after`. Each value comes from a closed set (or is a
// UUID); anything else reads as none.

import { UUID } from '../ops/types.ts';

export const VEHICLE_TYPE_CODES = ['bicycle', 'motorbike', 'car', 'van'] as const;
export const VEHICLE_STATES = ['in-use', 'out-of-use'] as const;
export const COLD_CHOICES = ['yes', 'no'] as const;

export interface VehicleFilter {
  readonly type: (typeof VEHICLE_TYPE_CODES)[number] | null;
  readonly state: (typeof VEHICLE_STATES)[number] | null;
  readonly cold: (typeof COLD_CHOICES)[number] | null;
  readonly after: string | null;
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

function pick<T extends string>(list: readonly T[], raw: string | null): T | null {
  return raw !== null && (list as readonly string[]).includes(raw) ? (raw as T) : null;
}

/** The filter of a Vehicles page URL. */
export function parseVehicleFilter(
  query: Record<string, string | string[] | undefined>,
): VehicleFilter {
  const after = one(query['after']);
  return {
    type: pick(VEHICLE_TYPE_CODES, one(query['type'])),
    state: pick(VEHICLE_STATES, one(query['state'])),
    cold: pick(COLD_CHOICES, one(query['cold'])),
    after: after !== null && UUID.test(after) ? after.toLowerCase() : null,
  };
}

/** The page URL of a filter; the plain list is `/couriers/vehicles`. */
export function vehiclesHref(filter: Partial<VehicleFilter>): string {
  const query = new URLSearchParams();
  if (filter.type != null) query.set('type', filter.type);
  if (filter.state != null) query.set('state', filter.state);
  if (filter.cold != null) query.set('cold', filter.cold);
  if (filter.after != null) query.set('after', filter.after);
  const text = query.toString();
  return text === '' ? '/couriers/vehicles' : `/couriers/vehicles?${text}`;
}

/** The API query of a filter (`fleet/admin/vehicles`). */
export function vehiclesApiQuery(filter: VehicleFilter, limit: number): string {
  const query = new URLSearchParams();
  if (filter.type !== null) query.set('type', filter.type);
  if (filter.state !== null) query.set('active', String(filter.state === 'in-use'));
  if (filter.cold !== null) query.set('coldChain', String(filter.cold === 'yes'));
  if (filter.after !== null) query.set('after', filter.after);
  query.set('limit', String(limit));
  return `?${query.toString()}`;
}
