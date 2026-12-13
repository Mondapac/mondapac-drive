import { DEFAULT_SELLER_RANGE, SELLER_RANGES, type SellerRange, type SellerRow } from './types.ts';

export const SELLER_SORTS = ['deliveries', 'failure', 'late', 'name', 'recent'] as const;
export type SellerSort = (typeof SELLER_SORTS)[number];

export interface SellerQuery {
  readonly q: string | null;
  readonly days: SellerRange;
  readonly sort: SellerSort;
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** The list's URL parameters, checked: a value of another shape falls back to its default. */
export function parseSellerQuery(raw: Record<string, string | string[] | undefined>): SellerQuery {
  const q = one(raw['q'])?.trim().slice(0, 120) ?? '';
  const days = Number(one(raw['days']));
  const sort = one(raw['sort']);
  return {
    q: q === '' ? null : q,
    days: SELLER_RANGES.find((range) => range === days) ?? DEFAULT_SELLER_RANGE,
    sort: SELLER_SORTS.find((entry) => entry === sort) ?? 'deliveries',
  };
}

/** The panel's own URL for a query; defaults are left out so the plain list stays `/sellers`. */
export function sellersHref(query: SellerQuery): string {
  const params = new URLSearchParams();
  if (query.q !== null) params.set('q', query.q);
  if (query.days !== DEFAULT_SELLER_RANGE) params.set('days', String(query.days));
  if (query.sort !== 'deliveries') params.set('sort', query.sort);
  const text = params.toString();
  return text === '' ? '/sellers' : `/sellers?${text}`;
}

/** The API read for a query (the API filters by the lower-case part of the key). */
export function sellersApiPath(query: SellerQuery): string {
  const params = new URLSearchParams({ days: String(query.days) });
  if (query.q !== null) params.set('q', query.q.toLowerCase());
  return `delivery/admin/sellers?${params.toString()}`;
}

/** The seller's page; the key is URL-encoded, the window is kept. */
export function sellerHref(sellerKey: string, days: SellerRange): string {
  const base = `/sellers/${encodeURIComponent(sellerKey)}`;
  return days === DEFAULT_SELLER_RANGE ? base : `${base}?days=${days}`;
}

/** The delivery list filtered to a seller's name (the list's own seller search). */
export function sellerDeliveriesHref(name: string): string {
  return `/deliveries?seller=${encodeURIComponent(name)}`;
}

const byName = (a: SellerRow, b: SellerRow): number => a.name.localeCompare(b.name);

/** The rows in the chosen order; ties fall back to the name, so the order never jumps. */
export function sortSellers(rows: readonly SellerRow[], sort: SellerSort): readonly SellerRow[] {
  const copy = [...rows];
  const by: Record<SellerSort, (a: SellerRow, b: SellerRow) => number> = {
    deliveries: (a, b) => b.deliveries - a.deliveries || byName(a, b),
    failure: (a, b) => b.failureRatePercent - a.failureRatePercent || byName(a, b),
    late: (a, b) => b.latePickups - a.latePickups || byName(a, b),
    name: byName,
    recent: (a, b) => b.lastBookedAt.localeCompare(a.lastBookedAt) || byName(a, b),
  };
  return copy.sort(by[sort]);
}

/** A seller key from the page's `[sellerKey]` segment, or null when it is not a usable key. */
export function sellerKeyFromSegment(segment: string): string | null {
  let key: string;
  try {
    key = decodeURIComponent(segment);
  } catch {
    // Already decoded by Next, with a literal `%` in the name ("100% halal").
    key = segment;
  }
  // A dot segment would move the upstream path (Hassan L1).
  if (key.trim() === '.' || key.trim() === '..') return null;
  // eslint-disable-next-line no-control-regex
  if (key.length < 1 || key.length > 120 || /[\u0000-\u001f\u007f]/.test(key)) return null;
  return key;
}
