import { describe, expect, it, vi } from 'vitest';
import type { HistoryEntry } from '../ops/types.ts';
import type { ServerGet } from '../server/server-fetch.ts';
import { chartGeometry, readingsOf } from './cold-chain-chart.tsx';
import { availableActions } from './delivery-actions.tsx';
import { telHref } from './delivery-detail.tsx';
import {
  csvCell,
  deliveriesCsv,
  EXPORT_COLUMNS,
  EXPORT_MAX_PAGES,
  readExportRows,
  zonedTime,
} from './export-csv.ts';
import { parseListFilter } from './filters.ts';
import { deliveryLabel, type DeliveryRow, type DeliveryRowPage } from './types.ts';

vi.mock('server-only', () => ({}));

const COURIER = '0190a000-0000-7000-8000-0000000000c1';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const row = (n: number, extra: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: id(n),
  merchantId: id(900),
  externalReference: `MKT-${n}`,
  serviceAreaCode: 'greater-brisbane',
  mode: 'on_demand',
  status: 'DELIVERED',
  vehicle: 'car',
  temperature: 'chilled',
  pickupPostcode: '4000',
  dropoffPostcode: '4101',
  dropoffSuburb: 'South Brisbane',
  sellerName: 'Corner Butcher',
  courierId: COURIER,
  exception: null,
  total: { amount: '1250', currency: 'AUD' },
  createdAt: '2026-12-12T00:00:00Z',
  number: n,
  attempt: 1,
  promisedBy: '2026-12-12T01:00:00Z',
  late: false,
  deliveredAt: '2026-12-12T00:40:00Z',
  ...extra,
});

describe('the delivery export (CSV)', () => {
  it('makes a leading formula character text, and doubles quotes', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    for (const lead of ['+', '-', '@', '\t', '\r']) expect(csvCell(`${lead}1`)).toBe(`"'${lead}1"`);
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(true)).toBe('"true"');
  });

  it('writes times in the zone, AU and ZZ alike', () => {
    expect(zonedTime('2026-12-12T00:40:00Z', 'Australia/Brisbane')).toBe('2026-12-12 10:40');
    expect(zonedTime('2026-12-12T00:40:00Z', 'Asia/Tokyo')).toBe('2026-12-12 09:40');
    expect(zonedTime(null, 'UTC')).toBe('');
    expect(zonedTime('soon', 'UTC')).toBe('');
  });

  it('has a header and one line per delivery, with no recipient contact', () => {
    const csv = deliveriesCsv(
      [row(12, { late: true, sellerName: '=cmd' })],
      new Map([[COURIER, 'Sam Rider']]),
      'Australia/Brisbane',
    );
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(EXPORT_COLUMNS.map((column) => `"${column}"`).join(','));
    expect(lines[1]).toContain('"12","MKT-12","DELIVERED"');
    expect(lines[1]).toContain(`"'=cmd","South Brisbane","4101","4000","Sam Rider"`);
    expect(lines[1]).toContain('"1250","AUD"');
    expect(EXPORT_COLUMNS.join(' ')).not.toMatch(/phone|recipient|contact|address/);
  });

  it('reads every page of the filter, and stops at the cap', async () => {
    const page = (items: DeliveryRow[], next: string | null): ServerGet<DeliveryRowPage> => ({
      kind: 'ok',
      body: { items, next },
    });
    const two = vi
      .fn()
      .mockResolvedValueOnce(page([row(2)], id(2)))
      .mockResolvedValueOnce(page([row(1)], null));
    const filter = parseListFilter({ show: 'done', seller: 'corner' });
    expect(await readExportRows(filter, two)).toEqual({
      kind: 'ok',
      rows: [row(2), row(1)],
      truncated: false,
    });
    expect(two).toHaveBeenNthCalledWith(
      2,
      `delivery/admin/deliveries?status=DELIVERED%2CDELIVERY_FAILED%2CRETURNED%2CCANCELLED&seller=corner&before=${id(2)}&limit=100`,
    );
    const endless = vi.fn(() => Promise.resolve(page([row(1)], id(1))));
    const capped = await readExportRows(filter, endless);
    expect(endless).toHaveBeenCalledTimes(EXPORT_MAX_PAGES);
    expect(capped.kind === 'ok' && capped.truncated).toBe(true);
    const broken = vi
      .fn()
      .mockResolvedValueOnce(page([row(2)], id(2)))
      .mockResolvedValueOnce({ kind: 'unavailable' });
    expect(await readExportRows(filter, broken)).toEqual({ kind: 'failed' });
  });
});

describe('the actions of a delivery', () => {
  it('offers each step only where the status and the keys allow it', () => {
    expect(availableActions('ASSIGNED', true, true)).toEqual(['edit', 'credit']);
    expect(availableActions('AT_DROPOFF', true, false)).toEqual(['fail']);
    expect(availableActions('CANCELLED', true, false)).toEqual(['again']);
    expect(availableActions('DELIVERY_FAILED', true, true)).toEqual([
      'reattempt',
      'return',
      'again',
      'credit',
    ]);
    expect(availableActions('DELIVERED', false, true)).toEqual(['credit']);
    expect(availableActions('DELIVERED', false, false)).toEqual([]);
  });

  it('names a delivery by its number, or its reference before numbering', () => {
    expect(deliveryLabel({ number: 1042, externalReference: 'MKT-1' })).toBe('#1042');
    expect(deliveryLabel({ number: null, externalReference: 'MKT-1' })).toBe('MKT-1');
  });

  it('calls a phone number with digits and one leading plus only', () => {
    expect(telHref('+61 400 000 417')).toBe('tel:+61400000417');
    expect(telHref('0400 (000) 417')).toBe('tel:0400000417');
    expect(telHref('+61+400"><script>')).toBe('tel:+61400');
  });
});

describe('the cold-chain chart', () => {
  const entry = (at: string, celsius?: number): HistoryEntry => ({
    type: 'picked_up',
    status: 'PICKED_UP',
    at,
    ...(celsius === undefined ? {} : { temperatureCelsius: celsius }),
  });

  it('plots the readings in time order and always keeps the limit in range', () => {
    const readings = readingsOf([
      entry('2026-12-12T00:00:00Z'),
      entry('2026-12-12T00:10:00Z', 3),
      entry('2026-12-12T00:30:00Z', 7.5),
    ]);
    expect(readings).toEqual([
      { at: '2026-12-12T00:10:00Z', celsius: 3 },
      { at: '2026-12-12T00:30:00Z', celsius: 7.5 },
    ]);
    const geometry = chartGeometry(readings, 5);
    expect(geometry.low).toBeLessThan(0);
    expect(geometry.high).toBeGreaterThan(7.5);
    expect(geometry.points.map((point) => point.over)).toEqual([false, true]);
    expect(geometry.points[0]!.x).toBe(0);
    expect(geometry.points[1]!.x).toBe(320);
    expect(geometry.limitY).toBeGreaterThan(geometry.points[1]!.y);
    // A frozen parcel: readings and limit below zero.
    const frozen = chartGeometry([{ at: '2026-12-12T00:10:00Z', celsius: -20 }], -15);
    expect(frozen.low).toBeLessThan(-20);
    expect(frozen.points[0]!.x).toBe(160);
  });
});
