// The delivery list's filters, kept in the URL; every value comes from a closed shape.
import type { DeliveryStatus } from './types.ts';

export const TABS = {
  all: [],
  waiting: ['DISPATCHING', 'SCHEDULED'],
  active: ['ASSIGNED', 'AT_PICKUP', 'PICKED_UP', 'AT_DROPOFF', 'RETURNING'],
  done: ['DELIVERED', 'DELIVERY_FAILED', 'RETURNED', 'CANCELLED'],
} as const satisfies Record<string, readonly DeliveryStatus[]>;
export type Tab = keyof typeof TABS;
export const TAB_IDS = Object.keys(TABS) as Tab[];

export interface ListQuery {
  readonly tab: Tab;
  readonly q: string;
  readonly from: string;
  readonly to: string;
  readonly after: string;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
type Params = Readonly<Record<string, string | string[] | undefined>>;

export function listQueryOf(params: Params): ListQuery {
  const one = (key: string) => {
    const value = params[key];
    return typeof value === 'string' ? value : '';
  };
  const tab = one('tab');
  return {
    tab: TAB_IDS.find((id) => id === tab) ?? 'all',
    q: one('q').trim().slice(0, 100),
    from: DAY.test(one('from')) ? one('from') : '',
    to: DAY.test(one('to')) ? one('to') : '',
    after: UUID.test(one('after')) ? one('after') : '',
  };
}

function search(entries: Readonly<Record<string, string>>): string {
  const kept = Object.entries(entries).filter(([, value]) => value !== '');
  return kept.length === 0 ? '' : `?${new URLSearchParams(kept).toString()}`;
}

/** The panel's address of a filtered list. */
export const listHref = (query: ListQuery) =>
  `/merchant/deliveries${search({
    tab: query.tab === 'all' ? '' : query.tab,
    q: query.q,
    from: query.from,
    to: query.to,
    after: query.after,
  })}`;

/** The API read of a filtered list. */
export const apiPath = (query: ListQuery, limit = 25) =>
  `merchant-portal/deliveries${search({
    limit: String(limit),
    status: TABS[query.tab].join(','),
    q: query.q,
    from: query.from,
    to: query.to,
    starting_after: query.after,
  })}`;
