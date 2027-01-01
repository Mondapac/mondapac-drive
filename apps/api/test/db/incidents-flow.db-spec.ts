import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryRecipients } from '../../src/modules/delivery';
import { PAYEE_DIRECTORY } from '../../src/modules/payouts/application/ports';
import { InMemoryPayeeDirectory } from '../../src/modules/payouts/infrastructure/in-memory-payee-directory';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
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

// Package 92, the incident and claims centre on the real application and database, for both
// Market fixtures: a merchant and a courier report (once per idempotency key, each seeing only
// their own), the admin takes, notes and resolves; a credit at or below the threshold applies at
// once and billing books it; above it a second admin decides (never the proposer); one credit per
// delivery; the courier adjustment goes through payouts once; the database refuses what the
// rules refuse.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-18T03:00:00Z');

interface Row {
  id: string;
  type: string;
  source: string;
  status: string;
  deliveryId: string | null;
  merchantId: string | null;
  courierId: string | null;
  ownerId: string | null;
  resolution: string | null;
  creditStatus: string | null;
  creditAmount: string | null;
  version: number;
  overdue: boolean;
  dueAt: string;
  reportedAt: string;
}

interface Detail extends Row {
  creditable: string | null;
  creditApprovalThreshold: string;
  adjustmentMax: string;
  marketCurrency: string;
  credit: { amount: string; status: string; proposedBy: string; decidedBy: string | null } | null;
  adjustment: { amount: string; entryId: string } | null;
  evidence: { kind: string; reference: string | null }[];
  activity: { kind: string; actor: string }[];
}

describe('incidents and claims (database integration)', () => {
  const clock = new FixedClock(T0);
  const payees = new InMemoryPayeeDirectory();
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
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) })
          .overrideProvider(PAYEE_DIRECTORY)
          .useValue(payees),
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
    let admin: AdminActor;
    let admin2: AdminActor;
    let operator: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let otherMerchant: MerchantActor;
    let courier: CourierActor;
    let otherCourier: CourierActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      admin = await actors.admin(origin);
      admin2 = await actors.admin(origin);
      operator = await actors.admin(origin, 'operator');
      dispatcher = await actors.admin(origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      otherMerchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      otherCourier = await actors.courier();
      payees.add(testMarketId(code), {
        courierId: courier.accountId,
        engagement: 'contractor',
        taxRegistered: true,
        businessIdVerified: true,
      });
    });

    const send = (method: 'get' | 'post', route: string, headers: object, body?: object) => {
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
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

    async function book(seller: string) {
      const created = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, seller),
        dropoff: stop(-27.49, 'Recipient'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      return created.body as { id: string; quote: { total: { amount: string } } };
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

    async function deliver(id: string) {
      const assigned = await send(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
        { type: 'courier_assigned', courierId: courier.accountId, vehicle: 'car' },
      );
      expect(assigned.status).toBe(200);
      await step(id, { type: 'arrived_at_pickup' });
      await step(id, { type: 'picked_up' });
      await step(id, { type: 'arrived_at_dropoff' });
      await step(id, { type: 'delivered', proof: { kind: 'pin', pin: await pinOf(id) } });
    }

    async function settle() {
      const relay = app.get<OutboxRelay>(OUTBOX_RELAY);
      const dispatcherRun = app.get<EventDispatcher>(EVENT_DISPATCHER);
      for (let round = 0; round < 5; round += 1) {
        while ((await relay.runOnce()).published > 0);
        while ((await dispatcherRun.runOnce()).claimed > 0);
      }
    }

    /** Settles until billing holds `kind` lines for the delivery (other suites share the bus). */
    async function settleUntil(deliveryId: string, kind: string) {
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await sql.query(
          `UPDATE "platform"."event_delivery" SET "next_attempt_at" = $1::timestamptz
            WHERE "status" = 'pending' AND "subscriber" LIKE 'billing.%'
              AND "next_attempt_at" > $1::timestamptz`,
          [clock.now().toString()],
        );
        await settle();
        const found = await sql.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM billing.fee_lines WHERE delivery_id = $1 AND kind = $2',
          [deliveryId, kind],
        );
        if (found.rows[0]!.n > 0) return found.rows[0]!.n;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return 0;
    }

    const admins = '/incidents/admin/incidents';
    const detailOf = async (actor: AdminActor, id: string) => {
      const read = await send('get', `${admins}/${id}`, actor.headers);
      expect(read.status).toBe(200);
      return read.body as Detail;
    };
    const act = (actor: AdminActor, id: string, action: string, body: object) =>
      send('post', `${admins}/${id}/${action}`, actor.headers, body);

    const setThreshold = async (value: number | null) => {
      const values = value === null ? null : { 'incidents.credit.approvalThreshold': value };
      const proposed = await send('post', '/settings/admin/operations/changes', admin.headers, {
        section: 'incidents',
        values,
        note: 'Incident test',
      });
      expect(proposed.status).toBe(201);
      const change = proposed.body as { id: string; status: string };
      expect(change.status).toBe('pending');
      const approved = await send(
        'post',
        `/settings/admin/operations/changes/${change.id}/approve`,
        admin2.headers,
        {},
      );
      expect(approved.status).toBe(200);
    };

    it('takes a merchant claim through investigation to a credit that billing books', async () => {
      const seller = `Shop ${randomUUID().slice(0, 6)}`;
      const delivery = await book(seller);
      await deliver(delivery.id);
      await settleUntil(delivery.id, 'delivery-fee');

      // The merchant reports once per key; a retry answers the same incident.
      const body = {
        type: 'damaged',
        summary: 'Box crushed on one side',
        deliveryId: delivery.id,
        idempotencyKey: `claim-${randomUUID()}`,
      };
      const first = await send('post', '/incidents/merchant/incidents', merchant.headers, body);
      expect(first.status).toBe(201);
      const again = await send('post', '/incidents/merchant/incidents', merchant.headers, body);
      expect([again.status, (again.body as Row).id]).toEqual([200, (first.body as Row).id]);
      const id = (first.body as Row).id;

      // Another merchant can neither report on this delivery nor read the claim.
      const foreign = await send('post', '/incidents/merchant/incidents', otherMerchant.headers, {
        ...body,
        idempotencyKey: `claim-${randomUUID()}`,
      });
      expect(foreign.status).toBe(404);
      expect(
        (await send('get', `/incidents/merchant/incidents/${id}`, otherMerchant.headers)).status,
      ).toBe(404);
      const mine = await send('get', '/incidents/merchant/incidents', merchant.headers);
      expect((mine.body as { incidents: Row[] }).incidents.map((row) => row.id)).toContain(id);

      // A dispatcher sees and works it; a merchant never reaches the admin API.
      expect((await send('get', `${admins}/${id}`, merchant.headers)).status).toBe(401);
      let detail = await detailOf(dispatcher, id);
      expect(detail).toMatchObject({
        type: 'damaged',
        source: 'merchant',
        status: 'open',
        deliveryId: delivery.id,
        merchantId: merchant.merchantId,
        courierId: courier.accountId,
        marketCurrency: expect.stringMatching(/^[A-Z]{3}$/) as unknown,
      });
      // Proof photos of the delivery are attached by reference when it is reported.
      expect(detail.evidence.map((item) => item.kind)).toContain('proof-photo');
      const fee = BigInt(delivery.quote.total.amount);
      // Nothing is creditable before someone investigates.
      expect(detail.creditable).toBeNull();

      const taken = await act(dispatcher, id, 'assign', { expectedVersion: detail.version });
      expect(taken.status).toBe(200);
      expect((taken.body as Detail).status).toBe('investigating');
      expect((taken.body as Detail).ownerId).toBe(dispatcher.accountId);
      expect(BigInt((taken.body as Detail).creditable!)).toBeLessThanOrEqual(fee);
      // A stale version is a conflict.
      const stale = await act(dispatcher, id, 'notes', {
        expectedVersion: detail.version,
        note: 'late',
      });
      expect(stale.status).toBe(409);
      detail = (
        await act(dispatcher, id, 'notes', {
          expectedVersion: (taken.body as Detail).version,
          note: 'Asked the seller for photos',
        })
      ).body as Detail;
      detail = (
        await act(dispatcher, id, 'evidence', {
          expectedVersion: detail.version,
          kind: 'photo',
          reference: 'https://example.com/photo/1.jpg',
        })
      ).body as Detail;
      expect(detail.evidence.map((item) => item.kind)).toContain('photo');

      // The dispatcher cannot credit; the operator can, within what billing can credit.
      expect(
        (
          await act(dispatcher, id, 'credit', {
            expectedVersion: detail.version,
            amount: '100',
            note: 'Refund',
          })
        ).status,
      ).toBe(403);
      const tooMuch = await act(operator, id, 'credit', {
        expectedVersion: detail.version,
        amount: (fee + 1n).toString(),
        note: 'Refund',
      });
      expect(tooMuch.status).toBe(422);
      expect((tooMuch.body as { code: string }).code).toBe('incident.credit-out-of-range');

      // At or below the threshold the credit applies at once.
      const small =
        BigInt(detail.creditable!) < BigInt(detail.creditApprovalThreshold)
          ? BigInt(detail.creditable!)
          : BigInt(detail.creditApprovalThreshold);
      const credited = await act(operator, id, 'credit', {
        expectedVersion: detail.version,
        amount: small.toString(),
        note: 'Refund of the delivery fee',
      });
      expect(credited.status).toBe(200);
      expect(credited.body as Detail).toMatchObject({
        status: 'resolved',
        resolution: 'credit',
        creditStatus: 'approved',
        creditAmount: small.toString(),
      });
      expect(await settleUntil(delivery.id, 'credit')).toBe(1);
      const line = await sql.query<{ amount: string }>(
        "SELECT amount::text FROM billing.fee_lines WHERE delivery_id = $1 AND kind = 'credit'",
        [delivery.id],
      );
      expect(BigInt(line.rows[0]!.amount)).toBe(-small);

      // A credited incident is not reopened; it closes.
      const reopen = await act(operator, id, 'reopen', {
        expectedVersion: (credited.body as Detail).version,
        note: 'again',
      });
      expect((reopen.body as { code: string }).code).toBe('incident.credited');
      const closed = await act(operator, id, 'close', {
        expectedVersion: (credited.body as Detail).version,
      });
      expect((closed.body as Detail).status).toBe('closed');

      // A second claim on the same delivery cannot credit it again.
      const second = await send('post', admins, operator.headers, {
        type: 'missing-item',
        summary: 'One item missing',
        deliveryId: delivery.id,
      });
      expect(second.status).toBe(201);
      const secondId = (second.body as Row).id;
      const secondTaken = (
        await act(operator, secondId, 'assign', { expectedVersion: (second.body as Row).version })
      ).body as Detail;
      expect(secondTaken.creditable).toBeNull();
      const twice = await act(operator, secondId, 'credit', {
        expectedVersion: secondTaken.version,
        amount: '1',
        note: 'again',
      });
      expect([409, 422]).toContain(twice.status);
      const noCredit = await act(operator, secondId, 'resolve', {
        expectedVersion: secondTaken.version,
        note: 'Seller found the item',
      });
      expect(noCredit.body as Detail).toMatchObject({
        status: 'resolved',
        resolution: 'no-credit',
      });
    });

    it('holds a credit above the threshold for a second admin', async () => {
      await setThreshold(1);
      try {
        const delivery = await book(`Shop ${randomUUID().slice(0, 6)}`);
        await deliver(delivery.id);
        await settleUntil(delivery.id, 'delivery-fee');
        const reported = await send('post', admins, admin.headers, {
          type: 'late',
          summary: 'Arrived two hours late',
          deliveryId: delivery.id,
        });
        expect(reported.status).toBe(201);
        const id = (reported.body as Row).id;
        const taken = (
          await act(admin, id, 'assign', { expectedVersion: (reported.body as Row).version })
        ).body as Detail;
        expect(taken.creditApprovalThreshold).toBe('1');
        const amount = BigInt(taken.creditable!);
        expect(amount).toBeGreaterThan(1n);

        const proposed = await act(admin, id, 'credit', {
          expectedVersion: taken.version,
          amount: amount.toString(),
          note: 'Late delivery refund',
        });
        expect(proposed.status).toBe(200);
        const held = proposed.body as Detail;
        expect(held).toMatchObject({ status: 'investigating', creditStatus: 'pending' });
        expect(held.credit?.proposedBy).toBe(admin.accountId);

        // Not the proposer; not an operator (the approval key is protected).
        const own = await act(admin, id, 'credit/decision', {
          expectedVersion: held.version,
          approve: true,
        });
        expect((own.body as { code: string }).code).toBe('incident.same-admin');
        expect(
          (
            await act(operator, id, 'credit/decision', {
              expectedVersion: held.version,
              approve: true,
            })
          ).status,
        ).toBe(403);
        // Billing books nothing while it waits.
        await settle();
        const none = await sql.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM billing.fee_lines WHERE delivery_id = $1 AND kind = 'credit'",
          [delivery.id],
        );
        expect(none.rows[0]!.n).toBe(0);

        const approved = await act(admin2, id, 'credit/decision', {
          expectedVersion: held.version,
          approve: true,
        });
        expect(approved.status).toBe(200);
        expect(approved.body as Detail).toMatchObject({
          status: 'resolved',
          creditStatus: 'approved',
        });
        expect((approved.body as Detail).credit?.decidedBy).toBe(admin2.accountId);
        expect(await settleUntil(delivery.id, 'credit')).toBe(1);
      } finally {
        await setThreshold(null);
      }
    });

    it('lets a courier report and see only their own; an admin adjusts the courier once', async () => {
      const delivery = await book(`Shop ${randomUUID().slice(0, 6)}`);
      await deliver(delivery.id);
      const key = `courier-${randomUUID()}`;
      const reported = await send('post', '/incidents/courier/incidents', courier.headers, {
        type: 'recipient-conduct',
        summary: 'Recipient was abusive at the door',
        deliveryId: delivery.id,
        idempotencyKey: key,
      });
      expect(reported.status).toBe(201);
      const id = (reported.body as Row).id;
      // An accident needs no delivery.
      const accident = await send('post', '/incidents/courier/incidents', courier.headers, {
        type: 'vehicle-accident',
        summary: 'Minor collision in the car park',
        idempotencyKey: `courier-${randomUUID()}`,
      });
      expect(accident.status).toBe(201);
      // Another courier can't report on a delivery they never carried, nor read this one.
      expect(
        (
          await send('post', '/incidents/courier/incidents', otherCourier.headers, {
            type: 'damaged',
            summary: 'x',
            deliveryId: delivery.id,
            idempotencyKey: `courier-${randomUUID()}`,
          })
        ).status,
      ).toBe(404);
      expect(
        (await send('get', `/incidents/courier/incidents/${id}`, otherCourier.headers)).status,
      ).toBe(404);
      const own = await send('get', '/incidents/courier/incidents', courier.headers);
      // A courier reads no money and no outcome of a credit (Hassan L2, L6).
      const mineRow = (own.body as { incidents: Record<string, unknown>[] }).incidents.find(
        (row) => row['id'] === id,
      )!;
      expect(mineRow).not.toHaveProperty('creditAmount');
      expect(mineRow).not.toHaveProperty('currency');
      expect(mineRow['resolution']).toBeNull();
      expect((own.body as { incidents: Row[] }).incidents.map((row) => row.id)).toEqual(
        expect.arrayContaining([id, (accident.body as Row).id]),
      );

      const assigned = await act(admin, id, 'assign', {
        expectedVersion: (await detailOf(admin, id)).version,
      });
      expect([assigned.status, assigned.body]).toEqual([200, expect.anything()]);
      const taken = assigned.body as Detail;
      const limit = BigInt(taken.adjustmentMax);
      // The operator works incidents but holds no payouts key: refused, nothing booked (L6).
      const refused = await act(operator, id, 'courier-adjustment', {
        expectedVersion: taken.version,
        amount: '500',
        note: 'Not mine to pay',
      });
      expect(refused.status).toBe(403);
      const over = await act(admin, id, 'courier-adjustment', {
        expectedVersion: taken.version,
        amount: (limit + 1n).toString(),
        note: 'Too much',
      });
      expect((over.body as { code: string }).code).toBe('incident.adjustment-out-of-range');
      const adjusted = await act(admin, id, 'courier-adjustment', {
        expectedVersion: taken.version,
        amount: '500',
        note: 'Paid for the wasted trip',
      });
      expect(adjusted.status).toBe(200);
      expect((adjusted.body as Detail).adjustment?.amount).toBe('500');
      const twice = await act(admin, id, 'courier-adjustment', {
        expectedVersion: (adjusted.body as Detail).version,
        amount: '500',
        note: 'Again',
      });
      expect((twice.body as { code: string }).code).toBe('incident.already-adjusted');
      const report = await send('get', '/incidents/admin/report?days=30', operator.headers);
      expect(report.status).toBe(200);
      expect(
        (report.body as { byType: { key: string; incidents: number }[] }).byType.find(
          (row) => row.key === 'recipient-conduct',
        )!.incidents,
      ).toBeGreaterThan(0);
    });

    it('lets the database refuse a second live credit and an inconsistent resolution', async () => {
      const row = await sql.query<{ id: string; delivery_id: string }>(
        `SELECT id, delivery_id FROM incidents.incidents
          WHERE credit_status = 'approved' AND market_id = $1 LIMIT 1`,
        [testMarketId(code)],
      );
      expect(row.rows).toHaveLength(1);
      const copy = await sql
        .query(
          `INSERT INTO incidents.incidents
             SELECT (jsonb_populate_record(i, jsonb_build_object('id', gen_random_uuid(),
               'idempotency_key', gen_random_uuid()::text))).* FROM incidents.incidents i WHERE id = $1`,
          [row.rows[0]!.id],
        )
        .then(
          () => 'inserted',
          (error: { code?: string }) => error.code,
        );
      expect(copy).toBe('23505');
      const broken = await sql
        .query(`UPDATE incidents.incidents SET resolution = 'no-credit' WHERE id = $1`, [
          row.rows[0]!.id,
        ])
        .then(
          () => 'updated',
          (error: { code?: string }) => error.code,
        );
      expect(broken).toBe('23514');
    });
  });
});
