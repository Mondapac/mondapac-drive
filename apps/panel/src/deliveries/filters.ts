// The delivery list's filters, kept in the URL so a filtered list can be saved and shared:
// `show` (a tab), `status` (one status of that tab), `merchant` (one merchant's deliveries),
// `order=oldest` (the booked column's sort), and the search of package 64: `q` (number, reference, phone end, suburb or address), `seller`
// (the pickup contact), `courier`, the booked days `from`/`to` and the scheduled day `on`.
// Every value comes from a closed set, is a UUID, a day or short text; else it reads as none.

import { DELIVERY_STATUSES, type DeliveryStatus, UUID } from '../ops/types.ts';

/**
 * The tabs and the statuses each one asks the API for; an empty list asks for every status.
 * "Needs attention" asks the API for `attention=true`: a delivery whose dispatch rounds all
 * lapsed, whose cold chain was breached (the flag stays after drop-off), or that failed.
 */
export const LIST_TABS = {
  all: [],
  attention: [],
  waiting: ['DISPATCHING'],
  scheduled: ['SCHEDULED'],
  active: ['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF', 'RETURNING'],
  done: ['DELIVERED', 'DELIVERY_FAILED', 'RETURNED', 'CANCELLED'],
} as const satisfies Record<string, readonly DeliveryStatus[]>;
export type ListTab = keyof typeof LIST_TABS;
export const LIST_TAB_IDS = Object.keys(LIST_TABS) as ListTab[];

export interface ListFilter {
  readonly show: ListTab;
  readonly status: DeliveryStatus | null;
  readonly merchantId: string | null;
  readonly before: string | null;
  /** Free search text (at most 100 characters). */
  readonly q: string | null;
  /** Part of the seller's name (at most 120 characters). */
  readonly seller: string | null;
  readonly courierId: string | null;
  /** Booked on or after this day (`YYYY-MM-DD`, the Market's zone). */
  readonly bookedFrom: string | null;
  /** Booked on or before this day. */
  readonly bookedTo: string | null;
  /** A scheduled window that starts on this day. */
  readonly scheduledOn: string | null;
  /** Oldest booked first (`order=oldest`); newest first when absent or false. */
  readonly oldest?: boolean;
}

/** The search fields of a filter: what narrows every tab, and what the counts read. */
export const SEARCH_FIELDS = [
  'q',
  'seller',
  'courierId',
  'bookedFrom',
  'bookedTo',
  'scheduledOn',
] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];

/** The URL key of each search field. */
const URL_KEY: Readonly<Record<SearchField, string>> = {
  q: 'q',
  seller: 'seller',
  courierId: 'courier',
  bookedFrom: 'from',
  bookedTo: 'to',
  scheduledOn: 'on',
};

/** The API query key of each search field (`delivery/admin/deliveries` and its counts). */
const API_KEY: Readonly<Record<SearchField, string>> = {
  q: 'q',
  seller: 'seller',
  courierId: 'courierId',
  bookedFrom: 'bookedFrom',
  bookedTo: 'bookedTo',
  scheduledOn: 'scheduledOn',
};

const DAY = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** Text from the URL, trimmed, without control characters; null when empty or too long. */
function textOf(raw: string | null, max: number): string | null {
  if (raw === null) return null;
  // eslint-disable-next-line no-control-regex
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  return text === '' || text.length > max ? null : text;
}

/** The value of each search field the URL carries, checked. */
function searchOf(
  query: Record<string, string | string[] | undefined>,
): Pick<ListFilter, SearchField> {
  const raw = (field: SearchField) => one(query[URL_KEY[field]]);
  const day = (field: SearchField) => {
    const value = raw(field);
    return value !== null && DAY.test(value) ? value : null;
  };
  const courier = raw('courierId');
  return {
    q: textOf(raw('q'), 100),
    seller: textOf(raw('seller'), 120),
    courierId: courier !== null && UUID.test(courier) ? courier.toLowerCase() : null,
    bookedFrom: day('bookedFrom'),
    bookedTo: day('bookedTo'),
    scheduledOn: day('scheduledOn'),
  };
}

/** The statuses a tab's status picker offers: the tab's own, or every status. */
export function statusesOf(show: ListTab): readonly DeliveryStatus[] {
  const own: readonly DeliveryStatus[] = LIST_TABS[show];
  return own.length === 0 ? DELIVERY_STATUSES : own;
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** The filter of a list URL's query; an unknown or malformed value is dropped. */
export function parseListFilter(query: Record<string, string | string[] | undefined>): ListFilter {
  const rawShow = one(query['show']);
  const show = rawShow !== null && Object.hasOwn(LIST_TABS, rawShow) ? (rawShow as ListTab) : 'all';
  const rawStatus = one(query['status']);
  const status =
    rawStatus !== null && (statusesOf(show) as readonly string[]).includes(rawStatus)
      ? (rawStatus as DeliveryStatus)
      : null;
  const rawMerchant = one(query['merchant']);
  const merchantId =
    rawMerchant !== null && UUID.test(rawMerchant) ? rawMerchant.toLowerCase() : null;
  const rawBefore = one(query['before']);
  const before = rawBefore !== null && UUID.test(rawBefore) ? rawBefore.toLowerCase() : null;
  const oldest = one(query['order']) === 'oldest';
  return { show, status, merchantId, before, ...searchOf(query), ...(oldest ? { oldest } : {}) };
}

/** The search fields that hold a value, in a fixed order (the filter chips). */
export function activeSearch(filter: Partial<ListFilter>): SearchField[] {
  return SEARCH_FIELDS.filter((field) => filter[field] != null);
}

/** The list URL of a filter; the defaults are left out, so the plain list is `/deliveries`. */
export function listHref(filter: Partial<ListFilter>): string {
  const query = new URLSearchParams();
  if (filter.show !== undefined && filter.show !== 'all') query.set('show', filter.show);
  if (filter.status != null) query.set('status', filter.status);
  if (filter.merchantId != null) query.set('merchant', filter.merchantId);
  for (const field of activeSearch(filter)) query.set(URL_KEY[field], filter[field] as string);
  if (filter.oldest === true) query.set('order', 'oldest');
  if (filter.before != null) query.set('before', filter.before);
  const text = query.toString();
  return text === '' ? '/deliveries' : `/deliveries?${text}`;
}

/** The export link of a filter: the same filter, every page, as CSV. */
export function exportHref(filter: ListFilter): string {
  const href = listHref({ ...filter, before: null });
  return href.replace(/^\/deliveries/, '/deliveries/export.csv');
}

/** The search part of a filter as API query pairs. */
function searchPairs(filter: ListFilter, query: URLSearchParams): void {
  if (filter.merchantId !== null) query.set('merchantId', filter.merchantId);
  for (const field of activeSearch(filter)) query.set(API_KEY[field], filter[field] as string);
}

/** The API query of the tab counts of a filter (`delivery/admin/deliveries/counts`). */
export function countsQuery(filter: ListFilter): string {
  const query = new URLSearchParams();
  searchPairs(filter, query);
  const text = query.toString();
  return text === '' ? '' : `?${text}`;
}

/** How many deliveries a tab holds, from the counts. */
export function tabCount(
  show: ListTab,
  counts: {
    readonly byStatus: Partial<Record<DeliveryStatus, number>>;
    readonly attention: number;
  },
): number {
  if (show === 'attention') return counts.attention;
  const statuses: readonly DeliveryStatus[] = LIST_TABS[show];
  const all = statuses.length === 0 ? DELIVERY_STATUSES : statuses;
  return all.reduce((sum, status) => sum + (counts.byStatus[status] ?? 0), 0);
}

/** The API query of one page of a filter (the `delivery/admin/deliveries` list). */
export function apiQuery(filter: ListFilter, before: string | null, limit?: number): string {
  const query = new URLSearchParams();
  const statuses: readonly DeliveryStatus[] =
    filter.status !== null ? [filter.status] : LIST_TABS[filter.show];
  if (statuses.length > 0) query.set('status', statuses.join(','));
  searchPairs(filter, query);
  if (filter.show === 'attention') query.set('attention', 'true');
  if (filter.oldest === true) query.set('order', 'oldest');
  if (before !== null) query.set('before', before);
  if (limit !== undefined) query.set('limit', String(limit));
  const text = query.toString();
  return text === '' ? '' : `?${text}`;
}
