import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import {
  FLEET_COVERAGE,
  type FleetCoverage,
} from '../../src/modules/forecasting/application/ports';
import { SnapshotForecast } from '../../src/modules/forecasting/application/use-cases/snapshot-forecast.use-case';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { forecastingMarkets } from '../support/forecasting-markets';
import { TEST_SERVICE_AREAS } from '../support/fleet-markets';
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

// Handoff 100 on the real application and database, for both Market fixtures: bookings counted by
// forecasting's subscribers (each event once; a cancellation leaves the counts), the forecast and
// its accuracy through the API, the day-ahead snapshot, and open shifts (AU runs in shadow, so
// none is opened; ZZ is on: open, take, refuse a second take, let go, cancel). Fleet's answer
// whether a courier may take one is a fake here (fleet's own specs cover contractors); events are
// handed to the subscribers in-process.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };

/** Every courier is an active contractor; nothing is planned. */
const fleet: FleetCoverage = {
  plannedSpans: () => Promise.resolve([]),
  mayTakeOpenShift: () => Promise.resolve(true),
  openShiftCandidates: () => Promise.resolve([]),
};

describe('forecasting (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) })
          .overrideProvider(FLEET_COVERAGE)
          .useValue(fleet),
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
    const area = TEST_SERVICE_AREAS[code]!;
    const settings = forecastingMarkets.settings(market.marketId);
    const timeZone = forecastingMarkets.timeZone(market.marketId);
    let admin: AdminActor;
    let dispatcher: AdminActor;
    let operator: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    let other: CourierActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      admin = await actors.admin(origin);
      dispatcher = await actors.admin(origin, 'dispatcher');
      operator = await actors.admin(origin, 'operator');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      other = await actors.courier();
    });

    const http = () => request(app.getHttpServer());
    const post = (route: string, headers: object, body: object = {}) =>
      http()
        .post(route)
        .set({ 'x-market-id': code, ...headers })
        .send(body);
    const get = (route: string, headers: object) =>
      http()
        .get(route)
        .set({ 'x-market-id': code, ...headers });

    const stop = (lat: number, name: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: '+61 700 000 000',
    });

    async function book(): Promise<string> {
      const created = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `FC-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, 'Forecast Seller'),
        dropoff: stop(-27.49, 'Recipient Person'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      return (created.body as { id: string }).id;
    }

    /** Hands one event to a subscriber in-process, as the dispatcher would. */
    async function deliver(
      name: string,
      type: string,
      deliveryId: string,
      payload: Record<string, unknown>,
      eventId: string = randomUUID(),
    ): Promise<void> {
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const system = testCallContext(market, 'system', `forecasting-${randomUUID()}`);
      await subscriber.handle(
        {
          eventId: eventId as Id,
          type,
          occurredAt: Temporal.Now.instant(),
          market,
          aggregateType: 'delivery',
          aggregateId: deliveryId as Id,
          aggregateVersion: 1,
          correlationId: system.correlationId,
          causationId: null,
          payload,
        },
        issueDelivery(
          { eventId: eventId as Id<'event'>, subscriber: name, attempt: 1 },
          market,
          () => Temporal.Now.instant(),
        ),
        system as Parameters<typeof subscriber.handle>[2],
      );
    }

    const booked = (id: string, eventId?: string) =>
      deliver(
        'forecasting.record-booking',
        'delivery.booked.v1',
        id,
        {
          deliveryId: id,
          merchantId: merchant.merchantId,
          status: 'dispatching',
          vehicle: 'car',
          temperature: 'ambient',
          windowStart: null,
          windowEnd: null,
        },
        eventId,
      );

    const demandOf = async (id: string) =>
      (
        await sql.query<{ cancelled: boolean; quarter: number; service_area_code: string }>(
          `SELECT cancelled, quarter, service_area_code FROM forecasting.demand
            WHERE market_id = $1 AND delivery_id = $2`,
          [code, id],
        )
      ).rows;

    it('counts each booking once at its local quarter hour, and a cancellation leaves it', async () => {
      const kept = await book();
      const cancelled = await book();
      const eventId = randomUUID();
      await booked(kept, eventId);
      await booked(kept, eventId);
      await booked(cancelled);
      const rows = await demandOf(kept);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ cancelled: false });
      expect(rows[0]!.quarter).toBeGreaterThanOrEqual(0);
      expect(rows[0]!.quarter).toBeLessThan(96);

      await deliver('forecasting.record-cancellation', 'delivery.cancelled.v1', cancelled, {
        deliveryId: cancelled,
        previousStatus: 'dispatching',
        reason: 'merchant-cancelled',
      });
      expect((await demandOf(cancelled))[0]).toMatchObject({ cancelled: true });
    });

    it('answers the forecast of the horizon and its accuracy to admins with the key', async () => {
      const forecast = await get(`/forecasting/admin/forecast?area=${area}`, dispatcher.headers);
      expect(forecast.status).toBe(200);
      expect(forecast.headers['cache-control']).toBe('no-store');
      const body = forecast.body as {
        state: string;
        timeZone: string;
        days: { slots: { start: string; expected: number }[] }[];
        areas: { serviceAreaCode: string }[];
      };
      expect(body.state).toBe(settings.state);
      expect(body.timeZone).toBe(timeZone);
      expect(body.days).toHaveLength(settings.horizonDays);
      expect(body.days[0]!.slots).toHaveLength(1440 / settings.slotMinutes);
      expect(body.areas.map((row) => row.serviceAreaCode)).toEqual([area]);

      const all = await get('/forecasting/admin/forecast', operator.headers);
      expect(all.status).toBe(200);
      const unknown = await get('/forecasting/admin/forecast?area=nowhere', operator.headers);
      expect(unknown.status).toBe(400);
      // A courier's session does not reach an admin route.
      expect(await get('/forecasting/admin/forecast', courier.headers)).toMatchObject({
        status: 401,
      });

      const accuracy = await get('/forecasting/admin/accuracy', dispatcher.headers);
      expect(accuracy.status).toBe(200);
      expect(accuracy.body).toMatchObject({ state: settings.state });
    });

    it('keeps tomorrow’s forecast once per slot', async () => {
      const snapshot = app.get(SnapshotForecast, { strict: false });
      const system = testCallContext(market, 'system', `forecasting-${randomUUID()}`);
      const first = await snapshot.execute(system, {});
      expect(first.ok).toBe(true);
      const again = await snapshot.execute(system, {});
      expect(again).toEqual({ ok: true, value: { kept: 0 } });
      const tomorrow = Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate().add({ days: 1 });
      const kept = await sql.query<{ n: string }>(
        `SELECT count(*) AS n FROM forecasting.snapshots
          WHERE market_id = $1 AND service_area_code = $2 AND local_date = $3`,
        [code, area, tomorrow.toString()],
      );
      expect(Number(kept.rows[0]!.n)).toBe(1440 / settings.slotMinutes);
    });

    it('opens shifts only while on; gig couriers take and let go; dispatchers cancel', async () => {
      const tomorrow = Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate().add({ days: 1 });
      const shift = {
        serviceAreaCode: area,
        date: tomorrow.toString(),
        start: '12:00',
        minutes: 120,
        wanted: 1,
      };
      const byOperator = await post('/forecasting/admin/open-shifts', operator.headers, shift);
      expect(byOperator.status).toBe(403);
      const opened = await post('/forecasting/admin/open-shifts', dispatcher.headers, shift);
      if (settings.state !== 'on') {
        expect(opened.status).toBe(409);
        expect((opened.body as { code: string }).code).toBe(`forecasting.${settings.state}`);
        const list = await get('/forecasting/courier/open-shifts', courier.headers);
        expect(list.body).toMatchObject({ offered: false, shifts: [] });
        return;
      }
      expect(opened.status).toBe(201);
      const id = (opened.body as { id: string }).id;
      expect(opened.body).toMatchObject({ start: '12:00', wanted: 1, taken: 0, status: 'open' });

      const list = await get('/forecasting/courier/open-shifts', courier.headers);
      expect(list.status).toBe(200);
      expect((list.body as { shifts: { id: string }[] }).shifts.map((row) => row.id)).toContain(id);

      // Package 98: while incentives' tiers are on, a base-tier courier waits for the higher
      // tiers' head start; a top-tier courier takes it at once.
      const early = await post(`/forecasting/courier/open-shifts/${id}/claim`, courier.headers);
      expect(early.status).toBe(409);
      expect((early.body as { code: string }).code).toBe('forecasting.open-shift.not-yet');
      for (const who of [courier, other]) {
        await deliver(
          'forecasting.record-courier-tier',
          'incentives.courier-tier-changed.v1',
          randomUUID(),
          {
            courierId: who.accountId,
            rank: 2,
          },
        );
      }

      const taken = await post(`/forecasting/courier/open-shifts/${id}/claim`, courier.headers);
      expect(taken.status).toBe(200);
      expect(taken.body).toMatchObject({ taken: 1, mine: true });
      const full = await post(`/forecasting/courier/open-shifts/${id}/claim`, other.headers);
      expect(full.status).toBe(409);
      expect((full.body as { code: string }).code).toBe('forecasting.open-shift.full');

      const plan = await get(`/forecasting/admin/forecast?area=${area}`, dispatcher.headers);
      const day = (
        plan.body as { days: { date: string; slots: { start: string; booked: number }[] }[] }
      ).days.find((row) => row.date === tomorrow.toString())!;
      expect(day.slots.find((slot) => slot.start === '12:00')?.booked).toBe(1);

      const released = await post(
        `/forecasting/courier/open-shifts/${id}/release`,
        courier.headers,
      );
      expect(released.status).toBe(200);
      expect(released.body).toMatchObject({ taken: 0, mine: false });
      const cancelled = await post(
        `/forecasting/admin/open-shifts/${id}/cancel`,
        dispatcher.headers,
      );
      expect(cancelled.status).toBe(200);
      expect(cancelled.body).toMatchObject({ status: 'cancelled' });
      const gone = await post(`/forecasting/courier/open-shifts/${id}/claim`, courier.headers);
      expect(gone.status).toBe(409);
      const missing = await post(
        `/forecasting/admin/open-shifts/${randomUUID()}/cancel`,
        dispatcher.headers,
      );
      expect(missing.status).toBe(404);
    });
  });
});
