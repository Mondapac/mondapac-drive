import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { PurgePlaceData } from '../../src/modules/places/application/use-cases/purge.use-case';
import { SweepArrivals } from '../../src/modules/places/application/use-cases/arrival-sweep.use-case';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { SETTING_SECTIONS } from '../../src/modules/settings/domain/change';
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

// Package 94 on the real application and database, for both Market fixtures: a courier keeps
// what they learned about an address (the gate code encrypted at rest), another courier cannot
// read it, the panel never sees the code; the geofence sweep records the arrival, which the
// courier undoes; handovers and manual arrivals come in through the subscribers.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const DROPOFF = { lat: -27.49, lng: 153.02 };
const PICKUP = { lat: -27.47, lng: 153.02 };

describe('places (database integration)', () => {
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

  it('leaves the database allowing exactly the sections the settings module knows', async () => {
    const read = await sql.query<{ definition: string }>(
      `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
        WHERE conrelid = 'settings.changes'::regclass AND conname = 'changes_section_check'`,
    );
    const allowed = [...read.rows[0]!.definition.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]!);
    expect(allowed.sort()).toEqual([...SETTING_SECTIONS].sort());
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    // One address per run and Market: other suites share the database.
    const street = `${randomUUID().slice(0, 8)} Places St`;
    let admin: AdminActor;
    let approver: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    let other: CourierActor;
    let deliveryId: string;

    const http = () => request(app.getHttpServer());
    const call = (method: 'get' | 'post' | 'delete', route: string, headers: object) =>
      http()
        [method](route)
        .set({ 'x-market-id': code, ...headers });
    const stopRoute = (stop: string, rest = '') =>
      `/places/courier/deliveries/${deliveryId}/stops/${stop}${rest}`;
    const system = () => testCallContext(market, 'system', `places-${randomUUID()}`);

    async function setting(values: Record<string, unknown>): Promise<void> {
      const changed = await call('post', '/settings/admin/operations/changes', admin.headers).send({
        section: 'places',
        values,
      });
      expect(changed.status).toBeLessThan(300);
      // The section needs a second admin.
      const { id } = changed.body as { id: string };
      const approved = await call(
        'post',
        `/settings/admin/operations/changes/${id}/approve`,
        approver.headers,
      ).send({});
      expect(approved.status).toBe(200);
    }

    /** Hands one delivery status event to a places subscriber in-process. */
    async function deliver(name: string, status: string, previousStatus: string): Promise<void> {
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const context = system();
      const eventId = randomUUID() as Id;
      await subscriber.handle(
        {
          eventId,
          type: 'delivery.status-changed.v1',
          occurredAt: Temporal.Now.instant(),
          market,
          aggregateType: 'delivery',
          aggregateId: deliveryId as Id,
          aggregateVersion: 1,
          correlationId: context.correlationId,
          causationId: null,
          payload: {
            deliveryId,
            status,
            previousStatus,
            courierId: courier.accountId,
            reason: null,
          },
        },
        issueDelivery(
          { eventId: eventId as Id<'event'>, subscriber: name, attempt: 1 },
          market,
          () => Temporal.Now.instant(),
        ),
        context as Parameters<typeof subscriber.handle>[2],
      );
    }

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      approver = await actors.admin(panelHeaders(code).origin);
      dispatcher = await actors.admin(panelHeaders(code).origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      other = await actors.courier();

      const stop = (point: typeof PICKUP, address: string) => ({
        address,
        postcode: POSTCODE[code]!,
        point,
        contactName: 'Person',
        contactPhone: '+61 400 000 999',
      });
      const booked = await call('post', '/delivery/deliveries', merchant.headers).send({
        externalReference: `PLC-${randomUUID().slice(0, 8)}`,
        pickup: stop(PICKUP, `Shop, ${street}`),
        dropoff: stop(DROPOFF, street),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(booked.status).toBe(201);
      deliveryId = (booked.body as { id: string }).id;
      const assigned = await call(
        'post',
        `/delivery/admin/deliveries/${deliveryId}/dispatch`,
        admin.headers,
      ).send({ type: 'courier_assigned', courierId: courier.accountId, vehicle: 'car' });
      expect(assigned.status).toBe(200);
    });

    it('keeps a note and a gate code, encrypted at rest, for the assigned courier only', async () => {
      const saved = await call('post', stopRoute('dropoff', '/notes'), courier.headers).send({
        body: 'Dog in yard',
        entrance: 'Side gate',
        accessCode: '4321#',
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({
        place: { entrance: 'Side gate', hasAccessCode: true, notes: [{ mine: true }] },
      });
      expect(JSON.stringify(saved.body)).not.toContain('4321');
      const early = await call(
        'post',
        stopRoute('dropoff', '/access-code/reveal'),
        courier.headers,
      );
      expect(early.status).toBe(409);
      expect(early.body).toMatchObject({ code: 'places.not-current-stop' });
      await call('post', stopRoute('pickup', '/notes'), courier.headers)
        .send({ accessCode: '777*' })
        .expect(200);
      const revealed = await call(
        'post',
        stopRoute('pickup', '/access-code/reveal'),
        courier.headers,
      );
      expect(revealed.status).toBe(200);
      expect(revealed.body).toEqual({ accessCode: '777*' });
      expect(
        (await call('post', stopRoute('pickup', '/access-code/reveal'), other.headers)).status,
      ).toBe(404);
      const reveals = await sql.query(
        `SELECT 1 FROM platform.audit_log
          WHERE market_id = $1 AND action = 'places.access-code.revealed' AND actor_id = $2`,
        [code, courier.accountId],
      );
      expect(reveals.rowCount).toBe(1);
      const stored = await sql.query<{ access_code_sealed: string }>(
        `SELECT access_code_sealed FROM places.places WHERE market_id = $1 AND address = $2`,
        [code, street],
      );
      expect(stored.rows[0]!.access_code_sealed).not.toContain('4321');

      expect((await call('get', stopRoute('dropoff'), other.headers)).status).toBe(404);
      expect((await call('get', stopRoute('dropoff'), {})).status).toBe(401);
      expect((await call('get', stopRoute('dropoff'), admin.headers)).status).toBe(401);
    });

    it("takes a pin correction only from the courier's reported position", async () => {
      const pin = (body: object) =>
        call('post', stopRoute('pickup', '/pin'), courier.headers).send(body);
      expect((await pin({})).body).toMatchObject({ code: 'places.position-unknown' });
      const ping = await call('post', '/tracking/courier/pings', courier.headers).send({
        pings: [{ ...PICKUP, accuracyM: 5, recordedAt: Temporal.Now.instant().toString() }],
      });
      expect(ping.status).toBeLessThan(300);
      expect((await pin(DROPOFF)).body).toMatchObject({ code: 'places.pin-position-mismatch' });
      expect((await pin({})).status).toBe(200);
      const samples = await sql.query<{ lat: number }>(
        `SELECT lat FROM places.pin_samples
          WHERE market_id = $1 AND kind = 'correction' AND author_account_id = $2`,
        [code, courier.accountId],
      );
      expect(samples.rows).toEqual([{ lat: PICKUP.lat }]);
    });

    it('shows the panel the place without the code, and lets it remove code, note and pin', async () => {
      const list = await call(
        'get',
        `/places/admin/places?q=${encodeURIComponent(street.toLowerCase())}`,
        dispatcher.headers,
      );
      expect(list.status).toBe(200);
      const items = (list.body as { items: { id: string; address: string }[] }).items;
      const placeId = items.find((item) => item.address === street)!.id;
      const detail = await call('get', `/places/admin/places/${placeId}`, admin.headers);
      expect(detail.body).toMatchObject({ hasAccessCode: true, noteCount: 1 });
      expect(JSON.stringify(detail.body)).not.toContain('4321');
      const noteId = (detail.body as { notes: { id: string }[] }).notes[0]!.id;

      // The dispatcher views, and does not manage.
      const route = `/places/admin/places/${placeId}`;
      expect((await call('delete', `${route}/access-code`, dispatcher.headers)).status).toBe(403);
      expect((await call('post', `${route}/notes/${noteId}/hide`, admin.headers)).status).toBe(204);
      expect((await call('delete', `${route}/access-code`, admin.headers)).status).toBe(204);
      expect((await call('delete', `${route}/pin`, admin.headers)).status).toBe(204);
      const after = await call('get', stopRoute('dropoff'), courier.headers);
      expect(after.body).toMatchObject({
        place: { hasAccessCode: false, pin: null, notes: [], entrance: 'Side gate' },
      });
      const audited = await sql.query<{ action: string }>(
        `SELECT action FROM platform.audit_log WHERE market_id = $1 AND target_id = $2`,
        [code, placeId],
      );
      expect(audited.rows.map((row) => row.action).sort()).toEqual([
        'places.access-code.removed',
        'places.note.hidden',
        'places.place.changed',
      ]);

      const checks = await call('get', `/places/admin/deliveries/${deliveryId}`, admin.headers);
      expect(checks.body).toMatchObject({ dropoff: { placeId, lowConfidence: false } });
      const low = await call(
        'get',
        `/places/admin/deliveries/low-confidence?ids=${deliveryId}`,
        dispatcher.headers,
      );
      expect(low.body).toEqual({ ids: [] });
    });

    it('records an automatic arrival the courier can undo, and learns from the events', async () => {
      await setting({
        'places.autoArrival.mode': 'on',
        'places.autoArrival.dwellSeconds': 0,
        'places.autoArrival.undoSeconds': 600,
      });
      // Tracking hears of the delivery and its courier, and of where the courier is.
      const follow = app.get(SubscriptionRegistry).get('tracking.delivery-status-changed')!;
      const context = system();
      const eventId = randomUUID() as Id;
      await follow.handle(
        {
          eventId,
          type: 'delivery.status-changed.v1',
          occurredAt: Temporal.Now.instant(),
          market,
          aggregateType: 'delivery',
          aggregateId: deliveryId as Id,
          aggregateVersion: 2,
          correlationId: context.correlationId,
          causationId: null,
          payload: {
            deliveryId,
            status: 'assigned',
            previousStatus: 'dispatching',
            courierId: courier.accountId,
            reason: null,
          },
        },
        issueDelivery(
          {
            eventId: eventId as Id<'event'>,
            subscriber: 'tracking.delivery-status-changed',
            attempt: 1,
          },
          market,
          () => Temporal.Now.instant(),
        ),
        context as Parameters<typeof follow.handle>[2],
      );
      const ping = await call('post', '/tracking/courier/pings', courier.headers).send({
        pings: [{ ...PICKUP, accuracyM: 5, recordedAt: Temporal.Now.instant().toString() }],
      });
      expect([200, 202, 204, 429]).toContain(ping.status);

      const swept = await app.get(SweepArrivals).execute(system(), {});
      expect(swept).toMatchObject({ ok: true });
      const arrived = await call('get', stopRoute('pickup'), courier.headers);
      expect(arrived.body).toMatchObject({ autoArrival: { mode: 'on' } });
      expect(
        (arrived.body as { autoArrival: { undoUntil: string | null } }).autoArrival.undoUntil,
      ).not.toBeNull();

      const undone = await call('post', stopRoute('pickup', '/arrival/undo'), courier.headers);
      expect(undone.status).toBe(200);
      const view = await call('get', `/delivery/courier/deliveries/${deliveryId}`, courier.headers);
      expect(view.body).toMatchObject({ status: 'ASSIGNED' });

      // The courier reports the arrival and the pickup by hand.
      for (const type of ['arrived_at_pickup', 'picked_up']) {
        const step = await call(
          'post',
          `/delivery/courier/deliveries/${deliveryId}/events`,
          courier.headers,
        ).send({ type });
        expect(step.status).toBe(200);
      }
      await deliver('places.record-manual-arrival', 'at-pickup', 'assigned');
      await deliver('places.learn-from-handover', 'picked-up', 'at-pickup');
      const rows = await sql.query<{ manual_at: Date | null; undone_at: Date | null }>(
        `SELECT manual_at, undone_at FROM places.geofence_arrivals
          WHERE market_id = $1 AND delivery_id = $2`,
        [code, deliveryId],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0]!.manual_at).not.toBeNull();
      expect(rows.rows[0]!.undone_at).not.toBeNull();

      const summary = await call('get', '/places/admin/geofence-summary', admin.headers);
      expect(summary.body).toMatchObject({ mode: 'on' });
      expect((await app.get(PurgePlaceData).execute(system(), {})).ok).toBe(true);
      await setting({ 'places.autoArrival.mode': 'shadow' });
    });
  });
});
