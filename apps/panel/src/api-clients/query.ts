import type { Merchant } from '../ops/types.ts';

export const CLIENT_SORTS = ['name', 'keys', 'endpoints', 'recent'] as const;
export type ClientSort = (typeof CLIENT_SORTS)[number];

export interface ClientQuery {
  readonly q: string | null;
  readonly sort: ClientSort;
}

export interface ClientRow {
  readonly merchant: Merchant;
  /** Null: not known (the read failed, or the session may not see it). */
  readonly activeKeys: number | null;
  readonly endpoints: number | null;
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** The list's URL parameters, checked: a value of another shape falls back to its default. */
export function parseClientQuery(raw: Record<string, string | string[] | undefined>): ClientQuery {
  const q = one(raw['q'])?.trim().slice(0, 100) ?? '';
  const sort = one(raw['sort']);
  return { q: q === '' ? null : q, sort: CLIENT_SORTS.find((entry) => entry === sort) ?? 'name' };
}

export function searchMerchants(
  merchants: readonly Merchant[],
  q: string | null,
): readonly Merchant[] {
  if (q === null) return merchants;
  const needle = q.toLocaleLowerCase();
  return merchants.filter((merchant) => merchant.name.toLocaleLowerCase().includes(needle));
}

/** The rows in the chosen order; ties fall back to the name, unknown counts go last. */
export function sortClients(rows: readonly ClientRow[], sort: ClientSort): readonly ClientRow[] {
  const byName = (a: ClientRow, b: ClientRow): number =>
    a.merchant.name.localeCompare(b.merchant.name);
  const by: Record<ClientSort, (a: ClientRow, b: ClientRow) => number> = {
    name: byName,
    keys: (a, b) => (b.activeKeys ?? -1) - (a.activeKeys ?? -1) || byName(a, b),
    endpoints: (a, b) => (b.endpoints ?? -1) - (a.endpoints ?? -1) || byName(a, b),
    recent: (a, b) => b.merchant.createdAt.localeCompare(a.merchant.createdAt) || byName(a, b),
  };
  return [...rows].sort(by[sort]);
}
