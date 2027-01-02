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

// Package 71 on the real application and database, for both Market fixtures: reporting's read
// model fed by delivery's and dispatch's events (each makes reporting read the delivery's current
// facts; each is handled once), payouts' courier pay, and the report and its daily lines through
// the API, for admins with the keys only. Events are handed to the subscribers in-process, as the
// dispatcher hands a delivery out. Other suites book in the same database, so figures are checked
// as at least these deliveries' and the rows by their ids.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };

describe('reporting (database integration)', () => {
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
    let viewer: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    const seller = `Report Seller ${randomUUID().slice(0, 8)}`;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      // A seeded role without reporting's keys would be refused; the dispatcher holds view and
      // export but not the money key.
      viewer = await actors.admin(panelHeaders(code).origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
    });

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

    const stop = (lat: number, name: string, phone: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: phone,
    });

    async function book(temperature: 'ambient' | 'chilled' = 'ambient'): Promise<string> {
      const created = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `RPT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, seller, '+61 700 000 000'),
        dropoff: stop(-27.49, 'Recipient Person', '+61 400 000 999'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      return (created.body as { id: string }).id;
    }

    /** Hands one event to a subscriber in-process, as the dispatcher would. */
    async function deliver(
      name: string,
      type: string,
      aggregateId: string,
      payload: Record<string, unknown>,
      eventId: string = randomUUID(),
    ): Promise<void> {
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const system = testCallContext(market, 'system', `reporting-${randomUUID()}`);
      await subscriber.handle(
        {
          eventId: eventId as Id,
          type,
          occurredAt: Temporal.Now.instant(),
          market,
          aggregateType: type.startsWith('dispatch.offer')
            ? 'dispatch-offer'
            : type.startsWith('dispatch.')
              ? 'dispatch-job'
              : 'delivery',
          aggregateId: aggregateId as Id,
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

    const changed = (id: string, eventId?: string) =>
      deliver(
        'reporting.record-delivery-status',
        'delivery.status-changed.v1',
        id,
        {
          deliveryId: id,
          status: 'assigned',
          previousStatus: 'dispatching',
          courierId: null,
          reason: null,
        },
        eventId,
      );

    const factOf = async (id: string) =>
      (
        await sql.query<Record<string, unknown>>(
          `SELECT * FROM reporting.delivery_facts WHERE market_id = $1 AND delivery_id = $2`,
          [code, id],
        )
      ).rows[0];

    let failedId: string;
    let cancelledId: string;
    let openId: string;

    beforeAll(async () => {
      failedId = await book();
      cancelledId = await book('chilled');
      openId = await book();
      // Failed at the door with a dispatcher's reason, after a manual assignment.
      const assigned = await post(
        `/delivery/admin/deliveries/${failedId}/dispatch`,
        admin.headers,
        {
          type: 'courier_assigned',
          courierId: courier.accountId,
          vehicle: 'car',
        },
      );
      expect(assigned.status).toBe(200);
      for (const type of ['arrived_at_pickup', 'picked_up']) {
        const step = await post(
          `/delivery/courier/deliveries/${failedId}/events`,
          courier.headers,
          {
            type,
          },
        );
        expect(step.status).toBe(200);
      }
      const failed = await post(`/delivery/admin/deliveries/${failedId}/fail`, admin.headers, {
        reason: 'wrong-address',
        note: 'Gate code 1234, recipient Jane',
      });
      expect(failed.status).toBe(200);
      const cancelled = await post(`/delivery/deliveries/${cancelledId}/cancel`, merchant.headers, {
        reason: 'Shop closed',
      });
      expect(cancelled.status).toBe(200);

      for (const id of [failedId, cancelledId, openId]) {
        await deliver('reporting.record-delivery-booked', 'delivery.booked.v1', id, {
          deliveryId: id,
          merchantId: merchant.merchantId,
          status: 'dispatching',
          vehicle: 'car',
          temperature: 'ambient',
          windowStart: null,
          windowEnd: null,
        });
      }
      await changed(failedId);
      await deliver('reporting.record-delivery-cancelled', 'delivery.cancelled.v1', cancelledId, {
        deliveryId: cancelledId,
        previousStatus: 'dispatching',
        reason: 'merchant-cancelled',
      });
      const job = randomUUID();
      await deliver('reporting.record-courier-assigned', 'dispatch.courier-assigned.v2', job, {
        deliveryId: failedId,
        courierId: courier.accountId,
        vehicle: 'car',
        method: 'manual',
        previousCourierId: null,
      });
      for (const round of [1, 2]) {
        await deliver('reporting.record-offer-sent', 'dispatch.offer-sent.v1', randomUUID(), {
          jobId: job,
          deliveryId: openId,
          courierId: randomUUID(),
          round,
          expiresAt: Temporal.Now.instant().toString(),
        });
      }
      await deliver('reporting.record-job-exhausted', 'dispatch.job-exhausted.v1', job, {
        deliveryId: openId,
        rounds: 2,
      });
    });

    it("keeps each delivery's facts without the recipient, and the reason codes", async () => {
      const failed = await factOf(failedId);
      expect(failed).toMatchObject({
        status: 'DELIVERY_FAILED',
        seller_name: seller,
        failure_reason: 'wrong-address',
        courier_account_id: courier.accountId,
      });
      expect(failed!.picked_up_at).not.toBeNull();
      expect(failed!.failed_at).not.toBeNull();
      expect(await factOf(cancelledId)).toMatchObject({
        status: 'CANCELLED',
        cancel_reason: 'merchant-cancelled',
        temperature: 'chilled',
      });
      expect(await factOf(openId)).toMatchObject({ status: 'DISPATCHING', failure_reason: null });
      // Nothing of the recipient, nor the dispatcher's note, reaches reporting.
      const all = JSON.stringify([await factOf(failedId), await factOf(cancelledId)]);
      for (const secret of ['Recipient Person', '400 000 999', '12 Example St', 'Jane', '1234']) {
        expect(all).not.toContain(secret);
      }
      const { rows } = await sql.query(
        `SELECT * FROM reporting.dispatch_facts WHERE market_id = $1 AND delivery_id = ANY($2)`,
        [code, [failedId, openId]],
      );
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ delivery_id: failedId, assign_method: 'manual' }),
          expect.objectContaining({
            delivery_id: openId,
            offers_sent: 2,
            rounds: 2,
            exhausted: true,
          }),
        ]),
      );
    });

    it('handles each event once, and an older read never replaces a newer row', async () => {
      const before = await factOf(failedId);
      const eventId = randomUUID();
      await changed(failedId, eventId);
      await changed(failedId, eventId);
      expect(await factOf(failedId)).toEqual(before);
      const { rows } = await sql.query<{ n: string }>(
        `SELECT count(*) AS n FROM reporting.inbox WHERE event_id = $1 AND handler = $2`,
        [eventId, 'reporting.record-delivery-status'],
      );
      expect(rows[0]!.n).toBe('1');
    });

    it("waits for payouts' record of a delivered delivery's courier pay, then keeps it once", async () => {
      const payload = {
        deliveryId: openId,
        status: 'delivered',
        previousStatus: 'at-dropoff',
        courierId: courier.accountId,
        reason: null,
      };
      await expect(
        deliver('reporting.record-courier-cost', 'delivery.status-changed.v1', openId, payload),
      ).rejects.toThrow('report.cost-not-recorded');
      await sql.query(
        `INSERT INTO payouts.courier_deliveries (market_id, tenant_id, delivery_id, courier_id,
           engagement, vehicle, temperature, distance_metres, paid_waiting_minutes, breakdown,
           earning_amount, currency, delivered_at, recorded_at)
         VALUES ($1, $2, $3, $4, 'contractor', 'car', 'ambient', 3000, 0, '{}', 950, $5, now(), now())`,
        [code, market.tenantId, openId, courier.accountId, code === 'AU' ? 'AUD' : 'NZD'],
      );
      await deliver('reporting.record-courier-cost', 'delivery.status-changed.v1', openId, payload);
      await deliver('reporting.record-courier-cost', 'delivery.status-changed.v1', openId, payload);
      const { rows } = await sql.query(
        `SELECT amount FROM reporting.courier_costs WHERE market_id = $1 AND delivery_id = $2`,
        [code, openId],
      );
      expect(rows).toEqual([{ amount: '950' }]);
      // Any other status asks payouts nothing.
      await deliver('reporting.record-courier-cost', 'delivery.status-changed.v1', failedId, {
        ...payload,
        deliveryId: failedId,
        status: 'picked-up',
      });
    });

    it('answers the report to an admin with the key: figures only, in the Market zone', async () => {
      const answer = await get('/reporting/admin/report?range=7d', viewer.headers);
      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      const body = answer.body as {
        timezone: string;
        current: { booked: number; failed: number; cancelled: number; coldBookings: number };
        reasons: { failed: { reason: string; count: number }[]; cancelled: { reason: string }[] };
        sellers: { name: string; booked: number }[];
        dispatch: { outcomes: { outcome: string; count: number }[] };
        series: unknown[];
        byHour: number[];
      };
      expect(body.timezone).toBe(code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland');
      expect(body.current.booked).toBeGreaterThanOrEqual(3);
      expect(body.current.failed).toBeGreaterThanOrEqual(1);
      expect(body.current.cancelled).toBeGreaterThanOrEqual(1);
      expect(body.current.coldBookings).toBeGreaterThanOrEqual(1);
      expect(body.reasons.failed.map((r) => r.reason)).toContain('wrong-address');
      expect(body.reasons.cancelled.map((r) => r.reason)).toContain('merchant-cancelled');
      expect(body.sellers.find((s) => s.name === seller)?.booked ?? 0).toBeLessThanOrEqual(3);
      expect(
        body.dispatch.outcomes.find((o) => o.outcome === 'no-courier')!.count,
      ).toBeGreaterThanOrEqual(1);
      expect(body.byHour).toHaveLength(24);
      expect(JSON.stringify(body)).not.toContain('Recipient Person');
    });

    it('answers only the parts a page names, and refuses a bad sections list', async () => {
      const answer = await get(
        '/reporting/admin/report?range=7d&sections=reasons,dispatch',
        viewer.headers,
      );
      expect(answer.status).toBe(200);
      const body = answer.body as Record<string, unknown> & { current: { booked: number } };
      expect(body.current.booked).toBeGreaterThanOrEqual(3);
      expect(Object.keys(body)).toEqual(expect.arrayContaining(['reasons', 'dispatch', 'period']));
      for (const left of ['series', 'byHour', 'areas', 'sellers', 'couriers']) {
        expect(body).not.toHaveProperty(left);
      }
      for (const [sections, code] of [
        ['nope', 'enum'],
        ['reasons,,areas', 'required'],
        ['areas,areas', 'duplicate'],
      ] as const) {
        const refused = await get(
          `/reporting/admin/report?range=7d&sections=${sections}`,
          viewer.headers,
        );
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({ details: { fields: [{ path: 'sections', code }] } });
      }
    });

    it('answers the daily lines for the CSV, and a custom period of local days', async () => {
      const today = Temporal.Now.instant()
        .toZonedDateTimeISO(code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland')
        .toPlainDate();
      const from = today.subtract({ days: 2 }).toString();
      const daily = await get(
        `/reporting/admin/report/daily?range=custom&from=${from}&to=${today.toString()}`,
      );
      expect(daily.status).toBe(200);
      const lines = (daily.body as { lines: { day: string; booked: number }[] }).lines;
      expect(lines.some((line) => line.day === today.toString() && line.booked >= 1)).toBe(true);
    });

    it('answers money figures only to a holder of the money key (operator, not dispatcher)', async () => {
      const operator = await new TestActors(app, code).admin(panelHeaders(code).origin, 'operator');
      const hidden = await get('/reporting/admin/report?range=7d', viewer.headers);
      expect(hidden.status).toBe(200);
      const plain = hidden.body as {
        money: boolean;
        current: { booked: number; feesMinor: number | null; courierCostMinor: number | null };
        sellers: { feesMinor: number | null }[];
      };
      expect(plain.money).toBe(false);
      expect(plain.current.booked).toBeGreaterThanOrEqual(3);
      expect(plain.current.feesMinor).toBeNull();
      expect(plain.current.courierCostMinor).toBeNull();
      expect(plain.sellers.every((row) => row.feesMinor === null)).toBe(true);
      const refused = await get('/reporting/admin/report?range=7d&money=include', viewer.headers);
      expect(refused.status).toBe(403);
      const refusedCsv = await get(
        '/reporting/admin/report/daily?range=7d&money=include',
        viewer.headers,
      );
      expect(refusedCsv.status).toBe(403);
      const dailyPlain = await get('/reporting/admin/report/daily?range=7d', viewer.headers);
      const lines = (dailyPlain.body as { lines: { feesMinor: number | null }[] }).lines;
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.every((line) => line.feesMinor === null)).toBe(true);

      const shown = await get('/reporting/admin/report?range=7d&money=include', operator.headers);
      expect(shown.status).toBe(200);
      const full = shown.body as { money: boolean; current: { feesMinor: number | null } };
      expect(full.money).toBe(true);
      expect(full.current.feesMinor).toBeGreaterThan(0);
    });

    it('refuses a bad period, and callers without the keys', async () => {
      expect((await get('/reporting/admin/report?range=year')).status).toBe(400);
      expect((await get('/reporting/admin/report?range=custom&from=2026-01-01')).status).toBe(400);
      expect(
        (await get('/reporting/admin/report?range=custom&from=2026-02-30&to=2026-03-01')).status,
      ).toBe(400);
      // A year ending yesterday: inside the look-back, longer than a custom period may be.
      const yesterday = Temporal.Now.plainDateISO().subtract({ days: 1 });
      const tooLong = await get(
        `/reporting/admin/report?range=custom&from=${yesterday.subtract({ days: 364 }).toString()}&to=${yesterday.toString()}`,
      );
      expect(tooLong.status).toBe(400);
      expect(tooLong.body).toMatchObject({ code: 'report.period-too-long' });
      const asCourier = await get('/reporting/admin/report', courier.headers);
      expect([401, 403]).toContain(asCourier.status);
      const anonymous = await http().get('/reporting/admin/report').set({ 'x-market-id': code });
      expect([401, 403]).toContain(anonymous.status);
    });
  });
});
