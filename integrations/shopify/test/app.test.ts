import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { createApp, type Deps, type Request } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { DriveClient, DriveError, type DriveApi } from '../src/drive-client.ts';
import { toShopifySubunits } from '../src/money.ts';
import { createHttpServer } from '../src/server.ts';
import { ShopifyAdminClient, type ShopifyAdmin } from '../src/shopify-admin.ts';
import { verifyDrive } from '../src/signatures.ts';
import { Store } from '../src/store.ts';

const NOW = 1_800_000_000;
const TOKEN = 'carrier-token-0123456789';

const MARKETS = [
  { id: 'AU', currency: 'AUD', postcode: '4000' },
  { id: 'ZZ', currency: 'JPY', postcode: 'ZZ1 9' },
];

const env = (market = MARKETS[0]!) => ({
  SHOPIFY_SHOP_DOMAIN: 'shop.myshopify.com',
  SHOPIFY_API_SECRET: 'app-secret',
  SHOPIFY_ACCESS_TOKEN: 'shpat_test',
  CARRIER_PATH_TOKEN: TOKEN,
  DRIVE_BASE_URL: 'https://drive.example.com/',
  DRIVE_API_KEY: 'mk1_test',
  DRIVE_MARKET_ID: market.id,
  DRIVE_CURRENCY: market.currency,
  DRIVE_WEBHOOK_SECRET: 'drive-secret',
  PICKUP_ADDRESS: '1 Example Street',
  PICKUP_POSTCODE: market.postcode,
  PICKUP_CONTACT_NAME: 'Shop',
  PICKUP_CONTACT_PHONE: '+10000000000',
});

function setup(options: { market?: (typeof MARKETS)[number]; drive?: Partial<DriveApi> } = {}) {
  const market = options.market ?? MARKETS[0]!;
  const calls: unknown[][] = [];
  const logs: string[] = [];
  const drive: DriveApi = {
    async quote(body) {
      calls.push(['quote', body]);
      return { total: { amount: '1295', currency: market.currency } };
    },
    async createDelivery(body, key) {
      calls.push(['create', body, key]);
      return { id: 'd-1', status: 'DISPATCHING' };
    },
    async cancelDelivery(id) {
      calls.push(['cancel', id]);
    },
    async trackingUrl(id) {
      return `https://track.example.com/${id}`;
    },
    ...options.drive,
  };
  const shopify: ShopifyAdmin = {
    async updateTracking(id, tracking) {
      calls.push(['tracking', id, tracking]);
    },
    async addEvent(orderId, id, status) {
      calls.push(['event', orderId, id, status]);
    },
  };
  const deps: Deps = {
    config: loadConfig(env(market)),
    drive,
    shopify,
    store: new Store(),
    nowSeconds: () => NOW,
    log: (event, fields) => logs.push(JSON.stringify({ event, ...fields })),
  };
  return { handle: createApp(deps), deps, calls, logs, market };
}

const request = (path: string, body: unknown, headers: Record<string, string> = {}): Request => ({
  method: 'POST',
  path,
  headers,
  rawBody: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)),
  correlationId: 'c-1',
});

const shopifyHook = (topic: string, body: unknown, secret = 'app-secret') =>
  request('/webhooks/shopify', body, {
    'x-shopify-topic': topic,
    'x-shopify-shop-domain': 'shop.myshopify.com',
    'x-shopify-hmac-sha256': createHmac('sha256', secret)
      .update(JSON.stringify(body))
      .digest('base64'),
  });

const driveHook = (event: { id: string }, secret = 'drive-secret', at = NOW) =>
  request('/webhooks/drive', event, {
    'drive-timestamp': String(at),
    'drive-signature': `v1=${createHmac('sha256', secret)
      .update(`${at}.${JSON.stringify(event)}`)
      .digest('hex')}`,
    'drive-event-id': event.id,
  });

const driveEvent = (status: string, extra: Record<string, unknown> = {}) => ({
  id: `e-${status}`,
  type: 'delivery.status-changed',
  occurredAt: '2027-01-01T00:00:00Z',
  data: { deliveryId: 'd-1', externalReference: 'shopify-77', status },
  ...extra,
});

const order = {
  id: 77,
  customer_locale: 'fa',
  shipping_lines: [{ code: 'mondapac-drive:on_demand' }],
  shipping_address: {
    name: 'Recipient Person',
    address1: '2 Other Road',
    city: 'Town',
    zip: '4001',
    phone: '(07) 3000-0000',
  },
  line_items: [{ grams: 500, quantity: 3 }],
  fulfillments: [{ id: 9001, status: 'success' }],
};

const rateRequest = (postcode: string) => ({
  rate: {
    destination: { postal_code: postcode, name: 'Recipient Person', address1: '2 Other Road' },
    items: [{ grams: 500, quantity: 2 }],
  },
});

for (const market of MARKETS) {
  describe(`rates, market ${market.id}`, () => {
    it('quotes without personal data and answers subunits', async () => {
      const { handle, calls } = setup({ market });
      const response = await handle(
        request(`/carrier-service/${TOKEN}`, rateRequest(market.postcode)),
      );
      const [rate] = (response.body as { rates: Record<string, string>[] }).rates;
      assert.equal(rate!['total_price'], market.currency === 'JPY' ? '129500' : '1295');
      assert.equal(rate!['currency'], market.currency);
      const sent = JSON.stringify(calls[0]![1]);
      assert.doesNotMatch(sent, /Recipient|Other Road/);
      assert.match(sent, /"weightGrams":1000/);
    });
  });
}

describe('rate failures answer no rates', () => {
  const failures: [string, Partial<DriveApi>][] = [
    ['outside the area', { quote: () => Promise.reject(new DriveError(422, 'area.not-served')) }],
    ['a timeout', { quote: () => Promise.reject(new DriveError(0, 'network')) }],
    ['another currency', { quote: async () => ({ total: { amount: '1', currency: 'XXX' } }) }],
    ['a float amount', { quote: async () => ({ total: { amount: '1.5', currency: 'AUD' } }) }],
  ];
  for (const [name, drive] of failures) {
    it(name, async () => {
      const { handle } = setup({ drive });
      const response = await handle(request(`/carrier-service/${TOKEN}`, rateRequest('4000')));
      assert.deepEqual(response, { status: 200, body: { rates: [] } });
    });
  }

  it('bad body or postcode', async () => {
    const { handle } = setup();
    for (const body of ['not json', rateRequest('')]) {
      const response = await handle(request(`/carrier-service/${TOKEN}`, body));
      assert.deepEqual(response.body, { rates: [] });
    }
  });

  it('a wrong path token is not found', async () => {
    const { handle } = setup();
    assert.equal((await handle(request('/carrier-service/wrong', {}))).status, 404);
  });
});

describe('Shopify webhooks', () => {
  it('books once with an idempotency key and writes tracking', async () => {
    const { handle, calls, logs } = setup();
    assert.equal((await handle(shopifyHook('orders/fulfilled', order))).status, 200);
    assert.equal((await handle(shopifyHook('orders/fulfilled', order))).status, 200);
    const creates = calls.filter((c) => c[0] === 'create');
    assert.equal(creates.length, 1);
    assert.equal(creates[0]![2], 'shopify:shop.myshopify.com:77:9001');
    const body = creates[0]![1] as Record<string, any>;
    assert.equal(body['externalReference'], 'shopify-77');
    assert.equal(body['dropoff'].contactPhone, '07 30000000');
    assert.equal(body['dropoff'].language, 'fa');
    assert.ok(calls.some((c) => c[0] === 'tracking' && c[1] === '9001'));
    assert.doesNotMatch(logs.join(), /Recipient|Other Road|3000/);
  });

  it('refuses a bad signature and another shop', async () => {
    const { handle, calls } = setup();
    assert.equal((await handle(shopifyHook('orders/fulfilled', order, 'wrong'))).status, 401);
    const other = shopifyHook('orders/fulfilled', order);
    assert.equal(
      (await handle({ ...other, headers: { ...other.headers, 'x-shopify-shop-domain': 'x' } }))
        .status,
      403,
    );
    assert.equal(calls.length, 0);
  });

  it('ignores another carrier, missing contact details and unknown topics', async () => {
    const { handle, calls } = setup();
    for (const [topic, body] of [
      ['orders/fulfilled', { ...order, shipping_lines: [{ code: 'post' }] }],
      ['orders/fulfilled', { ...order, shipping_address: { zip: '4001' } }],
      ['products/update', order],
    ] as const) {
      assert.equal((await handle(shopifyHook(topic, body))).status, 200);
    }
    assert.equal(calls.length, 0);
  });

  it('asks Shopify to retry a timeout, but not a refusal', async () => {
    for (const [error, status] of [
      [new DriveError(0, 'network'), 503],
      [new DriveError(429, 'rate'), 503],
      [new DriveError(422, 'area.not-served'), 200],
    ] as const) {
      const { handle } = setup({ drive: { createDelivery: () => Promise.reject(error) } });
      assert.equal((await handle(shopifyHook('orders/fulfilled', order))).status, status);
    }
  });

  it('cancels the delivery of a cancelled order', async () => {
    const { handle, calls } = setup();
    await handle(shopifyHook('orders/fulfilled', order));
    await handle(shopifyHook('orders/cancelled', order));
    assert.ok(calls.some((c) => c[0] === 'cancel' && c[1] === 'd-1'));
  });
});

describe('Drive webhooks', () => {
  async function booked() {
    const ctx = setup();
    await ctx.handle(shopifyHook('orders/fulfilled', order));
    ctx.calls.length = 0;
    return ctx;
  }

  it('updates the fulfilment once per event and ignores older ones', async () => {
    const { handle, calls } = await booked();
    const event = driveEvent('DELIVERED');
    assert.equal((await handle(driveHook(event))).status, 200);
    assert.equal((await handle(driveHook(event))).status, 200);
    const older = driveEvent('PICKED_UP', { occurredAt: '2026-01-01T00:00:00Z' });
    assert.equal((await handle(driveHook(older))).status, 200);
    assert.deepEqual(
      calls.filter((c) => c[0] === 'event'),
      [['event', '77', '9001', 'delivered']],
    );
  });

  it('refuses bad, stale and mismatched signatures', async () => {
    const { handle, calls } = await booked();
    const event = driveEvent('DELIVERED');
    assert.equal((await handle(driveHook(event, 'wrong'))).status, 401);
    assert.equal((await handle(driveHook(event, 'drive-secret', NOW - 301))).status, 401);
    const good = driveHook(event);
    const forged = { ...good, headers: { ...good.headers, 'drive-event-id': 'other' } };
    assert.equal((await handle(forged)).status, 400);
    assert.equal(calls.length, 0);
  });

  it('accepts any of several v1 entries', () => {
    const rawBody = Buffer.from('{}');
    const hex = createHmac('sha256', 's').update(`${NOW}.{}`).digest('hex');
    const check = (signatureHeader: string) =>
      verifyDrive({
        secret: 's',
        timestampHeader: String(NOW),
        signatureHeader,
        rawBody,
        nowSeconds: NOW + 300,
      });
    assert.equal(check(`v1=${'0'.repeat(64)},v1=${hex}`), true);
    assert.equal(check(`v2=${hex}`), false);
  });

  it('ignores a delivery that is not from this store', async () => {
    const { handle, calls } = await booked();
    const other = driveEvent('DELIVERED', {
      data: { deliveryId: 'x', externalReference: '__proto__', status: 'DELIVERED' },
    });
    assert.equal((await handle(driveHook(other))).status, 200);
    assert.equal(calls.length, 0);
  });

  it('answers 502 so Drive retries when Shopify fails, then applies', async () => {
    const ctx = await booked();
    const addEvent = ctx.deps.shopify.addEvent;
    ctx.deps.shopify.addEvent = () => Promise.reject(new Error('down'));
    const event = driveEvent('PICKED_UP');
    assert.equal((await ctx.handle(driveHook(event))).status, 502);
    ctx.deps.shopify.addEvent = addEvent;
    assert.equal((await ctx.handle(driveHook(event))).status, 200);
    assert.ok(ctx.calls.some((c) => c[0] === 'event' && c[3] === 'in_transit'));
  });
});

describe('clients', () => {
  const options = { baseUrl: 'https://d.example', apiKey: 'mk1_k', marketId: 'ZZ' };

  it('sends the contract headers and reads problem codes', async () => {
    const seen: [string, RequestInit][] = [];
    const client = new DriveClient({
      ...options,
      timeoutMs: 1000,
      fetch: async (url, init) => {
        seen.push([String(url), init!]);
        return new Response('{"code":"area.not-served"}', { status: 422 });
      },
    });
    await assert.rejects(client.createDelivery({ a: 1 }, 'key-1'), {
      status: 422,
      code: 'area.not-served',
    });
    assert.equal(seen[0]![0], 'https://d.example/v1/deliveries');
    assert.deepEqual(seen[0]![1].headers, {
      Authorization: 'Bearer mk1_k',
      'x-market-id': 'ZZ',
      'Content-Type': 'application/json',
      'Idempotency-Key': 'key-1',
    });
  });

  it('gives up after its timeout', async () => {
    // AbortSignal.timeout does not keep the process alive by itself.
    const keepAlive = setTimeout(() => {}, 2000);
    const client = new DriveClient({
      ...options,
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        }),
    });
    await assert.rejects(client.quote({}), { status: 0 });
    clearTimeout(keepAlive);
  });

  it('calls the documented Shopify paths', async () => {
    const urls: string[] = [];
    const admin = new ShopifyAdminClient({
      shopDomain: 's.myshopify.com',
      accessToken: 't',
      apiVersion: 'v',
      fetch: async (url) => {
        urls.push(String(url));
        return new Response('{}');
      },
    });
    await admin.updateTracking('1', { company: 'c', number: 'n', url: 'u' });
    await admin.addEvent('2', '1', 'delivered');
    assert.deepEqual(urls, [
      'https://s.myshopify.com/admin/api/v/fulfillments/1/update_tracking.json',
      'https://s.myshopify.com/admin/api/v/orders/2/fulfillments/1/events.json',
    ]);
  });
});

describe('plumbing', () => {
  it('converts money without floats', () => {
    assert.equal(toShopifySubunits({ amount: '9007199254740993', currency: 'AUD' }), '9007199254740993');
    assert.equal(toShopifySubunits({ amount: '0', currency: 'JPY' }), '0');
    assert.throws(() => toShopifySubunits({ amount: '-1', currency: 'AUD' }));
  });

  it('validates configuration', () => {
    assert.throws(() => loadConfig({ ...env(), DRIVE_BASE_URL: 'http://drive.example.com' }));
    assert.throws(() => loadConfig({ ...env(), DRIVE_API_KEY: '' }), /DRIVE_API_KEY/);
  });

  it('keeps state across restarts', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mdd-'));
    const path = join(dir, 'state.json');
    new Store(path).saveOrder('r', { orderId: '1', fulfillmentIds: [] });
    assert.equal(new Store(path).order('r')!.orderId, '1');
    rmSync(dir, { recursive: true });
  });

  it('serves over HTTP', async () => {
    const { handle } = setup();
    const server = createHttpServer(handle, () => {});
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const big = await fetch(`${base}/webhooks/drive`, { method: 'POST', body: 'x'.repeat(1_000_001) });
    assert.equal(big.status, 413);
    server.close();
  });
});
