import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryRecipients } from '../../src/modules/delivery';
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

// Package 67, the settlement of delivery fees with the marketplace, on the real application and
// database, for both Market fixtures: the fee lines the delivery events make (delivered, cancelled,
// credited; once each), the monthly statement with its tax lines and reconciliation of reported
// checkout fees, the permission split (the operator prepares, only the administrator issues), and
// the issue rules (period over, version, once).

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-10T03:00:00Z');

interface Line {
  id: string;
  kind: string;
  deliveryId: string;
  amount: string;
  tax: string;
  net: string;
  currency: string;
  checkoutFee: string | null;
  difference: string | null;
  capped: boolean;
  occurredAt: string;
}

interface Detail {
  id: string;
  status: string;
  currency: string;
  taxLabel: string;
  gross: string;
  tax: string;
  net: string;
  lineCount: number;
  checkoutTotal: string;
  periodEnded: boolean;
  version: number;
  gstLines: { kind: string; count: number; net: string; tax: string; gross: string }[];
  reconciliation: {
    checkoutTotal: string;
    reportedCount: number;
    unreportedCount: number;
    difference: string;
    mismatches: Line[];
  };
  credits: { count: number; total: string; capped: number };
}

describe('billing settlement (database integration)', () => {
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
    let operator: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      operator = await actors.admin(panelHeaders(code).origin, 'operator');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
    });

    const send = (
      method: 'get' | 'post' | 'put',
      route: string,
      headers: object,
      body?: object,
    ) => {
      const pending = request(app.getHttpServer())
        [method](route)
        .set({ 'x-market-id': code, ...headers });
      return body === undefined ? pending : pending.send(body);
    };

    const stop = (lat: number, name: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: '+61 400 000 417',
    });

    async function book(seller: string, extra: object = {}, dropLat = -27.49, weight = 2000) {
      const created = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, seller),
        dropoff: stop(dropLat, 'Recipient'),
        parcel: { weightGrams: weight, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
        ...extra,
      });
      expect(created.status).toBe(201);
      return created.body as { id: string; quote: { total: { amount: string; currency: string } } };
    }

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
    const step = async (id: string, body: object) => {
      const done = await send(
        'post',
        `/delivery/courier/deliveries/${id}/events`,
        courier.headers,
        body,
      );
      expect([done.status, done.body]).toEqual([200, expect.anything()]);
    };
    const pinOf = async (id: string) =>
      (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;

    let admin2: AdminActor;
    let operator2: AdminActor;

    async function settle() {
      const relay = app.get<OutboxRelay>(OUTBOX_RELAY);
      const dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
      for (let round = 0; round < 5; round += 1) {
        while ((await relay.runOnce()).published > 0);
        while ((await dispatcher.runOnce()).claimed > 0);
      }
    }

    /**
     * Settles until the merchant has `expected` fee lines. Other suites' dispatchers share the
     * database and may hold a claim on one of the events for a moment; wait for them. A claim by
     * one of them also moves the retry by its own clock (often the real time, weeks after this
     * suite's fixed clock), where this suite's dispatcher would never reach it: such a pending
     * billing retry is brought back to this suite's time.
     */
    async function settleUntil(merchantId: string, expected: number) {
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await sql.query(
          `UPDATE "platform"."event_delivery" SET "next_attempt_at" = $1::timestamptz
            WHERE "status" = 'pending' AND "subscriber" LIKE 'billing.%'
              AND "next_attempt_at" > $1::timestamptz`,
          [clock.now().toString()],
        );
        await settle();
        const found = await sql.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM billing.fee_lines WHERE merchant_id = $1',
          [merchantId],
        );
        if (found.rows[0]!.n >= expected) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }

    async function deliver(id: string) {
      await assign(id);
      await step(id, { type: 'arrived_at_pickup' });
      await step(id, { type: 'picked_up' });
      await step(id, { type: 'arrived_at_dropoff' });
      await step(id, { type: 'delivered', proof: { kind: 'pin', pin: await pinOf(id) } });
    }

    const statements = '/billing/admin/statements';
    const prepare = (actor: AdminActor, merchantId: string, periodStart = '2026-11-01') =>
      send('post', statements, actor.headers, { merchantId, period: 'month', periodStart });
    const linesOf = async (actor: AdminActor, id: string) =>
      (await send('get', `${statements}/${id}/lines?all=true`, actor.headers)).body as {
        lines: Line[];
        total: number;
        page: number;
        pageSize: number;
      };

    it('settles a month: lines once each, the statement, its reconciliation and its issue', async () => {
      clock.set(T0);
      const seller = `Shop ${randomUUID().slice(0, 6)}`;
      const merchantId = merchant.merchantId;

      const d1 = await book(seller);
      const d2 = await book(seller);
      const d3 = await book(seller);
      const d4 = await book(seller);
      const fee1 = BigInt(d1.quote.total.amount);
      const fee2 = BigInt(d2.quote.total.amount);
      // Re-book the first two with a reported checkout fee: one equal to the fee, one above it.
      const r1 = await book(seller, { checkoutFee: fee1.toString() });
      const r2 = await book(seller, { checkoutFee: (fee2 + 100n).toString() });
      for (const id of [d1.id, d2.id, d3.id]) await deliver(id);
      await deliver(r1.id);
      await deliver(r2.id);
      await assign(d4.id);
      const cancel = await send(
        'post',
        `/delivery/admin/deliveries/${d4.id}/cancel`,
        admin.headers,
        { reason: 'customer changed their mind' },
      );
      expect(cancel.status).toBe(200);
      const credit = await send(
        'post',
        `/delivery/admin/deliveries/${d1.id}/credit-requests`,
        admin.headers,
        { share: 'half' },
      );
      expect(credit.status).toBe(201);
      await settle();
      // A credit that met its delivery's fee line unprocessed is retried after its back-off.
      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      await settleUntil(merchantId, 7);

      // Operator may prepare and read, never issue; a merchant and a courier see nothing.
      const draft = await prepare(operator, merchantId);
      expect(draft.status).toBe(200);
      const detail = draft.body as Detail;
      expect(detail).toMatchObject({
        status: 'draft',
        currency: settings.currency,
        taxLabel: settings.taxLabel,
        periodEnded: false,
        lineCount: 7,
      });
      expect(detail.gstLines.map((l) => [l.kind, l.count])).toEqual([
        ['delivery-fee', 5],
        ['cancellation-fee', 1],
        ['credit', 1],
        ['waiting-fee', 0],
      ]);
      expect(detail.reconciliation).toMatchObject({
        reportedCount: 2,
        unreportedCount: 3,
        difference: '100',
      });
      expect(detail.reconciliation.mismatches).toHaveLength(1);
      expect(detail.reconciliation.mismatches[0]).toMatchObject({
        deliveryId: r2.id,
        difference: '100',
      });
      expect(detail.credits.count).toBe(1);
      expect(BigInt(detail.credits.total)).toBeLessThan(0n);
      expect(BigInt(detail.net) + BigInt(detail.tax)).toBe(BigInt(detail.gross));

      const read = await linesOf(operator, detail.id);
      expect(read.total).toBe(7);
      expect(read.lines.map((l) => l.kind).sort()).toEqual([
        'cancellation-fee',
        'credit',
        'delivery-fee',
        'delivery-fee',
        'delivery-fee',
        'delivery-fee',
        'delivery-fee',
      ]);
      const cancelLine = read.lines.find((l) => l.kind === 'cancellation-fee')!;
      expect(cancelLine.deliveryId).toBe(d4.id);
      expect(BigInt(cancelLine.amount)).toBeGreaterThan(0n);
      expect(read.lines.every((l) => l.currency === settings.currency)).toBe(true);

      // A line is made once per delivery and kind, even straight against the table.
      const dup = await sql
        .query(
          `INSERT INTO billing.fee_lines (id, market_id, tenant_id, merchant_id, delivery_id, kind, source_id,
             amount, tax, currency, external_reference, seller_name, occurred_at, created_at)
           SELECT gen_random_uuid(), market_id, tenant_id, merchant_id, delivery_id, kind, gen_random_uuid()::text,
             amount, tax, currency, external_reference, seller_name, occurred_at, created_at
           FROM billing.fee_lines WHERE id = $1`,
          [read.lines.find((l) => l.deliveryId === d1.id && l.kind === 'delivery-fee')!.id],
        )
        .then(
          () => 'inserted',
          (error: { code?: string }) => error.code,
        );
      expect(dup).toBe('23505');
      // One credit per delivery, in the database too (another source id does not get round it).
      const creditDup = await sql
        .query(
          `INSERT INTO billing.fee_lines (id, market_id, tenant_id, merchant_id, delivery_id, kind, source_id,
             amount, tax, currency, external_reference, seller_name, occurred_at, created_at)
           SELECT gen_random_uuid(), market_id, tenant_id, merchant_id, delivery_id, kind, gen_random_uuid()::text,
             amount, tax, currency, external_reference, seller_name, occurred_at, created_at
           FROM billing.fee_lines WHERE id = $1`,
          [read.lines.find((l) => l.kind === 'credit')!.id],
        )
        .then(
          () => 'inserted',
          (error: { code?: string }) => error.code,
        );
      expect(creditDup).toBe('23505');
      // Replaying every event changes nothing.
      await settle();
      expect((await linesOf(operator, detail.id)).total).toBe(7);

      // Access.
      for (const headers of [merchant.headers, courier.headers, {}]) {
        expect([401, 403]).toContain((await send('get', statements, headers)).status);
        expect([401, 403]).toContain(
          (await send('post', statements, headers, { merchantId, period: 'month' })).status,
        );
      }
      expect((await send('get', `${statements}/not-an-id`, operator.headers)).body).toMatchObject({
        code: 'statement.not-found',
      });
      const bad = await prepare(operator, merchantId, '2026-11-02');
      expect([bad.status, (bad.body as { code: string }).code]).toEqual([
        422,
        'statement.bad-period',
      ]);
      const listed = await send('get', `${statements}?merchantId=${merchantId}`, operator.headers);
      const listedRows = (listed.body as { statements: { id: string; lineCount: number }[] })
        .statements;
      expect(listedRows.map((s) => s.id)).toEqual([detail.id]);
      // A draft in the list carries the live totals (grouped reads, no line loaded).
      expect(listedRows[0]!.lineCount).toBe(7);

      // The period is still open.
      const early = await send('post', `${statements}/${detail.id}/issue`, admin.headers, {
        expectedVersion: detail.version,
      });
      expect([early.status, (early.body as { code: string }).code]).toEqual([
        422,
        'statement.period-open',
      ]);
      const denied = await send('post', `${statements}/${detail.id}/issue`, operator.headers, {
        expectedVersion: detail.version,
      });
      expect(denied.status).toBe(403);

      // A late delivery in November whose events are not processed yet.
      clock.set(Temporal.Instant.from('2026-11-29T12:00:00Z'));
      // Sessions are short: new actors for the rest of the story (the merchant key stays).
      const fresh1 = new TestActors(app, code);
      admin = await fresh1.admin(panelHeaders(code).origin);
      courier = await fresh1.courier();
      const late = await book(seller);
      await deliver(late.id);
      clock.set(Temporal.Instant.from('2026-12-03T12:00:00Z'));
      const actors = new TestActors(app, code);
      admin2 = await actors.admin(panelHeaders(code).origin);
      operator2 = await actors.admin(panelHeaders(code).origin, 'operator');

      const stale = await send('post', `${statements}/${detail.id}/issue`, admin2.headers, {
        expectedVersion: detail.version + 7,
      });
      expect([stale.status, (stale.body as { code: string }).code]).toEqual([
        409,
        'statement.version-conflict',
      ]);
      const fresh = (await send('get', `${statements}/${detail.id}`, admin2.headers))
        .body as Detail;
      expect(fresh.periodEnded).toBe(true);
      const issued = await send('post', `${statements}/${detail.id}/issue`, admin2.headers, {
        expectedVersion: fresh.version,
      });
      expect(issued.status).toBe(200);
      expect(issued.body).toMatchObject({ status: 'issued', lineCount: 7, gross: fresh.gross });
      expect(
        (
          await sql.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM platform.audit_log WHERE action = 'billing.statement.issued' AND target_id = $1`,
            [detail.id],
          )
        ).rows[0]!.n,
      ).toBe(1);

      for (const again of [
        () =>
          send('post', `${statements}/${detail.id}/issue`, admin2.headers, {
            expectedVersion: fresh.version,
          }),
        () => prepare(operator2, merchantId),
      ]) {
        const refused = await again();
        expect([refused.status, (refused.body as { code: string }).code]).toEqual([
          409,
          'statement.already-issued',
        ]);
      }

      // The late line lands after issue, dated November, and joins the next open statement. Another
      // suite's dispatcher may hold its event for a moment, so wait for the eighth line.
      await settleUntil(merchantId, 8);
      expect((await linesOf(admin2, detail.id)).total).toBe(7);
      const december = await prepare(operator2, merchantId, '2026-12-01');
      expect(december.status).toBe(200);
      const next = december.body as Detail;
      expect(next.lineCount).toBe(1);
      const lateLine = (await linesOf(operator2, next.id)).lines[0]!;
      expect(lateLine).toMatchObject({ deliveryId: late.id, kind: 'delivery-fee' });
      expect(lateLine.occurredAt.startsWith('2026-11-29')).toBe(true);
    });

    it('issues periods in order, never mixes currencies, and fixes issued rows in the database', async () => {
      clock.set(Temporal.Instant.from('2026-11-20T03:00:00Z'));
      const early = new TestActors(app, code);
      admin = await early.admin(panelHeaders(code).origin);
      courier = await early.courier();
      merchant = await early.merchant(admin, `Merchant ${randomUUID()}`);
      const seller = `Order ${randomUUID().slice(0, 6)}`;
      const delivered = await book(seller);
      await deliver(delivered.id);
      await settleUntil(merchant.merchantId, 1);

      clock.set(Temporal.Instant.from('2026-12-03T12:00:00Z'));
      const later = new TestActors(app, code);
      const issuer = await later.admin(panelHeaders(code).origin);
      const merchantId = merchant.merchantId;
      const october = (await prepare(issuer, merchantId, '2026-10-01')).body as Detail;
      const november = (await prepare(issuer, merchantId, '2026-11-01')).body as Detail;
      expect(november.lineCount).toBe(1);

      // October is over and still a draft: November waits for it.
      const blocked = await send('post', `${statements}/${november.id}/issue`, issuer.headers, {
        expectedVersion: november.version,
      });
      expect([blocked.status, (blocked.body as { code: string }).code]).toEqual([
        422,
        'statement.earlier-draft-open',
      ]);
      const first = await send('post', `${statements}/${october.id}/issue`, issuer.headers, {
        expectedVersion: october.version,
      });
      expect(first.status).toBe(200);

      const second = await send('post', `${statements}/${november.id}/issue`, issuer.headers, {
        expectedVersion: november.version,
      });
      expect(second.status).toBe(200);
      expect((second.body as Detail).lineCount).toBe(1);

      // A line in another currency stays out of a draft's totals and stops its issue.
      const other = `01990000-0000-7000-8000-${randomUUID().slice(-12)}`;
      await sql.query(
        `INSERT INTO billing.fee_lines (id, market_id, tenant_id, merchant_id, delivery_id, kind, source_id,
           amount, tax, currency, external_reference, seller_name, occurred_at, created_at)
         SELECT gen_random_uuid(), market_id, tenant_id, $2, gen_random_uuid(), 'delivery-fee', gen_random_uuid()::text,
           500, 45, 'XXX', 'foreign', 'Foreign', occurred_at, created_at
         FROM billing.fee_lines WHERE merchant_id = $1 LIMIT 1`,
        [merchantId, other],
      );
      await sql.query(
        `INSERT INTO billing.fee_lines (id, market_id, tenant_id, merchant_id, delivery_id, kind, source_id,
           amount, tax, currency, external_reference, seller_name, occurred_at, created_at)
         SELECT gen_random_uuid(), market_id, tenant_id, $2, gen_random_uuid(), 'delivery-fee', gen_random_uuid()::text,
           700, 63, currency, 'own', 'Own', occurred_at, created_at
         FROM billing.fee_lines WHERE merchant_id = $1 LIMIT 1`,
        [merchantId, other],
      );
      const mixedDraft = (await prepare(issuer, other, '2026-11-01')).body as Detail;
      expect(mixedDraft).toMatchObject({ lineCount: 1, gross: '700' });
      const mixed = await send('post', `${statements}/${mixedDraft.id}/issue`, issuer.headers, {
        expectedVersion: mixedDraft.version,
      });
      expect([mixed.status, (mixed.body as { code: string }).code]).toEqual([
        422,
        'statement.mixed-currency',
      ]);

      // Issued rows never change, whoever writes: lines keep their statement, statements their state.
      const lineMove = await sql
        .query(`UPDATE billing.fee_lines SET statement_id = NULL WHERE statement_id = $1`, [
          november.id,
        ])
        .then(
          () => 'updated',
          (error: { code?: string }) => error.code,
        );
      expect(lineMove).toBe('23000');
      const reopen = await sql
        .query(`UPDATE billing.statements SET version = version + 1 WHERE id = $1`, [november.id])
        .then(
          () => 'updated',
          (error: { code?: string }) => error.code,
        );
      expect(reopen).toBe('23000');
    });
  });
});
