// The delivery list's column picker (panel gaps, 2026-12-16): which optional columns show. The
// Delivery column always shows. The choice is kept in a cookie of this browser, read by the
// server when it renders the table, so the list still works without script.

import { UUID } from '../ops/types.ts';

export const OPTIONAL_COLUMNS = [
  'status',
  'seller',
  'promised',
  'courier',
  'booked',
  'vehicle',
  'fee',
] as const;
export type ColumnId = (typeof OPTIONAL_COLUMNS)[number];

/** Shown when the browser has made no choice. */
export const DEFAULT_COLUMNS: readonly ColumnId[] = [
  'status',
  'seller',
  'promised',
  'courier',
  'fee',
];

/** The cookie that holds the shown columns, comma-separated. */
export const COLUMNS_COOKIE = 'drive-delivery-columns';

/** The columns a cookie value shows: unknown names are dropped; absent or empty, the defaults. */
export function columnsFrom(value: string | undefined): ReadonlySet<ColumnId> {
  if (value === undefined || value.trim() === '') return new Set(DEFAULT_COLUMNS);
  const picked = value
    .split(',')
    .map((item) => item.trim())
    .filter((item): item is ColumnId => (OPTIONAL_COLUMNS as readonly string[]).includes(item));
  // "none" is a choice too: every optional column hidden.
  return new Set(value.trim() === 'none' ? [] : picked);
}

/** The cookie value of a choice, in column order. */
export function columnsValue(shown: ReadonlySet<ColumnId>): string {
  const kept = OPTIONAL_COLUMNS.filter((id) => shown.has(id));
  return kept.length === 0 ? 'none' : kept.join(',');
}

/** The id of the form the list's row checkboxes belong to (the bulk actions bar). */
export const BULK_FORM_ID = 'delivery-bulk';

/** The most deliveries a bulk export names (one page of the list). */
export const MAX_PICKED = 100;

/** `ids`: absent is every row of the filter; otherwise 1 to 100 delivery ids, comma-separated. */
export function pickedIds(value: string | null): ReadonlySet<string> | null | 'invalid' {
  if (value === null) return null;
  const ids = value.split(',').map((item) => item.trim().toLowerCase());
  if (ids.length === 0 || ids.length > MAX_PICKED || ids.some((id) => !UUID.test(id))) {
    return 'invalid';
  }
  return new Set(ids);
}
