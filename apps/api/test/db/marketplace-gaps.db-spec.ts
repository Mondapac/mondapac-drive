import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryRecipients, DeliveryReferences } from '../../src/modules/delivery';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { billingMarkets } from '../support/billing-markets';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS, testMarketId } from '../support/test-config';
import {
  TestActors,
  type AdminActor,
  type CourierActor,
  type MerchantActor,
} from './actor-support';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Package 109, what the marketplace integration was missing on the older /delivery API, on the
// real application and database for both Market fixtures: the quote's ETA and expiry, a display
// reference apart from externalReference, proof on the DELIVERED webhook and the merchant's read,
// and every fee line told to the merchant (webhook with the delivery's running total, and the
// merchant's own fee-line listing). Drive computes every delivery cost; the marketplace none.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-17T03:00:00Z');

interface FeeLineBody {
  id: string;
  kind: string;
  deliveryId: string;
  externalReference: string;
  amount: string;
  tax: string;
  currency: string;
  occurredAt: string;
  recordedAt: string;
  capped: boolean;
}

interface Total {
  amount: string;
  tax: string;
  currency: string;
  lines: number;
}

describe('marketplace integration gaps (database integration)', () => {
  const clock = new FixedClock(T0);
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) }),
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const settings = billingMarkets.get(testMarketId(code));
    let admin: AdminActor;
    let merchant: MerchantActor;
    let other: MerchantActor;
    let courier: CourierActor;

    const send = (method: 'get' | 'post', route: string, headers: object, body?: object) => {
      const pending = request(app.getHttpServer())
        [method](route)
        .set({ 'x-market-id': code, ...headers });
      return body === undefined ? pending : pending.send(body);
    };

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      other = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      const subscribed = await send(
        'post',
        '/notifications/webhook-subscriptions',
        merchant.headers,
        {
          url: 'https://hooks109.example.com/drive',
          eventTypes: ['delivery.status-changed', 'delivery.fee-line-recorded'],
        },
      );
      expect(subscribed.status).toBe(201);
    });

    const stop = (lat: number, name: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: '+61 400 000 417',
    });
    const parcel = { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' };

    async function book(extra: object = {}) {
      const created = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID()}`,
        pickup: stop(-27.47, 'Shop 109'),
        dropoff: stop(-27.49, 'Recipient'),
        parcel,
        mode: 'on_demand',
        ...extra,
      });
      expect(created.status).toBe(201);
      return created.body as {
        id: string;
        externalReference: string;
        displayReference: string | null;
        proof: unknown;
        quote: { total: { amount: string } };
      };
    }

    const step = async (id: string, body: object) => {
      const done = await send(
        'post',
        `/delivery/courier/deliveries/${id}/events`,
        courier.headers,
        body,
      );
      expect(done.status).toBe(200);
    };
    const pinOf = async (id: string) =>
      (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;
    const assign = async (id: string) => {
      const assigned = await send(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
        {
          type: 'courier_assigned',
          courierId: courier.accountId,
          vehicle: 'car',
        },
      );
      expect(assigned.status).toBe(200);
    };
    async function deliver(id: string) {
      await assign(id);
      await step(id, { type: 'arrived_at_pickup' });
      await step(id, { type: 'picked_up' });
      await step(id, { type: 'arrived_at_dropoff' });
      await step(id, { type: 'delivered', proof: { kind: 'pin', pin: await pinOf(id) } });
    }

    /** Publishes and dispatches until the merchant's webhook calls of `type` reach `expected`. */
    async function settleCalls(deliveryId: string, type: string, expected: number) {
      const relay = app.get<OutboxRelay>(OUTBOX_RELAY);
      const dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await sql.query(
          `UPDATE "platform"."event_delivery" SET "next_attempt_at" = $1::timestamptz
            WHERE "status" = 'pending' AND ("subscriber" LIKE 'billing.%' OR "subscriber" LIKE 'notifications.%')
              AND "next_attempt_at" > $1::timestamptz`,
          [clock.now().toString()],
        );
        while ((await relay.runOnce()).published > 0);
        while ((await dispatcher.runOnce()).claimed > 0);
        const found = await callsOf(deliveryId, type);
        if (found.length >= expected) return found;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return callsOf(deliveryId, type);
    }
    const callsOf = async (deliveryId: string, type: string) =>
      (
        await sql.query<{ body: string }>(
          `SELECT c.body FROM notifications.webhook_calls c
             WHERE c.event_type = $1 AND c.body::jsonb -> 'data' ->> 'deliveryId' = $2
             ORDER BY c.created_at, c.id`,
          [type, deliveryId],
        )
      ).rows.map((row) => JSON.parse(row.body) as { id: string; data: Record<string, unknown> });

    it('answers a quote with its expiry and, on demand, its pickup and drop-off ETA', async () => {
      clock.set(T0);
      const quoted = await send('post', '/delivery/quotes', merchant.headers, {
        pickup: { postcode: POSTCODE[code], point: { lat: -27.47, lng: 153.02 } },
        dropoff: { postcode: POSTCODE[code], point: { lat: -27.49, lng: 153.02 } },
        parcel,
        mode: 'on_demand',
      });
      expect(quoted.status).toBe(200);
      const body = quoted.body as {
        expiresAt: string;
        pickupEtaMinutes: number;
        dropoffEtaMinutes: number;
        total: unknown;
      };
      expect(Temporal.Instant.from(body.expiresAt).epochMilliseconds).toBeGreaterThan(
        T0.epochMilliseconds,
      );
      expect(body.pickupEtaMinutes).toBeGreaterThan(0);
      expect(body.dropoffEtaMinutes).toBeGreaterThan(body.pickupEtaMinutes);
      expect(body.total).toBeDefined();
    });

    it('shows the recipient the display reference and keeps externalReference for the merchant', async () => {
      clock.set(T0);
      const plain = await book();
      expect(plain.displayReference).toBeNull();
      const shown = await book({ displayReference: 'ORD-1090' });
      expect(shown.displayReference).toBe('ORD-1090');
      const references = app.get(DeliveryReferences, { strict: false });
      const system = testCallContext(marketOf(code), 'system');
      await expect(
        references.referenceFor(system, shown.id as Id<'Delivery'>),
      ).resolves.toMatchObject({
        externalReference: shown.externalReference,
        shownReference: 'ORD-1090',
        proof: null,
      });
      const bad = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID()}`,
        displayReference: 'Jane Smith',
        pickup: stop(-27.47, 'Shop 109'),
        dropoff: stop(-27.49, 'Recipient'),
        parcel,
        mode: 'on_demand',
      });
      expect(bad.status).toBe(400);
      // The recipient's SMS row keeps the display reference, not the external one.
      await settleCalls(shown.id, 'delivery.status-changed', 0);
      const sms = await sql.query<{ reference: string }>(
        'SELECT reference FROM notifications.sms_messages WHERE delivery_id = $1',
        [shown.id],
      );
      for (const row of sms.rows) expect(row.reference).toBe('ORD-1090');
    });

    it('issues the merchant a recipient tracking link on the older delivery routes', async () => {
      clock.set(T0);
      const booked = await book();
      const route = `/delivery/deliveries/${booked.id}/tracking-link`;
      // Tracking learns of the booking from its event: publish and dispatch until it has.
      const relay = app.get<OutboxRelay>(OUTBOX_RELAY);
      const dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
      let issued = await send('post', route, merchant.headers);
      for (let attempt = 0; attempt < 25 && issued.status === 404; attempt += 1) {
        while ((await relay.runOnce()).published > 0);
        while ((await dispatcher.runOnce()).claimed > 0);
        await new Promise((resolve) => setTimeout(resolve, 200));
        issued = await send('post', route, merchant.headers);
      }
      expect(issued.status).toBe(201);
      const link = issued.body as { url: string; expiresAt: string };
      expect(link.url).toMatch(/^https:\/\/track\./);
      expect(Temporal.Instant.from(link.expiresAt).epochMilliseconds).toBeGreaterThan(
        T0.epochMilliseconds,
      );
      // A new link each call.
      const again = await send('post', route, merchant.headers);
      expect((again.body as { url: string }).url).not.toBe(link.url);
      // Another merchant's delivery, or a malformed id, is a missing one.
      const foreign = await send('post', route, other.headers);
      expect(foreign.status).toBe(404);
      expect((foreign.body as { code: string }).code).toBe('delivery.not-found');
      const malformed = await send(
        'post',
        '/delivery/deliveries/not-an-id/tracking-link',
        merchant.headers,
      );
      expect(malformed.status).toBe(404);
    });

    it('tells the merchant every fee line with the running total, and lists them', async () => {
      clock.set(T0);
      const delivered = await book();
      await deliver(delivered.id);
      const statusCalls = await settleCalls(delivered.id, 'delivery.status-changed', 5);
      const deliveredCall = statusCalls.find((call) => call.data.status === 'DELIVERED')!;
      // Proof on the DELIVERED body: the method, time and attempt; never the PIN.
      expect(deliveredCall.data.proof).toEqual({
        method: 'pin',
        deliveredAt: expect.any(String) as unknown,
        attempt: 1,
        temperatureCelsius: null,
      });
      const read = await send('get', `/delivery/deliveries/${delivered.id}`, merchant.headers);
      expect((read.body as { proof: { method: string } }).proof.method).toBe('pin');

      const feeCalls = await settleCalls(delivered.id, 'delivery.fee-line-recorded', 1);
      expect(feeCalls).toHaveLength(1);
      const fee = feeCalls[0]!.data as {
        externalReference: string;
        feeLine: Omit<FeeLineBody, 'deliveryId' | 'externalReference'>;
        deliveryTotal: Total;
      };
      expect(fee.externalReference).toBe(delivered.externalReference);
      expect(fee.feeLine).toMatchObject({
        kind: 'delivery-fee',
        amount: delivered.quote.total.amount,
        currency: settings.currency,
        capped: false,
      });
      expect(fee.deliveryTotal).toEqual({
        amount: delivered.quote.total.amount,
        tax: fee.feeLine.tax,
        currency: settings.currency,
        lines: 1,
      });

      // A credit afterwards: a negative line, and the total drops by it.
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const credit = await send(
        'post',
        `/delivery/admin/deliveries/${delivered.id}/credit-requests`,
        admin.headers,
        { share: 'half' },
      );
      expect(credit.status).toBe(201);
      const afterCredit = await settleCalls(delivered.id, 'delivery.fee-line-recorded', 2);
      // The fixed clock gives both calls one time: find the credit's by its kind.
      const creditData = afterCredit.find(
        (call) => (call.data as { feeLine: { kind: string } }).feeLine.kind === 'credit',
      )!.data as {
        feeLine: { kind: string; amount: string };
        deliveryTotal: Total;
      };
      expect(creditData.feeLine.kind).toBe('credit');
      expect(BigInt(creditData.feeLine.amount)).toBeLessThan(0n);
      // The credit's total is the delivery's lines up to and including it, in recorded order
      // (recordedAt, then id). Other spec files share the database and run their own event
      // dispatchers on their own fixed clocks, so either line may be recorded by one of them at
      // another time: work out the expected total from the recorded lines, not from this clock.
      const recorded = (
        (await send('get', `/billing/fee-lines?deliveryId=${delivered.id}`, merchant.headers))
          .body as { lines: FeeLineBody[] }
      ).lines;
      const creditLine = recorded.find((line) => line.kind === 'credit')!;
      const upToCredit = recorded.filter(
        (line) =>
          Temporal.Instant.compare(
            Temporal.Instant.from(line.recordedAt),
            Temporal.Instant.from(creditLine.recordedAt),
          ) < 0 ||
          (line.recordedAt === creditLine.recordedAt && line.id <= creditLine.id),
      );
      expect(creditData.deliveryTotal).toMatchObject({
        amount: upToCredit.reduce((sum, line) => sum + BigInt(line.amount), 0n).toString(),
        lines: upToCredit.length,
      });

      // A cancellation after assignment: its fee is told too.
      const cancelled = await book();
      await assign(cancelled.id);
      const cancel = await send(
        'post',
        `/delivery/deliveries/${cancelled.id}/cancel`,
        merchant.headers,
        {
          reason: 'customer changed their mind',
        },
      );
      expect(cancel.status).toBe(200);
      const cancelCalls = await settleCalls(cancelled.id, 'delivery.fee-line-recorded', 1);
      expect((cancelCalls[0]!.data as { feeLine: { kind: string } }).feeLine.kind).toBe(
        'cancellation-fee',
      );

      // The merchant's listing: by delivery with its total, by reference, and paged.
      const byDelivery = await send(
        'get',
        `/billing/fee-lines?deliveryId=${delivered.id}`,
        merchant.headers,
      );
      expect(byDelivery.status).toBe(200);
      const page = byDelivery.body as {
        lines: FeeLineBody[];
        next: string | null;
        deliveryTotal: Total;
      };
      // Recorded order; the fixed clock gives both lines one time, so compare the set.
      expect(page.lines.map((line) => line.kind).sort()).toEqual(['credit', 'delivery-fee']);
      expect(page.deliveryTotal).toMatchObject({
        amount: (
          BigInt(delivered.quote.total.amount) + BigInt(creditData.feeLine.amount)
        ).toString(),
        currency: settings.currency,
        lines: 2,
      });
      expect(page.next).toBeNull();
      const byReference = await send(
        'get',
        `/billing/fee-lines?externalReference=${encodeURIComponent(delivered.externalReference)}`,
        merchant.headers,
      );
      expect((byReference.body as { lines: FeeLineBody[] }).lines).toHaveLength(2);
      const first = await send('get', '/billing/fee-lines?limit=1', merchant.headers);
      const firstPage = first.body as { lines: FeeLineBody[]; next: string };
      expect(firstPage.lines).toHaveLength(1);
      const second = await send(
        'get',
        `/billing/fee-lines?limit=200&after=${firstPage.next}`,
        merchant.headers,
      );
      const ids = [
        firstPage.lines[0]!.id,
        ...(second.body as { lines: FeeLineBody[] }).lines.map((l) => l.id),
      ];
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.length).toBeGreaterThanOrEqual(3);

      // Another merchant reads none of them; an admin session is not a merchant key.
      const foreign = await send(
        'get',
        `/billing/fee-lines?deliveryId=${delivered.id}`,
        other.headers,
      );
      expect(foreign.status).toBe(200);
      expect(foreign.body).toEqual({ lines: [], next: null, deliveryTotal: null });
      const bad = await send('get', '/billing/fee-lines?limit=0', merchant.headers);
      expect(bad.status).toBe(400);
    });
  });
});
