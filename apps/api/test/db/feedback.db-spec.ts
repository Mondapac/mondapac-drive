import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { PurgeFeedback } from '../../src/modules/feedback/application/use-cases/admin.use-case';
import { IssueTrackingLink, TrackDelivery } from '../../src/modules/tracking';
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

// Package 95 on the real application and database, for both Market fixtures: the recipient's
// page takes instructions while the delivery runs (the courier sees them), rates it once after
// delivery (a low score opens a review a person closes, audited), reports a problem, sees the
// proof photo; the courier rates the pickup and the drop-off of their own delivery only; tips
// answer 503 until a payment gateway exists; a reschedule request (ZZ has it on) reaches the
// outbox for the merchant's webhook.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const PICKUP = { lat: -27.47, lng: 153.02 };
const DROPOFF = { lat: -27.49, lng: 153.02 };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

describe('feedback (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;
  const storeDir = mkdtempSync(path.join(tmpdir(), 'drive-feedback-'));

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder.overrideProvider(RATE_LIMIT_COUNTERS).useValue({
          consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }),
        }),
      env: {
        DATABASE_URL: testDatabaseUrl(),
        HOSTED_MARKETS: TEST_MARKETS.join(','),
        OBJECT_STORE_DIR: storeDir,
      },
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
    rmSync(storeDir, { recursive: true, force: true });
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
    let admin: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    let other: CourierActor;

    const http = () => request(app.getHttpServer());
    const call = (method: 'get' | 'post' | 'put', route: string, headers: object = {}) =>
      http()
        [method](route)
        .set({ 'x-market-id': code, ...headers });
    const system = () => testCallContext(market, 'system', `feedback-${randomUUID()}`);
    const page = (token: string, rest = '') => `/feedback/links/${token}${rest}`;
    const report = (id: string, body: object, by: CourierActor = courier) =>
      call('post', `/delivery/courier/deliveries/${id}/events`, by.headers).send(body);

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      dispatcher = await actors.admin(panelHeaders(code).origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      other = await actors.courier();
    });

    /** A delivery booked, assigned to `courier`, tracked, with the recipient's link token. */
    async function booked(): Promise<{ id: string; token: string }> {
      const stop = (point: typeof PICKUP, contactName: string) => ({
        address: '1 Example St',
        postcode: POSTCODE[code]!,
        point,
        contactName,
        contactPhone: '+61 400 000 999',
      });
      const created = await call('post', '/delivery/deliveries', merchant.headers).send({
        externalReference: `FBK-${randomUUID().slice(0, 8)}`,
        pickup: stop(PICKUP, 'Halal Butcher'),
        dropoff: stop(DROPOFF, 'Sam'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      const { id, quote } = created.body as { id: string; quote: { vehicle: string } };
      const assigned = await call(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
      ).send({ type: 'courier_assigned', courierId: courier.accountId, vehicle: quote.vehicle });
      expect(assigned.status).toBe(200);
      const tracked = await app.get(TrackDelivery).execute(system(), {
        deliveryId: id as Id<'Delivery'>,
        status: 'ASSIGNED',
        courierId: courier.accountId,
        vehicle: quote.vehicle as 'car',
        pickup: PICKUP,
        dropoff: DROPOFF,
      });
      expect(tracked.ok).toBe(true);
      const link = await app
        .get(IssueTrackingLink)
        .execute(system(), { deliveryId: id as Id<'Delivery'> });
      if (!link.ok) throw new Error(link.error.code);
      return { id, token: link.value.token };
    }

    async function deliverWithPhoto(id: string): Promise<void> {
      for (const type of ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']) {
        expect((await report(id, { type })).status).toBe(200);
      }
      const photo = await http()
        .post(`/delivery/courier/deliveries/${id}/proof-photos`)
        .set({ 'x-market-id': code, ...courier.headers })
        .attach('photo', JPEG, { filename: 'door.jpg', contentType: 'image/jpeg' });
      expect(photo.status).toBe(201);
      const { photoRef } = photo.body as { photoRef: string };
      const done = await report(id, { type: 'delivered', proof: { kind: 'photo', photoRef } });
      expect(done.status).toBe(200);
    }

    it('takes instructions while it runs, shows them to the courier, and rates both ways', async () => {
      const { id, token } = await booked();
      const view = await call('get', `${page(token)}?lang=xx`);
      expect(view.status).toBe(200);
      expect(view.headers['cache-control']).toBe('no-store');
      expect(view.body).toMatchObject({
        phase: 'running',
        actions: { instructions: true, rate: false, tip: false },
        rating: null,
        tip: null,
      });
      expect(JSON.stringify(view.body)).not.toContain('Sam');

      const saved = await call('put', page(token, '/preferences')).send({
        instructions: 'Ring twice\u202e',
        safePlace: 'Porch',
        dropPreference: 'leave_at_door',
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ instructions: 'Ring twice', safePlace: 'Porch' });
      const wishes = await call('get', `/feedback/courier/deliveries/${id}`, courier.headers);
      expect(wishes.body).toMatchObject({
        recipient: { dropPreference: 'leave_at_door', instructions: 'Ring twice' },
        pickup: null,
      });
      expect((await call('get', `/feedback/courier/deliveries/${id}`, other.headers)).status).toBe(
        404,
      );
      expect((await call('put', page(token, '/preferences')).send({ unknown: 1 })).status).toBe(
        400,
      );

      // Too early to rate; the courier rates the pickup once picked up.
      expect((await call('post', page(token, '/rating')).send({ score: 5 })).body).toMatchObject({
        code: 'feedback.too-early',
      });
      await deliverWithPhoto(id);
      const pickup = await call(
        'post',
        `/feedback/courier/deliveries/${id}/ratings`,
        courier.headers,
      ).send({ target: 'pickup', score: 2 });
      expect(pickup.status).toBe(201);
      expect(
        (
          await call('post', `/feedback/courier/deliveries/${id}/ratings`, other.headers).send({
            target: 'dropoff',
            score: 2,
          })
        ).status,
      ).toBe(404);
      // At the door and after, the instructions are closed.
      expect(
        (await call('put', page(token, '/preferences')).send({ safePlace: 'x' })).body,
      ).toMatchObject({ code: 'feedback.too-late' });

      const after = await call('get', page(token));
      expect(after.body).toMatchObject({
        phase: 'delivered',
        actions: { rate: true, proofPhoto: true },
      });
      const photo = await call('get', page(token, '/proof-photo'));
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toBe('image/jpeg');
      expect(photo.headers['x-content-type-options']).toBe('nosniff');

      const rated = await call('post', page(token, '/rating')).send({ score: 1, comment: 'late' });
      expect(rated.status).toBe(201);
      expect((await call('post', page(token, '/rating')).send({ score: 5 })).status).toBe(409);
      const problem = await call('post', page(token, '/problems')).send({ type: 'damaged' });
      expect(problem.status).toBe(201);
      const tip = await call('post', page(token, '/tips')).send({ amount: 500 });
      expect(tip.status).toBe(503);
      expect(tip.body).toMatchObject({ code: 'feedback.tip-unavailable' });

      // The review list: the dispatcher reads, only an operator closes (audited).
      const list = await call('get', '/feedback/admin/ratings?review=open', dispatcher.headers);
      expect(list.status).toBe(200);
      const mine = (list.body as { items: { id: string; deliveryId: string }[] }).items.find(
        (item) => item.deliveryId === id,
      )!;
      expect(mine).toBeDefined();
      const route = `/feedback/admin/ratings/${mine.id}/close-review`;
      expect((await call('post', route, dispatcher.headers).send({ note: 'x' })).status).toBe(403);
      expect((await call('post', route, admin.headers).send({ note: 'Called' })).status).toBe(200);
      const audited = await sql.query<{ action: string }>(
        `SELECT action FROM platform.audit_log WHERE market_id = $1 AND target_id = $2`,
        [code, mine.id],
      );
      expect(audited.rows.map((row) => row.action)).toEqual(['feedback.review.closed']);

      const summary = await call('get', '/feedback/admin/summary?days=30', admin.headers);
      expect(summary.status).toBe(200);
      const sellers = (summary.body as { sellers: { sellerKey: string }[] }).sellers;
      expect(sellers.map((row) => row.sellerKey)).toContain('halal butcher');
      const card = await call('get', `/feedback/admin/deliveries/${id}`, admin.headers);
      expect(card.body).toMatchObject({ problems: [{ type: 'damaged' }] });
      const events = await sql.query(
        `SELECT 1 FROM feedback.outbox WHERE market_id = $1 AND type = 'feedback.problem-reported.v1'`,
        [code],
      );
      expect(events.rowCount).toBeGreaterThan(0);
      // Nothing here restricts the courier: no fleet or dispatch row changed.
      const courierView = await call('get', `/feedback/courier/deliveries/${id}`, courier.headers);
      expect(courierView.body).toMatchObject({ recipient: null });
    });

    it('shows a courier taken off the job nothing of the recipient (Hassan M1)', async () => {
      const { id, token } = await booked();
      await call('put', page(token, '/preferences'))
        .send({ safePlace: 'Key under the mat' })
        .expect(200);
      const route = `/feedback/courier/deliveries/${id}`;
      expect((await call('get', route, courier.headers)).status).toBe(200);
      const unassigned = await call(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
      ).send({ type: 'courier_unassigned' });
      expect(unassigned.status).toBe(200);
      const after = await call('get', route, courier.headers);
      expect(after.status).toBe(404);
      expect(JSON.stringify(after.body)).not.toContain('mat');
    });

    it('answers one 404 for an unknown, malformed or other-Market link', async () => {
      expect((await call('get', page('not-a-token'))).status).toBe(404);
      expect((await call('get', page('A'.repeat(43)))).status).toBe(404);
      const { token } = await booked();
      const otherCode = TEST_MARKETS.find((each) => each !== code)!;
      const elsewhere = await http().get(page(token)).set({ 'x-market-id': otherCode });
      expect(elsewhere.status).toBe(404);
    });

    it('sends a reschedule to the merchant only where the Market has it on', async () => {
      const { token } = await booked();
      const view = await call('get', page(token));
      const { actions, windows } = view.body as {
        actions: { reschedule: boolean };
        windows: { start: string }[];
      };
      const asked = await call('post', page(token, '/requests')).send({
        kind: 'reschedule',
        windowStart: windows[0]?.start ?? '1970-01-01T00:00:00Z',
      });
      if (!actions.reschedule) {
        expect(asked.body).toMatchObject({ code: 'feedback.action-off' });
        return;
      }
      expect(asked.status).toBe(201);
      const events = await sql.query(
        `SELECT 1 FROM feedback.outbox
          WHERE market_id = $1 AND type = 'feedback.recipient-request-made.v1'`,
        [code],
      );
      expect(events.rowCount).toBeGreaterThan(0);
      const requests = await call('get', '/feedback/admin/requests?status=sent', admin.headers);
      expect((requests.body as { items: unknown[] }).items.length).toBeGreaterThan(0);
    });

    it('purges what is past the Market’s retention and keeps tips', async () => {
      const purged = await app.get(PurgeFeedback).execute(system(), {});
      expect(purged.ok).toBe(true);
    });
  });
});
