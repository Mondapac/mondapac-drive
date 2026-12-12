import { describe, expect, it, vi } from 'vitest';
import type { DeliveryRow, DeliveryRowPage } from './types.ts';
import type { ServerGet } from '../server/server-fetch.ts';
import {
  activeSearch,
  apiQuery,
  countsQuery,
  exportHref,
  listHref,
  parseListFilter,
  tabCount,
} from './filters.ts';
import { readListPage } from './list-page.ts';

const MERCHANT = '0190a000-0000-7000-8000-0000000000e1';
const CURSOR = '0190a000-0000-7000-8000-0000000000f1';
const COURIER = '0190a000-0000-7000-8000-0000000000c1';
const NO_SEARCH = {
  q: null,
  seller: null,
  courierId: null,
  bookedFrom: null,
  bookedTo: null,
  scheduledOn: null,
} as const;

/** A summary with a numbered UUID id, newest first by number. */
const row = (n: number, extra: Partial<DeliveryRow> = {}): DeliveryRow => ({
  id: `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  merchantId: MERCHANT,
  externalReference: `order-${n}`,
  serviceAreaCode: 'BNE',
  mode: 'on_demand',
  status: 'DELIVERED',
  vehicle: 'car',
  temperature: 'chilled',
  pickupPostcode: '4000',
  dropoffPostcode: '4101',
  exception: null,
  total: { amount: '1250', currency: 'AUD' },
  createdAt: '2026-10-25T00:00:00Z',
  number: n,
  attempt: 1,
  promisedBy: '2026-10-25T01:00:00Z',
  late: false,
  deliveredAt: null,
  ...extra,
});

describe('delivery list filter in the URL', () => {
  it('reads a saved filter back, and drops what is not in its closed set', () => {
    expect(
      parseListFilter({ show: 'active', status: 'PICKED_UP', merchant: MERCHANT.toUpperCase() }),
    ).toEqual({
      show: 'active',
      status: 'PICKED_UP',
      merchantId: MERCHANT,
      before: null,
      ...NO_SEARCH,
    });
    // A status outside the tab, an unknown tab, a prototype key and a bad id read as no filter.
    expect(parseListFilter({ show: 'active', status: 'DELIVERED' }).status).toBeNull();
    expect(parseListFilter({ show: 'toString' }).show).toBe('all');
    expect(parseListFilter({ show: ['active', 'done'], merchant: 'x', before: '1' })).toEqual({
      show: 'all',
      status: null,
      merchantId: null,
      before: null,
      ...NO_SEARCH,
    });
  });

  it('reads the search of package 64, and drops a value of the wrong shape', () => {
    const filter = parseListFilter({
      q: '  0417 ',
      seller: 'Halal Corner',
      courier: COURIER.toUpperCase(),
      from: '2026-12-01',
      to: '2026-12-31',
      on: '2026-12-13',
    });
    expect(filter).toMatchObject({
      q: '0417',
      seller: 'Halal Corner',
      courierId: COURIER,
      bookedFrom: '2026-12-01',
      bookedTo: '2026-12-31',
      scheduledOn: '2026-12-13',
    });
    expect(activeSearch(filter)).toEqual([
      'q',
      'seller',
      'courierId',
      'bookedFrom',
      'bookedTo',
      'scheduledOn',
    ]);
    expect(
      parseListFilter({
        q: 'x'.repeat(101),
        seller: '   ',
        courier: 'sam',
        from: '2026-13-01',
        to: '1 Dec',
        on: ['2026-12-13'],
      }),
    ).toMatchObject(NO_SEARCH);
    expect(parseListFilter({ q: 'a\u0000b' }).q).toBe('a b');
  });

  it('keeps the search in the list, export and counts URLs, without the cursor in the export', () => {
    const filter = parseListFilter({
      show: 'done',
      q: '#12',
      courier: COURIER,
      from: '2026-12-01',
      before: CURSOR,
    });
    expect(listHref(filter)).toBe(
      `/deliveries?show=done&q=%2312&courier=${COURIER}&from=2026-12-01&before=${CURSOR}`,
    );
    expect(exportHref(filter)).toBe(
      `/deliveries/export.csv?show=done&q=%2312&courier=${COURIER}&from=2026-12-01`,
    );
    expect(apiQuery(filter, null)).toBe(
      `?status=DELIVERED%2CDELIVERY_FAILED%2CRETURNED%2CCANCELLED&q=%2312&courierId=${COURIER}&bookedFrom=2026-12-01`,
    );
    expect(countsQuery(filter)).toBe(`?q=%2312&courierId=${COURIER}&bookedFrom=2026-12-01`);
    expect(countsQuery(parseListFilter({}))).toBe('');
  });

  it('counts a tab from the statuses it holds, and "needs attention" from its own figure', () => {
    const counts = { byStatus: { DISPATCHING: 2, DELIVERED: 5, RETURNED: 1 }, attention: 3 };
    expect(tabCount('all', counts)).toBe(8);
    expect(tabCount('waiting', counts)).toBe(2);
    expect(tabCount('done', counts)).toBe(6);
    expect(tabCount('active', counts)).toBe(0);
    expect(tabCount('attention', counts)).toBe(3);
  });

  it('writes the shortest URL for a filter and round-trips it', () => {
    expect(listHref({})).toBe('/deliveries');
    const filter = {
      show: 'attention',
      status: null,
      merchantId: MERCHANT,
      before: CURSOR,
      ...NO_SEARCH,
    } as const;
    const href = listHref(filter);
    expect(href).toBe(`/deliveries?show=attention&merchant=${MERCHANT}&before=${CURSOR}`);
    const query = Object.fromEntries(new URL(href, 'http://panel.test').searchParams);
    expect(parseListFilter(query)).toEqual(filter);
  });

  it('asks the API for the tab or the one status, and the merchant', () => {
    expect(apiQuery(parseListFilter({ show: 'waiting' }), null)).toBe('?status=DISPATCHING');
    expect(
      apiQuery(parseListFilter({ show: 'done', status: 'RETURNED', merchant: MERCHANT }), CURSOR),
    ).toBe(`?status=RETURNED&merchantId=${MERCHANT}&before=${CURSOR}`);
    expect(apiQuery(parseListFilter({ show: 'attention' }), null, 100)).toBe(
      '?attention=true&limit=100',
    );
    expect(
      apiQuery(
        parseListFilter({ show: 'attention', status: 'DELIVERED', merchant: MERCHANT }),
        null,
      ),
    ).toBe(`?status=DELIVERED&merchantId=${MERCHANT}&attention=true`);
  });
});

describe('one page of the delivery list', () => {
  const ok = (items: DeliveryRow[], next: string | null): ServerGet<DeliveryRowPage> => ({
    kind: 'ok',
    body: { items, next },
  });

  it('reads one API page for a status tab and keeps a UUID cursor only', async () => {
    const read = vi.fn(() => Promise.resolve(ok([row(2), row(1)], 'not-a-uuid')));
    const page = await readListPage(parseListFilter({ show: 'done' }), read);
    expect(read).toHaveBeenCalledWith(
      'delivery/admin/deliveries?status=DELIVERED%2CDELIVERY_FAILED%2CRETURNED%2CCANCELLED',
    );
    expect(page).toEqual({ kind: 'ok', items: [row(2), row(1)], next: null });
  });

  it('reads one API page for "needs attention" with the attention filter and the cursor', async () => {
    const failed = row(5, { status: 'DELIVERY_FAILED' });
    const read = vi.fn(() => Promise.resolve(ok([failed], CURSOR)));
    const page = await readListPage(parseListFilter({ show: 'attention', before: CURSOR }), read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(`delivery/admin/deliveries?attention=true&before=${CURSOR}`);
    expect(page).toEqual({ kind: 'ok', items: [failed], next: CURSOR });
  });

  it('signs out on 401 and fails on an error', async () => {
    expect(
      await readListPage(parseListFilter({}), () => Promise.resolve({ kind: 'signed-out' })),
    ).toEqual({
      kind: 'signed-out',
    });
    expect(
      await readListPage(parseListFilter({ show: 'attention' }), () =>
        Promise.resolve({ kind: 'unavailable' }),
      ),
    ).toEqual({
      kind: 'failed',
    });
  });
});
