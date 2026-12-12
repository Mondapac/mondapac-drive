import type { ServerGet } from '../server/server-fetch.ts';
import { UUID } from '../ops/types.ts';
import { apiQuery, type ListFilter } from './filters.ts';
import type { DeliveryRow, DeliveryRowPage } from './types.ts';

/** API pages read at most for one export (100 rows each). */
export const EXPORT_MAX_PAGES = 50;
export const EXPORT_PAGE_ROWS = 100;

export type ExportRead =
  | { readonly kind: 'ok'; readonly rows: readonly DeliveryRow[]; readonly truncated: boolean }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'failed' };

/**
 * Every row of a filter, page by page, up to EXPORT_MAX_PAGES. A failure on the first page
 * fails the export; a later one fails it too, so a file never looks complete when it is not.
 */
export async function readExportRows(
  filter: ListFilter,
  read: (path: string) => Promise<ServerGet<DeliveryRowPage>>,
): Promise<ExportRead> {
  const rows: DeliveryRow[] = [];
  let before: string | null = null;
  for (let page = 0; page < EXPORT_MAX_PAGES; page += 1) {
    const answer = await read(
      `delivery/admin/deliveries${apiQuery(filter, before, EXPORT_PAGE_ROWS)}`,
    );
    if (answer.kind === 'signed-out') return answer;
    if (answer.kind !== 'ok') return { kind: 'failed' };
    rows.push(...answer.body.items);
    const next = answer.body.next;
    if (next === null || !UUID.test(next)) return { kind: 'ok', rows, truncated: false };
    before = next;
  }
  return { kind: 'ok', rows, truncated: true };
}

/** The columns of the export. The recipient's name, phone and address are never among them. */
export const EXPORT_COLUMNS = [
  'number',
  'reference',
  'status',
  'type',
  'booked_at',
  'promised_by',
  'delivered_at',
  'late',
  'seller',
  'dropoff_suburb',
  'dropoff_postcode',
  'pickup_postcode',
  'courier',
  'vehicle',
  'temperature',
  'attempt',
  'exception',
  'fee_minor_units',
  'currency',
] as const;

/**
 * One cell: quoted, inner quotes doubled, and a leading = + - @ tab or return made text with a
 * quote mark so a spreadsheet never runs it as a formula (CSV injection).
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** An instant as `YYYY-MM-DD HH:mm` in a zone (blank when absent or unreadable). */
export function zonedTime(iso: string | null | undefined, zone: string): string {
  if (iso === null || iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
}

/** The CSV text of the rows (CRLF lines, a header first), times in the zone. */
export function deliveriesCsv(
  rows: readonly DeliveryRow[],
  couriers: ReadonlyMap<string, string>,
  zone: string,
): string {
  const lines = [EXPORT_COLUMNS.map((column) => csvCell(column)).join(',')];
  for (const row of rows) {
    const cells: Record<(typeof EXPORT_COLUMNS)[number], string | number | boolean | null> = {
      number: row.number,
      reference: row.externalReference,
      status: row.status,
      type: row.mode,
      booked_at: zonedTime(row.createdAt, zone),
      promised_by: zonedTime(row.promisedBy, zone),
      delivered_at: zonedTime(row.deliveredAt, zone),
      late: row.late,
      seller: row.sellerName ?? null,
      dropoff_suburb: row.dropoffSuburb ?? null,
      dropoff_postcode: row.dropoffPostcode,
      pickup_postcode: row.pickupPostcode,
      courier: row.courierId === undefined ? null : (couriers.get(row.courierId) ?? row.courierId),
      vehicle: row.vehicle,
      temperature: row.temperature,
      attempt: row.attempt,
      exception: row.exception ?? null,
      fee_minor_units: row.total.amount,
      currency: row.total.currency,
    };
    lines.push(EXPORT_COLUMNS.map((column) => csvCell(cells[column])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}
