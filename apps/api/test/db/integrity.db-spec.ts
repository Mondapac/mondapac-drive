import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import {
  TestActors,
  type AdminActor,
  type CourierActor,
  type MerchantActor,
} from './actor-support';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Handoff 99 on the real application and database, for both Market fixtures: the Settings >
// Integrity section switches signals on, the courier app's device reports raise them (the
// install id stored only as a keyed hash), live signals gather in one case per courier, a
// person decides it (audited), and "require photo proof" makes delivery refuse the courier's
// PIN. The delivered-delivery check runs through delivery's and tracking's system reads.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };

describe('integrity (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder.overrideProvider(RATE_LIMIT_COUNTERS).useValue({
          consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }),
        }),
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
    const market = marketOf(code);
    let admin: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let cheat: CourierActor;
    let borrower: CourierActor;
    const installId = randomUUID();

    const http = () => request(app.getHttpServer());
    const post = (route: string, headers: object, body: object = {}) =>
      http()
        .post(route)
        .set({ 'x-market-id': code, ...headers })
        .send(body);
    const get = (route: string, headers: object = admin.headers) =>
      http()
        .get(route)
        .set({ 'x-market-id': code, ...headers });
    const settle = (values: Record<string, unknown> | null) =>
      post('/settings/admin/operations/changes', admin.headers, { section: 'integrity', values });

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      admin = await actors.admin(origin);
      dispatcher = await actors.admin(origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      cheat = await actors.courier();
      borrower = await actors.courier();
      const on = await settle({
        'integrity.signals.mock-location.mode': 'on',
        'integrity.signals.shared-device.mode': 'on',
      });
      expect(on.status).toBe(201);
    });

    afterAll(async () => {
      expect((await settle(null)).status).toBe(201);
    });

    it('refuses an unknown mode and a value outside its bounds', async () => {
      for (const values of [
        { 'integrity.signals.no-stop.mode': 'loud' },
        { 'integrity.retentionDays': 1 },
      ]) {
        const refused = await settle(values);
        expect(refused.status).toBe(422);
      }
    });

    it('raises live signals from device reports, keeping only a keyed hash of the install', async () => {
      const first = await post('/integrity/courier/device', cheat.headers, {
        installId,
        mockReadings: 50,
        tampered: false,
      });
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ photoProofRequired: false });
      const second = await post('/integrity/courier/device', borrower.headers, {
        installId,
        mockReadings: 0,
        tampered: false,
      });
      expect(second.status).toBe(200);

      const kinds = await sql.query<{ courier_account_id: string; kind: string; mode: string }>(
        `SELECT courier_account_id, kind, mode FROM integrity.signals
          WHERE market_id = $1 AND courier_account_id = ANY($2) ORDER BY kind`,
        [code, [cheat.accountId, borrower.accountId]],
      );
      expect(kinds.rows).toEqual([
        { courier_account_id: cheat.accountId, kind: 'mock-location', mode: 'on' },
        { courier_account_id: borrower.accountId, kind: 'shared-device', mode: 'on' },
      ]);
      const stored = await sql.query<{ key: string }>(
        `SELECT key FROM integrity.observations WHERE market_id = $1 AND courier_account_id = $2`,
        [code, cheat.accountId],
      );
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0]!.key).not.toContain(installId);
      expect(stored.rows[0]!.key).toMatch(/^d:[0-9a-f]{64}$/);
    });

    it('lets a person decide a case once; photo proof then replaces the PIN', async () => {
      // A courier never reaches the review queue.
      expect((await get('/integrity/admin/cases', cheat.headers)).status).toBeGreaterThanOrEqual(
        401,
      );
      // A role without integrity's keys (the dispatcher's seeded role) is refused.
      expect((await get('/integrity/admin/cases', dispatcher.headers)).status).toBe(403);

      const list = await get('/integrity/admin/cases?status=open');
      expect(list.status).toBe(200);
      const mine = (list.body as { cases: { caseId: string; courierId: string }[] }).cases.find(
        (row) => row.courierId === cheat.accountId,
      );
      expect(mine).toBeDefined();
      const caseId = mine!.caseId;

      const detail = await get(`/integrity/admin/cases/${caseId}`);
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({
        status: 'open',
        signals: [{ kind: 'mock-location', evidence: { readings: 50 } }],
      });

      expect(
        (
          await post(`/integrity/admin/cases/${caseId}/decision`, admin.headers, {
            decision: 'require-photo',
          })
        ).status,
      ).toBe(400);
      const decided = await post(`/integrity/admin/cases/${caseId}/decision`, admin.headers, {
        decision: 'require-photo',
        reason: 'Mock locations during a shift',
      });
      expect(decided.status).toBe(200);
      expect(decided.body).toMatchObject({ status: 'decided', decision: 'require-photo' });
      const again = await post(`/integrity/admin/cases/${caseId}/decision`, admin.headers, {
        decision: 'dismiss',
        reason: 'Second thoughts',
      });
      expect(again.status).toBe(409);
      const audits = await sql.query<{ action: string }>(
        `SELECT action FROM platform.audit_log WHERE market_id = $1 AND target_id = $2 ORDER BY occurred_at`,
        [code, caseId],
      );
      expect(audits.rows.map((row) => row.action)).toEqual([
        'integrity.case.viewed',
        'integrity.case.decided',
      ]);

      expect((await get('/integrity/courier/me', cheat.headers)).body).toEqual({
        photoProofRequired: true,
      });
      expect((await get('/integrity/courier/me', borrower.headers)).body).toEqual({
        photoProofRequired: false,
      });

      // Delivery refuses the PIN of the courier under "photo proof".
      const stop = (lat: number) => ({
        address: '12 Example St',
        postcode: POSTCODE[code]!,
        point: { lat, lng: 153.02 },
        contactName: 'Someone',
        contactPhone: '+61 400 000 999',
      });
      const booked = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `INT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47),
        dropoff: stop(-27.49),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(booked.status).toBe(201);
      const deliveryId = (booked.body as { id: string }).id;
      const assigned = await post(
        `/delivery/admin/deliveries/${deliveryId}/dispatch`,
        admin.headers,
        {
          type: 'courier_assigned',
          courierId: cheat.accountId,
          vehicle: 'car',
        },
      );
      expect(assigned.status).toBe(200);
      const pin = await post(`/delivery/courier/deliveries/${deliveryId}/events`, cheat.headers, {
        type: 'delivered',
        proof: { kind: 'pin', pin: '0000' },
      });
      expect(pin.status).toBe(423);
      expect((pin.body as { code: string }).code).toBe('delivery.photo-proof-required');

      // The delivered-delivery check reads delivery and tracking as the system (no trail kept:
      // nothing is known, nothing is raised).
      const name = 'integrity.check-delivered';
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const system = testCallContext(market, 'system', `integrity-${randomUUID()}`);
      const eventId = randomUUID();
      await subscriber.handle(
        {
          eventId: eventId as Id,
          type: 'delivery.status-changed.v1',
          occurredAt: Temporal.Now.instant(),
          market,
          aggregateType: 'delivery',
          aggregateId: deliveryId as Id,
          aggregateVersion: 9,
          correlationId: system.correlationId,
          causationId: null,
          payload: {
            deliveryId,
            status: 'delivered',
            previousStatus: 'at-dropoff',
            courierId: cheat.accountId,
            reason: null,
          },
        },
        issueDelivery(
          { eventId: eventId as Id<'event'>, subscriber: name, attempt: 1 },
          market,
          () => Temporal.Now.instant(),
        ),
        system as Parameters<typeof subscriber.handle>[2],
      );
      const raised = await sql.query(
        `SELECT 1 FROM integrity.signals WHERE market_id = $1 AND delivery_id = $2`,
        [code, deliveryId],
      );
      expect(raised.rows).toHaveLength(0);
    });

    it('shows the tuning view of live and shadow signals', async () => {
      const tuning = await get('/integrity/admin/signals?days=7');
      expect(tuning.status).toBe(200);
      const counts = (tuning.body as { counts: { kind: string; mode: string; count: number }[] })
        .counts;
      expect(
        counts.find((row) => row.kind === 'mock-location' && row.mode === 'on')?.count,
      ).toBeGreaterThan(0);
    });
  });
});
