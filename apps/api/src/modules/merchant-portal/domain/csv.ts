import { err, ok, type Result } from '@mondapac-drive/shared-kernel';

// The portal's bulk import file (package 106; docs/merchant-portal/csv-import.md): a small,
// strict reader. Quoted fields with doubled quotes, commas and line breaks inside; LF or CRLF;
// no other dialect, so a broken file is refused rather than guessed at.

export const IMPORT_COLUMNS = [
  'externalReference',
  'displayReference',
  'pickupAddress',
  'pickupPostcode',
  'pickupContactName',
  'pickupContactPhone',
  'pickupNotes',
  'dropoffAddress',
  'dropoffPostcode',
  'dropoffContactName',
  'dropoffContactPhone',
  'dropoffNotes',
  'language',
  'weightGrams',
  'volumeLitres',
  'temperature',
  'vehicle',
  'windowStart',
  'windowEnd',
] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];

export const REQUIRED_IMPORT_COLUMNS: readonly ImportColumn[] = [
  'externalReference',
  'pickupAddress',
  'pickupPostcode',
  'pickupContactName',
  'pickupContactPhone',
  'dropoffAddress',
  'dropoffPostcode',
  'dropoffContactName',
  'dropoffContactPhone',
  'weightGrams',
  'volumeLitres',
  'temperature',
];

/** One data row: its number from 1 and its non-empty cells by column. */
export interface ImportFileRow {
  readonly row: number;
  readonly cells: Readonly<Partial<Record<ImportColumn, string>>>;
}

export type ImportFileProblem =
  | { readonly reason: 'empty' }
  | { readonly reason: 'quotes' }
  | { readonly reason: 'unknown-column' }
  | { readonly reason: 'duplicate-column' }
  | { readonly reason: 'missing-column'; readonly column: ImportColumn }
  | { readonly reason: 'cell-count'; readonly row: number }
  | { readonly reason: 'too-many-rows'; readonly max: number };

/** Splits the text into records of fields; null when a quote is out of place. */
export function parseRecords(text: string): string[][] | null {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let closed = false;
  const endField = () => {
    record.push(field);
    field = '';
    closed = false;
  };
  const endRecord = () => {
    endField();
    // A blank line is no record.
    if (record.length > 1 || record[0] !== '') records.push(record);
    record = [];
  };
  const source = text.startsWith('﻿') ? text.slice(1) : text;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') field += char;
      else if (source[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === ',') endField();
    else if (char === '\n') endRecord();
    else if (char === '\r' && source[i + 1] === '\n') continue;
    else if (char === '"' && field === '' && !closed) quoted = true;
    else if (char === '"' || closed) return null;
    else field += char;
  }
  if (quoted) return null;
  if (field !== '' || record.length > 0 || closed) endRecord();
  return records;
}

/** The header and rows of an import file, or why the whole file is refused. */
export function parseImportFile(
  text: string,
  maxRows: number,
): Result<readonly ImportFileRow[], ImportFileProblem> {
  const records = parseRecords(text);
  if (records === null) return err({ reason: 'quotes' });
  const [header, ...data] = records;
  if (header === undefined || data.length === 0) return err({ reason: 'empty' });
  const columns: ImportColumn[] = [];
  for (const raw of header) {
    const column = IMPORT_COLUMNS.find((known) => known === raw.trim());
    if (column === undefined) return err({ reason: 'unknown-column' });
    if (columns.includes(column)) return err({ reason: 'duplicate-column' });
    columns.push(column);
  }
  const missing = REQUIRED_IMPORT_COLUMNS.find((column) => !columns.includes(column));
  if (missing !== undefined) return err({ reason: 'missing-column', column: missing });
  if (data.length > maxRows) return err({ reason: 'too-many-rows', max: maxRows });
  const rows: ImportFileRow[] = [];
  for (const [index, fields] of data.entries()) {
    if (fields.length !== columns.length) return err({ reason: 'cell-count', row: index + 1 });
    rows.push({
      row: index + 1,
      cells: Object.fromEntries(
        columns.flatMap((column, at) => {
          const value = fields[at]!.trim();
          return value === '' ? [] : [[column, value]];
        }),
      ),
    });
  }
  return ok(rows);
}

const wholeNumber = (value: string | undefined): number | string | undefined =>
  value !== undefined && /^[0-9]{1,9}$/.test(value) ? Number(value) : value;

/** A row as a booking body; the booking's own schema then decides whether it is one. */
export function bookingOf(cells: ImportFileRow['cells']): Record<string, unknown> {
  const defined = <T extends Record<string, unknown>>(object: T) =>
    Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
  const stop = (side: 'pickup' | 'dropoff') =>
    defined({
      address: cells[`${side}Address`],
      postcode: cells[`${side}Postcode`],
      contactName: cells[`${side}ContactName`],
      contactPhone: cells[`${side}ContactPhone`],
      notes: cells[`${side}Notes`],
    });
  const scheduled = cells.windowStart !== undefined || cells.windowEnd !== undefined;
  return defined({
    externalReference: cells.externalReference,
    displayReference: cells.displayReference,
    pickup: stop('pickup'),
    dropoff: defined({ ...stop('dropoff'), language: cells.language }),
    parcel: defined({
      weightGrams: wholeNumber(cells.weightGrams),
      volumeLitres: wholeNumber(cells.volumeLitres),
      temperature: cells.temperature,
    }),
    mode: scheduled ? 'scheduled' : 'on_demand',
    window: scheduled ? defined({ start: cells.windowStart, end: cells.windowEnd }) : undefined,
    vehicle: cells.vehicle,
  });
}
