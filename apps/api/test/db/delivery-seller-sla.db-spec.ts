import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryDispatchView, DeliveryRecipients } from '../../src/modules/delivery';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { MarketOverrides } from '../../src/platform/market-config/market-overrides';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { markets } from '../support/delivery-markets';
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

// Package 101, the seller SLA and the order-ready signal, on the real application and database,
// for both Market fixtures: prep minutes at booking, the merchant's ready signal (once, its
// event, another merchant's delivery, too late after the pickup), ready gating as dispatch reads
// it, a cold-chain breach at the pickup, and the scorecard for operators and the marketplace
// (JSON and CSV).

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-10T03:00:00Z');

interface Score {
  sellerKey: string;
  name: string;
  deliveries: number;
  pickups: number;
  readySignals: number;
  prepMeasured: number;
  prepOnTime: number;
  notReady: number;
  coldBreachesAtPickup: number;
  sellerFaultChargeMinor: number;
  pickupChargeMinor: number;
  currency: string;
  pickupRating: number | null;
  targets: { prepOnTime: string; notReady: string; wait: string };
}

/** A response body read as the record it is. */
const bodyOf = (response: { body: unknown }) => response.body as Record<string, unknown>;

describe('seller SLA and order-ready signal (database integration)', () => {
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
    const marketId = testMarketId(code);
    const settings = markets.get(marketId);
    const { sla, latePickupMinutes } = settings.sellers;
    let admin: AdminActor;
    let merchant: MerchantActor;
    let other: MerchantActor;
    let courier: CourierActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      other = await actors.merchant(admin, `Other ${randomUUID()}`);
      courier = await actors.courier();
    });

    const send = (method: 'get' | 'post', route: string, headers: object, body?: object) => {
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

    async function book(seller: string, extra: object = {}, temperature = 'ambient') {
      const created = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, seller),
        dropoff: stop(-27.49, 'Recipient'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature },
        mode: 'on_demand',
        ...extra,
      });
      expect(created.status).toBe(201);
      return created.body as { id: string };
    }

    const ready = (id: string, headers = merchant.headers) =>
      send('post', `/delivery/deliveries/${id}/ready`, headers);

    const step = async (id: string, body: object, status = 200) => {
      const done = await send(
        'post',
        `/delivery/courier/deliveries/${id}/events`,
        courier.headers,
        body,
      );
      expect(done.status).toBe(status);
      return done;
    };
    const assign = async (id: string) => {
      const assigned = await send(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
        { type: 'courier_assigned', courierId: courier.accountId, vehicle: 'car' },
      );
      expect(assigned.status).toBe(200);
    };
    const pinOf = async (id: string) =>
      (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;

    it('stores the prep minutes and the ready time at booking, and refuses a longer prep', async () => {
      const booked = await book(`Prep ${randomUUID().slice(0, 6)}`, { prepMinutes: 25 });
      const row = await sql.query<{ prep_minutes: number; ready_by: Date; created_at: Date }>(
        'SELECT prep_minutes, ready_by, created_at FROM delivery.deliveries WHERE id = $1',
        [booked.id],
      );
      expect(row.rows[0]!.prep_minutes).toBe(25);
      expect(row.rows[0]!.ready_by.getTime() - row.rows[0]!.created_at.getTime()).toBe(25 * 60_000);

      const tooLong = await send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, 'Too long'),
        dropoff: stop(-27.49, 'Recipient'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
        prepMinutes: sla.maxPrepMinutes + 1,
      });
      expect([tooLong.status, bodyOf(tooLong).code]).toEqual([422, 'ready.prep-too-long']);
    });

    it('takes the ready signal once, writes its event, hides other merchants’ deliveries', async () => {
      const booked = await book(`Ready ${randomUUID().slice(0, 6)}`, { prepMinutes: 15 });
      clock.advance(Temporal.Duration.from({ minutes: 9 }));
      const first = await ready(booked.id);
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ deliveryId: booked.id, prepMinutes: 15, changed: true });
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const again = await ready(booked.id);
      expect(again.body).toMatchObject({ changed: false, readyAt: bodyOf(first).readyAt });

      const events = await sql.query<{ payload: { deliveryId: string } }>(
        `SELECT payload FROM delivery.outbox WHERE type = 'delivery.order-ready.v1' AND payload->>'deliveryId' = $1`,
        [booked.id],
      );
      expect(events.rowCount).toBe(1);

      expect((await ready(booked.id, other.headers)).status).toBe(404);
      expect((await ready(randomUUID())).status).toBe(404);

      const view = await send(
        'get',
        `/delivery/admin/deliveries/${booked.id}/readiness`,
        admin.headers,
      );
      expect(view.status).toBe(200);
      expect(view.body).toMatchObject({
        prepMinutes: 15,
        readyAt: bodyOf(first).readyAt,
        gating: sla.readyGating,
      });
    });

    it('refuses a ready signal after the pickup', async () => {
      const booked = await book(`Late ${randomUUID().slice(0, 6)}`);
      await assign(booked.id);
      await step(booked.id, { type: 'arrived_at_pickup' });
      await step(booked.id, { type: 'picked_up' });
      const late = await ready(booked.id);
      expect([late.status, bodyOf(late).code]).toEqual([409, 'ready.too-late']);
    });

    it('holds the offers for dispatch only while gating is on, until the ready signal', async () => {
      const overrides = app.get(MarketOverrides, { strict: false });
      const booked = await book(`Gate ${randomUUID().slice(0, 6)}`, { prepMinutes: 30 });
      const view = app.get(DeliveryDispatchView, { strict: false });
      const system = testCallContext(marketOf(code), 'system');
      const read = () => view.forDispatch(system, booked.id as Id<'Delivery'>);
      expect((await read())!.offerNotBefore).toBeUndefined();
      overrides.set(marketId, [
        {
          id: randomUUID(),
          section: 'seller-sla',
          values: { 'delivery.sellers.sla.readyGating': 'on' },
          effectiveFrom: clock.now(),
          decidedAt: clock.now(),
        },
      ]);
      try {
        const held = (await read())!.offerNotBefore;
        const created = await sql.query<{ created_at: Date }>(
          'SELECT created_at FROM delivery.deliveries WHERE id = $1',
          [booked.id],
        );
        expect(held?.epochMilliseconds).toBe(
          created.rows[0]!.created_at.getTime() + (30 - sla.offerLeadMinutes) * 60_000,
        );
        expect((await ready(booked.id)).status).toBe(200);
        expect((await read())!.offerNotBefore).toBeUndefined();
      } finally {
        overrides.set(marketId, []);
      }
    });

    it('records a cold-chain reading over the limit at the pickup and flags the delivery', async () => {
      const booked = await book(`Cold ${randomUUID().slice(0, 6)}`, {}, 'chilled');
      await assign(booked.id);
      await step(booked.id, { type: 'arrived_at_pickup' });
      const limit = settings.coldChain.chilled.maxCelsius;
      const refused = await step(
        booked.id,
        { type: 'picked_up', temperatureCelsius: limit + 3 },
        422,
      );
      expect(bodyOf(refused).code).toBe('cold-chain.breach');
      const row = await sql.query<{ pickup_cold_breach_at: Date | null; exception: string | null }>(
        'SELECT pickup_cold_breach_at, exception FROM delivery.deliveries WHERE id = $1',
        [booked.id],
      );
      expect(row.rows[0]!.pickup_cold_breach_at).not.toBeNull();
      expect(row.rows[0]!.exception).toBe('cold-chain-breach');
    });

    it('scores a seller for operators and for the marketplace, as JSON and CSV', async () => {
      const name = `Score ${randomUUID().slice(0, 6)}`;
      const key = name.toLowerCase();
      // On time, marked ready before the courier came.
      const good = await book(name, { prepMinutes: 10 });
      clock.advance(Temporal.Duration.from({ minutes: 8 }));
      await ready(good.id);
      await assign(good.id);
      await step(good.id, { type: 'arrived_at_pickup' });
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      await step(good.id, { type: 'picked_up' });
      await step(good.id, { type: 'arrived_at_dropoff' });
      await step(good.id, { type: 'delivered', proof: { kind: 'pin', pin: await pinOf(good.id) } });
      // Not ready: the courier waits past the tolerance, the seller never says it is ready.
      const slow = await book(name, { prepMinutes: 5 });
      await assign(slow.id);
      await step(slow.id, { type: 'arrived_at_pickup' });
      clock.advance(Temporal.Duration.from({ minutes: latePickupMinutes + 15 }));
      await step(slow.id, { type: 'picked_up' });

      const admin7 = await send(
        'get',
        `/delivery/admin/seller-scorecards?days=7&seller=${encodeURIComponent(key)}`,
        admin.headers,
      );
      expect(admin7.status).toBe(200);
      const scores = bodyOf(admin7).scores as Score[];
      expect(scores).toHaveLength(1);
      expect(scores[0]).toMatchObject({
        sellerKey: key,
        deliveries: 2,
        pickups: 2,
        readySignals: 1,
        prepMeasured: 1,
        prepOnTime: 1,
        notReady: 1,
        coldBreachesAtPickup: 0,
        currency: settings.currency,
        pickupRating: null,
      });
      expect(scores[0]!.sellerFaultChargeMinor).toBe(scores[0]!.pickupChargeMinor);
      expect(bodyOf(admin7).sla).toMatchObject({ readyGating: sla.readyGating });

      const csv = await send(
        'get',
        `/delivery/admin/seller-scorecards?days=7&seller=${encodeURIComponent(key)}&format=csv`,
        admin.headers,
      );
      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toMatch(/^text\/csv/u);
      expect(csv.text.split('\r\n')[1]).toMatch(new RegExp(`^${name},2,2,1,100,`, 'u'));

      const week = await send('get', '/delivery/seller-scorecards', merchant.headers);
      expect(week.status).toBe(200);
      expect((bodyOf(week).scores as Score[]).map((score) => score.sellerKey)).toContain(key);
      const otherWeek = await send('get', '/delivery/seller-scorecards', other.headers);
      expect((bodyOf(otherWeek).scores as Score[]).map((score) => score.sellerKey)).not.toContain(
        key,
      );
      const merchantCsv = await send(
        'get',
        '/delivery/seller-scorecards?format=csv',
        merchant.headers,
      );
      expect(merchantCsv.headers['content-type']).toMatch(/^text\/csv/u);
      const ahead = await send(
        'get',
        '/delivery/seller-scorecards?week=2099-01-05',
        merchant.headers,
      );
      expect([ahead.status, bodyOf(ahead).code]).toEqual([422, 'scorecard.week-ahead']);

      // The scorecard is the operators': the marketplace's key cannot read the admin route.
      const denied = await send('get', '/delivery/admin/seller-scorecards', merchant.headers);
      expect([401, 403]).toContain(denied.status);
    });
  });
});
