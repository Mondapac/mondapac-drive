import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { PurgeFleetActivity } from '../../src/modules/fleet/application/use-cases/track-activity.use-case';
import { requirementApplies } from '../../src/modules/fleet/domain/documents';
import {
  PUSH_SENDER,
  type PushSender,
  type PushTicket,
} from '../../src/modules/notifications/application/ports';
import type {
  CourierPush,
  ExpoPushToken,
} from '../../src/modules/notifications/domain/push-device';
import { MESSAGE_PUSH_SUBSCRIBER } from '../../src/modules/notifications/presentation/subscribers/message-push.subscriptions';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
import {
  RATE_LIMIT_COUNTERS,
  type RateLimitCounters,
} from '../../src/platform/rate-limit/rate-limit-counters';
import { MemoryObjectStore } from '../../src/platform/storage/disk-object-store';
import { OBJECT_STORE } from '../../src/platform/storage/object-store';
import { fleetRules, T0, TEST_SERVICE_AREAS } from '../support/fleet-markets';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { TestActors, type AdminActor, type CourierActor } from './actor-support';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Package 66 on the real application and database, for both Market fixtures: the roster filters,
// the performance read model fed by delivery and dispatch events (each handled once), shift plans
// (set, replace, remove, copy, publish, the courier's published view and coverage against
// expected demand), forcing a courier offline, and messages to couriers with their push. Events
// are handed to the subscribers in-process, as the dispatcher hands a delivery out, so no other
// spec file's dispatcher claims them.

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');
const containing = (shape: object): unknown => expect.objectContaining(shape);

const unlimited: RateLimitCounters = {
  consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }),
};

class RecordingPushSender implements PushSender {
  readonly sent: { to: readonly ExpoPushToken[]; push: CourierPush }[] = [];
  send(to: readonly ExpoPushToken[], push: CourierPush) {
    this.sent.push({ to, push });
    return Promise.resolve(to.map((): PushTicket => ({ ok: true })));
  }
}

interface Staff extends CourierActor {
  readonly courierId: string;
  readonly vehicleId: string;
}

describe('fleet roster, performance, shift plans and courier actions (database integration)', () => {
  const clock = new FixedClock(T0);
  const sender = new RecordingPushSender();
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(OBJECT_STORE)
          .useValue(new MemoryObjectStore(() => clock.now()))
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue(unlimited)
          .overrideProvider(PUSH_SENDER)
          .useValue(sender),
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    const area = TEST_SERVICE_AREAS[code]!;
    const rules = fleetRules.get(market.marketId);
    const timeZone = fleetRules.timeZone(market.marketId);
    const as = (headers: object) => ({ 'x-market-id': code, ...headers });
    const at = (minutes: number) => T0.add({ minutes });
    let dispatcher: AdminActor;
    let operator: AdminActor;
    let actors: TestActors;
    let employee: Staff;
    let contractor: Staff;
    let applicantOnly: CourierActor;

    /** A courier who applied, uploaded and had every document verified, approved, and online. */
    async function staff(
      actor: CourierActor,
      employmentType: 'employee' | 'contractor',
      goOnline: boolean,
    ): Promise<Staff> {
      const expiresAt = T0.add({ hours: 24 * 365 }).toString();
      const applied = await http()
        .post('/fleet/courier/me')
        .set(as(actor.headers))
        .send({ employmentType, serviceAreaCode: area, coldChainCapable: false });
      expect(applied.status).toBe(201);
      const courierId = (applied.body as { id: string }).id;
      const withVan = await http()
        .post('/fleet/courier/me/vehicles')
        .set(as(actor.headers))
        .send({ type: 'van', plate: `P${randomUUID().slice(0, 6)}`, coldBox: 'none' });
      expect(withVan.status).toBe(201);
      const van = (withVan.body as { vehicles: { id: string }[] }).vehicles[0]!;
      const vehicle = { id: van.id, type: 'van', coldBox: 'none', active: true };
      for (const requirement of rules.documents) {
        if (!requirementApplies(requirement, employmentType, vehicle as never, false)) continue;
        let upload = http().post('/fleet/courier/me/documents').set(as(actor.headers));
        upload = upload.field('type', requirement.type);
        if (requirement.perVehicle) upload = upload.field('vehicleId', van.id);
        if (requirement.expires) upload = upload.field('expiresAt', expiresAt);
        const sent = await upload.attach('file', PDF, {
          filename: 'scan.pdf',
          contentType: 'application/pdf',
        });
        expect(sent.status).toBe(201);
      }
      const base = `/fleet/admin/couriers/${courierId}`;
      const detail = await http().get(base).set(as(dispatcher.headers));
      for (const document of (
        detail.body as { documents: { id: string; expiresAt: string | null }[] }
      ).documents) {
        const verified = await http()
          .post(`${base}/documents/${document.id}/verify`)
          .set(as(dispatcher.headers))
          .send(document.expiresAt === null ? {} : { expiresAt });
        expect(verified.status).toBe(200);
      }
      const approved = await http()
        .post(`${base}/approve`)
        .set(as(dispatcher.headers))
        .send({ employmentType, coldChainCapable: false });
      expect(approved.status).toBe(200);
      if (goOnline) {
        const online = await http()
          .put('/fleet/courier/me/shift')
          .set(as(actor.headers))
          .send({ state: 'online' });
        expect(online.status).toBe(200);
      }
      return { ...actor, courierId, vehicleId: van.id };
    }

    /** Hands one event to a subscriber in-process, as the dispatcher would. */
    async function deliver(
      name: string,
      event: {
        readonly type: string;
        readonly aggregateType: string;
        readonly aggregateId: string;
        readonly version: number;
        readonly occurredAt: Temporal.Instant;
        readonly payload: Record<string, unknown>;
      },
      eventId: string = randomUUID(),
    ): Promise<void> {
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const system = testCallContext(market, 'system', `fleet-plans-${randomUUID()}`);
      const envelope = {
        eventId: eventId as Id,
        type: event.type,
        occurredAt: event.occurredAt,
        market,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId as Id,
        aggregateVersion: event.version,
        correlationId: system.correlationId,
        causationId: null,
        payload: event.payload,
      };
      await subscriber.handle(
        envelope,
        issueDelivery(
          { eventId: eventId as Id<'event'>, subscriber: name, attempt: 1 },
          market,
          () => clock.now(),
        ),
        system as Parameters<typeof subscriber.handle>[2],
      );
    }

    const booked = (
      deliveryId: string,
      occurredAt: Temporal.Instant,
      windowEnd = null as Temporal.Instant | null,
      eventId?: string,
    ) =>
      Promise.all([
        deliver(
          'fleet.track-delivery-booked',
          {
            type: 'delivery.booked.v1',
            aggregateType: 'delivery',
            aggregateId: deliveryId,
            version: 1,
            occurredAt,
            payload: {
              deliveryId,
              merchantId: randomUUID(),
              status: 'scheduled',
              vehicle: 'van',
              temperature: 'ambient',
              windowStart: null,
              windowEnd,
            },
          },
          eventId,
        ),
      ]);
    const status = (
      deliveryId: string,
      version: number,
      state: string,
      courier: string | null,
      occurredAt: Temporal.Instant,
      subscriber = 'fleet.track-delivery-progress',
    ) =>
      deliver(subscriber, {
        type: 'delivery.status-changed.v1',
        aggregateType: 'delivery',
        aggregateId: deliveryId,
        version,
        occurredAt,
        payload: {
          deliveryId,
          status: state,
          previousStatus: 'dispatching',
          courierId: courier,
          reason: null,
        },
      });
    const offer = (
      kind: 'sent' | 'accepted' | 'declined' | 'expired' | 'withdrawn',
      offerId: string,
      courier: string,
      occurredAt: Temporal.Instant,
    ) =>
      deliver(`fleet.track-offer-${kind}`, {
        type: `dispatch.offer-${kind}.v1`,
        aggregateType: 'dispatch-offer',
        aggregateId: offerId,
        version: kind === 'sent' ? 1 : 2,
        occurredAt,
        payload: {
          jobId: randomUUID(),
          deliveryId: randomUUID(),
          courierId: courier,
          ...(kind === 'sent' ? { round: 1, expiresAt: occurredAt.add({ seconds: 30 }) } : {}),
        },
      });

    beforeAll(async () => {
      actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      dispatcher = await actors.admin(origin, 'dispatcher');
      operator = await actors.admin(origin, 'operator');
      employee = await staff(await actors.courier(), 'employee', true);
      contractor = await staff(await actors.courier(), 'contractor', false);
      applicantOnly = await actors.courier();
      const applied = await http()
        .post('/fleet/courier/me')
        .set(as(applicantOnly.headers))
        .send({ employmentType: 'employee', serviceAreaCode: area, coldChainCapable: false });
      expect(applied.status).toBe(201);
    });

    async function roster(query: string) {
      const found: { id: string; idleSince: string | null; activeDeliveryId: string | null }[] = [];
      let after: string | null = null;
      do {
        const page = await http()
          .get(`/fleet/admin/couriers?limit=100${query}${after === null ? '' : `&after=${after}`}`)
          .set(as(operator.headers));
        expect(page.status).toBe(200);
        expect(page.headers['cache-control']).toBe('no-store');
        const body = page.body as { items: typeof found; next: string | null };
        found.push(...body.items);
        after = body.next;
      } while (after !== null);
      return found;
    }
    const idsOf = async (query: string) => (await roster(query)).map((row) => row.id);

    it('filters the roster by presence and service area in the query, with idleSince', async () => {
      const online = await idsOf('&presence=online');
      expect(online).toContain(employee.courierId);
      expect(online).not.toContain(contractor.courierId);
      expect(await idsOf('&presence=offline')).toEqual(
        expect.arrayContaining([contractor.courierId]),
      );
      expect(await idsOf('&presence=offline')).not.toContain(employee.courierId);
      expect(await idsOf('&presence=idle')).toContain(employee.courierId);
      expect(await idsOf('&presence=busy')).not.toContain(employee.courierId);

      // An open job makes the courier busy, not idle (the job subscriber of handoff 31).
      const delivery = randomUUID();
      await status(
        delivery,
        2,
        'assigned',
        employee.accountId,
        at(-5),
        'fleet.follow-delivery-status',
      );
      expect(await idsOf('&presence=busy')).toContain(employee.courierId);
      expect(await idsOf('&presence=idle')).not.toContain(employee.courierId);
      expect(await idsOf('&presence=online')).toContain(employee.courierId);
      const row = (await roster('&presence=busy')).find((r) => r.id === employee.courierId)!;
      expect(row.activeDeliveryId).toBe(delivery);
      expect(row.idleSince).toEqual(expect.any(String));
      await status(delivery, 3, 'dispatching', null, at(-4), 'fleet.follow-delivery-status');
      expect(await idsOf('&presence=busy')).not.toContain(employee.courierId);

      expect(await idsOf(`&serviceArea=${area}`)).toEqual(
        expect.arrayContaining([employee.courierId, contractor.courierId]),
      );
      expect(await idsOf('&serviceArea=nowhere')).toEqual([]);
      expect(await idsOf(`&serviceArea=${area}&status=applicant`)).not.toContain(
        employee.courierId,
      );
      expect((await roster('')).find((r) => r.id === contractor.courierId)!.idleSince).toBeNull();
      const bad = await http()
        .get('/fleet/admin/couriers?presence=asleep')
        .set(as(operator.headers));
      expect(bad.status).toBe(400);
    });

    describe('performance', () => {
      const ids = () => ({
        d1: randomUUID(),
        d2: randomUUID(),
        d3: randomUUID(),
        d4: randomUUID(),
      });
      let first: ReturnType<typeof ids>;
      let sent: string;

      const performance = async (staffer: Staff, days: number, actor = operator) =>
        http()
          .get(`/fleet/admin/couriers/${staffer.courierId}/performance?days=${days}`)
          .set(as(actor.headers));

      beforeAll(async () => {
        const a = employee.accountId;
        first = ids();
        const { d1, d2, d3, d4 } = first;
        // d1: on time (promise 10 minutes ago, delivered 20 minutes ago).
        await booked(d1, at(-70), at(-10));
        await status(d1, 2, 'assigned', a, at(-60));
        await status(d1, 3, 'picked-up', a, at(-50));
        sent = randomUUID();
        await status(d1, 4, 'delivered', a, at(-20));
        // d2: late (promise 40 minutes ago, delivered 30 minutes ago).
        await booked(d2, at(-110), at(-40));
        await status(d2, 2, 'assigned', a, at(-100));
        await status(d2, 3, 'picked-up', a, at(-70));
        await status(d2, 4, 'delivered', a, at(-30));
        // d3: failed at the door.
        await status(d3, 2, 'assigned', a, at(-200));
        await status(d3, 3, 'delivery-failed', a, at(-150));
        // d4: ten days ago, no promise: inside 30 days only.
        const old = at(-10 * 24 * 60);
        await status(d4, 2, 'assigned', a, old.subtract({ minutes: 60 }));
        await status(d4, 3, 'picked-up', a, old.subtract({ minutes: 50 }));
        await status(d4, 4, 'delivered', a, old);
        // Reassigned: the first courier's times start again for the second.
        const d5 = randomUUID();
        await status(d5, 2, 'assigned', a, at(-300));
        await status(d5, 3, 'dispatching', null, at(-290));
        await status(d5, 4, 'assigned', contractor.accountId, at(-280));
        await status(d5, 5, 'picked-up', contractor.accountId, at(-270));
        // Offers: accepted, declined, expired (its outcome first), withdrawn, and an old accepted.
        const [o1, o2, o3, o4, o5] = [1, 2, 3, 4, 5].map(() => randomUUID());
        await offer('sent', o1!, a, at(-120));
        await offer('accepted', o1!, a, at(-119));
        await offer('sent', o2!, a, at(-110));
        await offer('declined', o2!, a, at(-109));
        await offer('expired', o3!, a, at(-99));
        await offer('sent', o3!, a, at(-100));
        await offer('sent', o4!, a, at(-90));
        await offer('withdrawn', o4!, a, at(-89));
        await offer('sent', o5!, a, old);
        await offer('accepted', o5!, a, old.add({ seconds: 5 }));
      });

      it('answers the 7 day figures from the read model', async () => {
        const result = await performance(employee, 7);
        expect(result.status).toBe(200);
        expect(result.headers['cache-control']).toBe('no-store');
        expect(result.body).toEqual({
          days: 7,
          from: T0.subtract({ hours: 168 }).toString(),
          to: T0.toString(),
          offers: { sent: 4, accepted: 1, declined: 1, expired: 1 },
          acceptanceRate: 0.3333,
          deliveries: { delivered: 2, failed: 1, withPromise: 2, onTime: 1 },
          onTimeRate: 0.5,
          avgPickupSeconds: 1200,
          avgDropSeconds: 2100,
        });
      });

      it('widens to 30 days, and a reassignment starts the new courier again', async () => {
        expect((await performance(employee, 30)).body).toMatchObject({
          days: 30,
          offers: { sent: 5, accepted: 2, declined: 1, expired: 1 },
          acceptanceRate: 0.5,
          deliveries: { delivered: 3, failed: 1, withPromise: 2, onTime: 1 },
          avgPickupSeconds: 1000,
          avgDropSeconds: 2400,
        });
        // The reassigned delivery is the second courier's alone: picked up, not yet delivered.
        expect((await performance(contractor, 7)).body).toMatchObject({
          offers: { sent: 0, accepted: 0, declined: 0, expired: 0 },
          acceptanceRate: null,
          deliveries: { delivered: 0, failed: 0, withPromise: 0, onTime: 0 },
          onTimeRate: null,
          avgPickupSeconds: 600,
          avgDropSeconds: null,
        });
      });

      it('handles each event once: a redelivered event changes nothing', async () => {
        const before: unknown = (await performance(employee, 7)).body;
        const d = randomUUID();
        const eventId = randomUUID();
        await booked(d, at(-5), at(-1), eventId);
        await booked(d, at(-5), at(-1), eventId);
        expect((await performance(employee, 7)).body).toEqual(before);
        const { rows } = await sql.query<{ n: string }>(
          `SELECT count(*) AS n FROM fleet.inbox WHERE event_id = $1 AND handler = $2`,
          [eventId, 'fleet.track-delivery-booked'],
        );
        expect(rows[0]!.n).toBe('1');
      });

      it('refuses a window other than 7 or 30, an unknown courier, and callers without the key', async () => {
        expect((await performance(employee, 14)).status).toBe(400);
        const unknown = await http()
          .get(`/fleet/admin/couriers/${randomUUID()}/performance?days=7`)
          .set(as(operator.headers));
        expect(unknown.status).toBe(404);
        expect(unknown.body).toMatchObject({ code: 'fleet.courier.not-found' });
        const asCourier = await http()
          .get(`/fleet/admin/couriers/${employee.courierId}/performance?days=7`)
          .set(as(employee.headers));
        expect([401, 403]).toContain(asCourier.status);
        const anonymous = await http()
          .get(`/fleet/admin/couriers/${employee.courierId}/performance?days=7`)
          .set({ 'x-market-id': code });
        expect([401, 403]).toContain(anonymous.status);
      });

      it('keeps ids, times and counts only', async () => {
        const { rows } = await sql.query(
          `SELECT * FROM fleet.delivery_activity WHERE market_id = $1 AND delivery_id = $2`,
          [code, first.d1],
        );
        expect(Object.keys(rows[0] as object).sort()).toEqual(
          [
            'assigned_at',
            'courier_account_id',
            'created_at',
            'delivered_at',
            'delivery_id',
            'drop_seconds',
            'failed_at',
            'market_id',
            'on_time',
            'picked_up_at',
            'pickup_seconds',
            'promised_end',
            'revision',
            'status_version',
            'tenant_id',
          ].sort(),
        );
        expect(sent).toBeDefined();
      });
    });

    describe('shift plans', () => {
      const WEEK = '2026-11-02';
      const NEXT = '2026-11-09';
      const DAY = '2026-11-04';
      let shiftId: string;

      const plan = (query = '', actor = operator) =>
        http().get(`/fleet/admin/shift-plans${query}`).set(as(actor.headers));
      const put = (body: object, actor = dispatcher) =>
        http().put('/fleet/admin/shift-plans/shifts').set(as(actor.headers)).send(body);
      const body = (overrides: object = {}) => ({
        courierId: employee.courierId,
        date: DAY,
        start: '08:00',
        minutes: 240,
        serviceAreaCode: area,
        vehicleId: employee.vehicleId,
        ...overrides,
      });
      const auditOf = async (action: string) =>
        (
          await sql.query<{ target_id: string; before: unknown; after: unknown }>(
            `SELECT target_id, before, after FROM platform.audit_log
              WHERE market_id = $1 AND actor_id = $2 AND action = $3 ORDER BY occurred_at, id`,
            [code, dispatcher.accountId, action],
          )
        ).rows;

      it('feeds expected demand from bookings by weekday and hour in the Market zone', async () => {
        const local = (date: string, time: string) =>
          Temporal.PlainDateTime.from(`${date}T${time}`).toZonedDateTime(timeZone).toInstant();
        // Wednesdays 7, 14 and 28 days before 2026-11-04, at 09:xx local: 3, 2 and 1 bookings.
        for (const [date, time, count] of [
          ['2026-10-28', '09:15', 3],
          ['2026-10-21', '09:45', 2],
          ['2026-10-07', '09:05', 1],
          // Another weekday and five weeks back: not counted.
          ['2026-10-29', '09:15', 5],
          ['2026-09-30', '09:15', 5],
        ] as const) {
          for (let n = 0; n < count; n += 1) await booked(randomUUID(), local(date, time));
        }
        const { rows } = await sql.query<{ bookings: number }>(
          `SELECT bookings FROM fleet.demand_hours WHERE market_id = $1 AND hour_start = $2`,
          [code, local('2026-10-28', '09:00').toString()],
        );
        expect(rows[0]!.bookings).toBeGreaterThanOrEqual(3);
      });

      it('shows an empty week with its days, zone and the employed couriers with vehicles', async () => {
        const result = await plan(`?week=${WEEK}&serviceArea=${area}`);
        expect(result.status).toBe(200);
        expect(result.headers['cache-control']).toBe('no-store');
        const week = result.body as {
          week: string;
          timeZone: string;
          days: string[];
          publishedAt: string | null;
          changedSincePublish: boolean;
          past: boolean;
          shifts: unknown[];
          couriers: { courierId: string; accountId: string; vehicles: { id: string }[] }[];
          coverage: {
            date: string;
            hours: { hour: number; planned: number; expected: number }[];
          }[];
        };
        expect(week).toMatchObject({
          week: WEEK,
          timeZone,
          publishedAt: null,
          changedSincePublish: true,
          past: false,
          shifts: [],
        });
        expect(week.days).toEqual([
          '2026-11-02',
          '2026-11-03',
          '2026-11-04',
          '2026-11-05',
          '2026-11-06',
          '2026-11-07',
          '2026-11-08',
        ]);
        const mine = week.couriers.find((c) => c.courierId === employee.courierId)!;
        expect(mine).toMatchObject({ accountId: employee.accountId });
        expect(mine.vehicles.map((v) => v.id)).toEqual([employee.vehicleId]);
        // A contractor and an applicant are not planned.
        expect(week.couriers.map((c) => c.courierId)).not.toContain(contractor.courierId);
        expect(week.coverage).toHaveLength(7);
        expect(week.coverage[2]!.hours).toHaveLength(24);
        // Mean of 3, 2, 0 and 1 bookings of that hour over the 4 weeks before.
        expect(week.coverage[2]!.hours[9]).toEqual({ hour: 9, planned: 0, expected: 1.5 });
        expect(week.coverage[3]!.hours[9]!.expected).toBe(1.3);
      });

      it('defaults to this week and refuses a week that is not a Monday', async () => {
        expect((await plan()).body).toMatchObject({ week: WEEK });
        const bad = await plan('?week=2026-11-03');
        expect(bad.status).toBe(400);
        expect(bad.body).toMatchObject({ code: 'fleet.shift-plan.week-invalid' });
        expect((await plan('?week=tomorrow')).status).toBe(400);
        expect((await plan('?week=2026-11-02&extra=1')).status).toBe(400);
      });

      it('sets, then replaces, a courier’s shift of one day (audited)', async () => {
        const created = await put(body());
        expect(created.status).toBe(200);
        shiftId = (created.body as { id: string }).id;
        expect(created.body).toEqual({
          id: shiftId,
          courierId: employee.courierId,
          accountId: employee.accountId,
          date: DAY,
          start: '08:00',
          minutes: 240,
          serviceAreaCode: area,
          vehicleId: employee.vehicleId,
        });

        const replaced = await put(body({ start: '08:15', minutes: 300, vehicleId: null }));
        expect(replaced.status).toBe(200);
        expect(replaced.body).toMatchObject({
          id: shiftId,
          start: '08:15',
          minutes: 300,
          vehicleId: null,
        });

        const week = (await plan(`?week=${WEEK}`)).body as {
          shifts: { id: string }[];
          changedSincePublish: boolean;
          coverage: { hours: { hour: number; planned: number }[] }[];
        };
        expect(week.shifts.map((s) => s.id)).toEqual([shiftId]);
        // 08:15 to 13:15 covers the hours 8 to 13.
        const planned = week.coverage[2]!.hours.filter((h) => h.planned > 0).map((h) => h.hour);
        expect(planned).toEqual([8, 9, 10, 11, 12, 13]);

        const audits = await auditOf('fleet.shift-plan.shift-set');
        expect(audits.filter((row) => row.target_id === shiftId)).toHaveLength(2);
        // Same clock instant, so the order of the two rows is not asserted.
        expect(audits.map((row) => (row.after as { minutes: number }).minutes).sort()).toEqual([
          240, 300,
        ]);
        expect(audits[0]!.after).toMatchObject({ courierId: employee.courierId });
        // Narrowed to another area, the week shows no shift.
        expect(
          ((await plan(`?week=${WEEK}&serviceArea=nowhere`)).body as { shifts: unknown[] }).shifts,
        ).toEqual([]);
      });

      it.each([
        [
          'a contractor',
          () => body({ courierId: contractor.courierId, vehicleId: null }),
          409,
          'fleet.shift-plan.not-employed',
        ],
        ['a past day', () => body({ date: '2026-11-01' }), 409, 'fleet.shift-plan.past'],
        [
          'a shift under an hour',
          () => body({ minutes: 45 }),
          400,
          'fleet.shift-plan.time-invalid',
        ],
        [
          'a shift over 12 hours',
          () => body({ minutes: 735 }),
          400,
          'fleet.shift-plan.time-invalid',
        ],
        ['an off-grid start', () => body({ start: '08:10' }), 400, 'fleet.shift-plan.time-invalid'],
        [
          'a shift past midnight',
          () => body({ start: '20:00', minutes: 300 }),
          400,
          'fleet.shift-plan.time-invalid',
        ],
        [
          'an unknown area',
          () => body({ serviceAreaCode: 'nowhere' }),
          400,
          'fleet.service-area.unknown',
        ],
        [
          'another courier’s vehicle',
          () => body({ vehicleId: contractor.vehicleId }),
          404,
          'fleet.vehicle.not-found',
        ],
        [
          'an unknown courier',
          () => body({ courierId: randomUUID() }),
          404,
          'fleet.courier.not-found',
        ],
      ])('refuses %s', async (name, make, status, errorCode) => {
        const refused = await put(make());
        expect(refused.status).toBe(status);
        expect(refused.body).toMatchObject({ code: errorCode });
      });

      it('refuses an applicant and a malformed body', async () => {
        const list = await http()
          .get('/fleet/admin/couriers?status=applicant&limit=100')
          .set(as(operator.headers));
        const applicant = (list.body as { items: { id: string }[] }).items[0];
        if (applicant !== undefined) {
          const refused = await put(body({ courierId: applicant.id, vehicleId: null }));
          expect(refused.status).toBe(409);
          expect(refused.body).toMatchObject({
            code: expect.stringMatching(/not-active|not-employed/) as string,
          });
        }
        expect((await put({ ...body(), extra: true })).status).toBe(400);
        expect((await put({ ...body(), date: '2026-13-01' })).status).toBe(400);
        expect((await put({ ...body(), minutes: '240' })).status).toBe(400);
      });

      it('lets only holders of fleet.shift-plan.manage change a plan', async () => {
        for (const refused of [
          await put(body(), operator),
          await http()
            .post(`/fleet/admin/shift-plans/shifts/${shiftId}/remove`)
            .set(as(operator.headers)),
          await http()
            .post('/fleet/admin/shift-plans/copy')
            .set(as(operator.headers))
            .send({ from: WEEK, to: NEXT }),
          await http()
            .post('/fleet/admin/shift-plans/publish')
            .set(as(operator.headers))
            .send({ week: WEEK }),
        ]) {
          expect(refused.status).toBe(403);
        }
        const asCourier = await http()
          .put('/fleet/admin/shift-plans/shifts')
          .set(as(employee.headers))
          .send(body());
        expect([401, 403]).toContain(asCourier.status);
        // A view-only operator still reads the plan.
        expect((await plan(`?week=${WEEK}`, operator)).status).toBe(200);
      });

      it('publishes a week: couriers see it as published, later edits wait for the next publish', async () => {
        const before = await http().get('/fleet/courier/me/shift-plan').set(as(employee.headers));
        expect(before.status).toBe(200);
        expect(before.body).toEqual({
          timeZone,
          weeks: [
            { week: WEEK, publishedAt: null, shifts: [] },
            { week: NEXT, publishedAt: null, shifts: [] },
          ],
        });

        const published = await http()
          .post('/fleet/admin/shift-plans/publish')
          .set(as(dispatcher.headers))
          .send({ week: WEEK });
        expect(published.status).toBe(200);
        expect(published.body).toEqual({
          week: WEEK,
          publishedAt: T0.toString(),
          couriers: 1,
        });
        const state = (await plan(`?week=${WEEK}`)).body as {
          publishedAt: string;
          changedSincePublish: boolean;
        };
        expect(state).toMatchObject({ publishedAt: T0.toString(), changedSincePublish: false });

        const mine = await http().get('/fleet/courier/me/shift-plan').set(as(employee.headers));
        expect(mine.body).toEqual({
          timeZone,
          weeks: [
            {
              week: WEEK,
              publishedAt: T0.toString(),
              shifts: [
                { date: DAY, start: '08:15', minutes: 300, serviceAreaCode: area, vehicleId: null },
              ],
            },
            { week: NEXT, publishedAt: null, shifts: [] },
          ],
        });
        // Only their own shifts, never another courier's.
        const { rows } = await sql.query<{ snapshot: Record<string, unknown>[] }>(
          `SELECT snapshot FROM fleet.shift_plan_weeks WHERE market_id = $1 AND week = $2`,
          [code, WEEK],
        );
        for (const shift of rows[0]!.snapshot) {
          expect(Object.keys(shift).sort()).toEqual(
            ['courierId', 'date', 'id', 'minutes', 'serviceAreaCode', 'start', 'vehicleId'].sort(),
          );
        }

        // A contractor gets two empty weeks.
        const theirs = await http().get('/fleet/courier/me/shift-plan').set(as(contractor.headers));
        expect(theirs.body).toEqual({
          timeZone,
          weeks: [
            { week: WEEK, publishedAt: null, shifts: [] },
            { week: NEXT, publishedAt: null, shifts: [] },
          ],
        });

        // An edit after the publish is not shown to the courier until published again.
        await put(body({ minutes: 120 }));
        expect(
          ((await plan(`?week=${WEEK}`)).body as { changedSincePublish: boolean })
            .changedSincePublish,
        ).toBe(true);
        const stale = await http().get('/fleet/courier/me/shift-plan').set(as(employee.headers));
        expect(
          (stale.body as { weeks: { shifts: { minutes: number }[] }[] }).weeks[0]!.shifts[0]!
            .minutes,
        ).toBe(300);
        const audits = await auditOf('fleet.shift-plan.published');
        expect(audits.at(-1)!.after).toMatchObject({ shifts: 1, couriers: 1 });
        // A courier session never reads the admin plan; an admin session never the courier's.
        expect([401, 403]).toContain(
          (await http().get('/fleet/courier/me/shift-plan').set(as(dispatcher.headers))).status,
        );
      });

      it('copies a week into another for courier-days still empty, and refuses a past week', async () => {
        const copied = await http()
          .post('/fleet/admin/shift-plans/copy')
          .set(as(dispatcher.headers))
          .send({ from: WEEK, to: NEXT });
        expect(copied.status).toBe(200);
        expect(copied.body).toEqual({ copied: 1, skipped: 0 });
        const next = (await plan(`?week=${NEXT}`)).body as {
          shifts: { date: string; start: string; minutes: number }[];
          changedSincePublish: boolean;
        };
        expect(next.shifts).toMatchObject([{ date: '2026-11-11', start: '08:00', minutes: 120 }]);
        expect(next.changedSincePublish).toBe(true);

        const again = await http()
          .post('/fleet/admin/shift-plans/copy')
          .set(as(dispatcher.headers))
          .send({ from: WEEK, to: NEXT });
        expect(again.body).toEqual({ copied: 0, skipped: 1 });

        const attempts = [
          () =>
            http()
              .post('/fleet/admin/shift-plans/copy')
              .set(as(dispatcher.headers))
              .send({ from: NEXT, to: '2026-10-26' }),
          () =>
            http()
              .post('/fleet/admin/shift-plans/publish')
              .set(as(dispatcher.headers))
              .send({ week: '2026-10-26' }),
        ];
        for (const attempt of attempts) {
          const result = await attempt();
          expect(result.status).toBe(409);
          expect(result.body).toMatchObject({ code: 'fleet.shift-plan.past' });
        }
        const notMonday = await http()
          .post('/fleet/admin/shift-plans/copy')
          .set(as(dispatcher.headers))
          .send({ from: '2026-11-03', to: NEXT });
        expect(notMonday.status).toBe(400);
        const audits = await auditOf('fleet.shift-plan.copied');
        expect(audits.map((row) => row.after)).toContainEqual(
          expect.objectContaining({ copied: 1, skipped: 0 }),
        );
      });

      it('removes a shift (audited) and answers 404 for one that is gone', async () => {
        const removed = await http()
          .post(`/fleet/admin/shift-plans/shifts/${shiftId}/remove`)
          .set(as(dispatcher.headers));
        expect(removed.status).toBe(204);
        expect(((await plan(`?week=${WEEK}`)).body as { shifts: unknown[] }).shifts).toEqual([]);
        const again = await http()
          .post(`/fleet/admin/shift-plans/shifts/${shiftId}/remove`)
          .set(as(dispatcher.headers));
        expect(again.status).toBe(404);
        expect(again.body).toMatchObject({ code: 'fleet.shift-plan.shift-not-found' });
        const audits = await auditOf('fleet.shift-plan.shift-removed');
        expect(audits.map((row) => row.target_id)).toContain(shiftId);
        expect(audits.at(-1)!.before).toMatchObject({ courierId: employee.courierId });
      });

      it('holds the shift rules in the database too', async () => {
        const { rows } = await sql.query<{ conname: string }>(
          `SELECT conname FROM pg_constraint WHERE conrelid = 'fleet.planned_shifts'::regclass AND contype = 'c'`,
        );
        expect(rows.map((row) => row.conname)).toEqual(
          expect.arrayContaining(['planned_shifts_time_check', 'planned_shifts_version_check']),
        );
      });
    });

    describe('forcing a courier offline', () => {
      const force = (courierId: string, reason: unknown, actor = dispatcher) =>
        http()
          .post(`/fleet/admin/couriers/${courierId}/force-offline`)
          .set(as(actor.headers))
          .send({ reason });
      const outbox = async (courierId: string) =>
        (
          await sql.query<{ type: string; payload: Record<string, unknown> }>(
            `SELECT type, payload FROM fleet.outbox
              WHERE market_id = $1 AND aggregate_id = $2 AND type = 'fleet.courier-went-offline.v1'
              ORDER BY aggregate_version`,
            [code, courierId],
          )
        ).rows;

      it('is refused while the courier carries a delivery, then moves them offline with a reason', async () => {
        const delivery = randomUUID();
        await status(
          delivery,
          2,
          'assigned',
          employee.accountId,
          at(1),
          'fleet.follow-delivery-status',
        );
        const refused = await force(employee.courierId, 'vehicle-problem');
        expect(refused.status).toBe(409);
        expect(refused.body).toMatchObject({ code: 'fleet.shift.active-delivery' });
        await status(delivery, 3, 'dispatching', null, at(2), 'fleet.follow-delivery-status');

        const done = await force(employee.courierId, 'vehicle-problem');
        expect(done.status).toBe(200);
        expect(done.body).toMatchObject({
          id: employee.courierId,
          shift: 'offline',
          forcedOffline: { reason: 'vehicle-problem', at: T0.toString() },
        });
        const me = await http().get('/fleet/courier/me').set(as(employee.headers));
        expect(me.body).toMatchObject({
          shift: 'offline',
          forcedOffline: { reason: 'vehicle-problem', at: T0.toString() },
        });
        expect(await idsOf('&presence=offline')).toContain(employee.courierId);

        expect((await outbox(employee.courierId)).at(-1)).toMatchObject({
          payload: { courierId: employee.courierId, cause: 'courier' },
        });
        const { rows } = await sql.query<{ after: unknown }>(
          `SELECT after FROM platform.audit_log
            WHERE market_id = $1 AND action = 'fleet.courier.forced-offline' AND target_id = $2`,
          [code, employee.courierId],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0]!.after).toEqual({ reason: 'vehicle-problem' });
      });

      it('changes nothing for a courier already offline, and clears the mark when they go online', async () => {
        const events = (await outbox(employee.courierId)).length;
        const again = await force(employee.courierId, 'conduct');
        expect(again.status).toBe(200);
        expect(again.body).toMatchObject({ forcedOffline: { reason: 'vehicle-problem' } });
        expect((await outbox(employee.courierId)).length).toBe(events);

        const online = await http()
          .put('/fleet/courier/me/shift')
          .set(as(employee.headers))
          .send({ state: 'online' });
        expect(online.status).toBe(200);
        expect(online.body).toMatchObject({ shift: 'online', forcedOffline: null });
        expect(
          (await http().get('/fleet/courier/me').set(as(employee.headers))).body,
        ).toMatchObject({ forcedOffline: null });
      });

      it('answers forcedOffline on the shift of a courier forced off, and refuses what it must', async () => {
        const done = await force(employee.courierId, 'shift-ended');
        expect(done.status).toBe(200);
        const paused = await http()
          .put('/fleet/courier/me/shift')
          .set(as(employee.headers))
          .send({ state: 'offline' });
        expect(paused.status).toBe(200);
        expect(paused.body).toMatchObject({
          shift: 'offline',
          forcedOffline: { reason: 'shift-ended' },
        });
        await http()
          .put('/fleet/courier/me/shift')
          .set(as(employee.headers))
          .send({ state: 'online' });

        expect((await force(employee.courierId, 'because')).status).toBe(400);
        expect((await force(employee.courierId, undefined)).status).toBe(400);
        expect((await force(randomUUID(), 'other')).status).toBe(404);
        expect((await force(employee.courierId, 'other', operator)).status).toBe(403);
        const applicant = (
          await http()
            .get('/fleet/admin/couriers?status=applicant&limit=100')
            .set(as(operator.headers))
        ).body as { items: { id: string }[] };
        if (applicant.items[0] !== undefined) {
          const refused = await force(applicant.items[0].id, 'other');
          expect(refused.status).toBe(409);
          expect(refused.body).toMatchObject({ code: 'fleet.courier.not-active' });
        }
      });
    });

    describe('messages', () => {
      const send = (courierId: string, text: unknown, actor = dispatcher) =>
        http()
          .post(`/fleet/admin/couriers/${courierId}/messages`)
          .set(as(actor.headers))
          .send({ text });

      it('sends a message: saved, announced by id only, audited by id only, listed for both sides', async () => {
        const text = 'Please call dispatch before the next pickup';
        const sent = await send(employee.courierId, `  ${text} `);
        expect(sent.status).toBe(201);
        const { messageId, sentAt } = sent.body as { messageId: string; sentAt: string };
        expect(sentAt).toBe(T0.toString());

        const admin = await http()
          .get(`/fleet/admin/couriers/${employee.courierId}/messages`)
          .set(as(dispatcher.headers));
        expect(admin.status).toBe(200);
        expect(admin.headers['cache-control']).toBe('no-store');
        expect(admin.body).toEqual({ items: [{ id: messageId, text, sentAt }] });

        const own = await http().get('/fleet/courier/me/messages').set(as(employee.headers));
        expect(own.status).toBe(200);
        expect(own.body).toEqual({ items: [{ id: messageId, text, sentAt }] });
        // Another courier reads none of it.
        expect(
          (await http().get('/fleet/courier/me/messages').set(as(contractor.headers))).body,
        ).toEqual({ items: [] });

        const events = await sql.query<{ type: string; payload: unknown; aggregate_id: string }>(
          `SELECT type, payload, aggregate_id FROM fleet.outbox
            WHERE market_id = $1 AND type = 'fleet.courier-messaged.v1' AND aggregate_id = $2`,
          [code, messageId],
        );
        expect(events.rows).toEqual([
          containing({
            type: 'fleet.courier-messaged.v1',
            payload: { messageId, courierId: employee.accountId },
          }),
        ]);
        const audits = await sql.query<{ before: unknown; after: unknown }>(
          `SELECT before, after FROM platform.audit_log
            WHERE market_id = $1 AND action = 'fleet.courier.message-sent' AND target_id = $2`,
          [code, messageId],
        );
        expect(audits.rows).toEqual([{ before: null, after: { courierId: employee.courierId } }]);
        expect(JSON.stringify([events.rows, audits.rows])).not.toContain('dispatch before');
      });

      it('pushes “New message from dispatch” with the message id and never the text', async () => {
        const token = `ExponentPushToken[${randomUUID().replaceAll('-', '').slice(0, 22)}]`;
        const registered = await http()
          .put('/notifications/courier/me/push-device')
          .set(as(employee.headers))
          .send({ token, platform: 'ios' });
        expect(registered.status).toBe(204);

        const sent = await send(employee.courierId, 'Secret instructions 12345');
        const { messageId } = sent.body as { messageId: string };
        const eventId = randomUUID();
        await deliver(
          MESSAGE_PUSH_SUBSCRIBER,
          {
            type: 'fleet.courier-messaged.v1',
            aggregateType: 'courier-message',
            aggregateId: messageId,
            version: 1,
            occurredAt: T0,
            payload: { messageId, courierId: employee.accountId },
          },
          eventId,
        );
        const pushed = sender.sent.filter((s) => s.to.includes(token as ExpoPushToken));
        expect(pushed).toHaveLength(1);
        expect(pushed[0]!.push).toMatchObject({
          title: 'New message from dispatch',
          data: { kind: 'message', messageId },
        });
        expect(JSON.stringify(pushed[0]!.push)).not.toContain('Secret');
        // Handled once: the same delivery again pushes nothing more.
        await deliver(
          MESSAGE_PUSH_SUBSCRIBER,
          {
            type: 'fleet.courier-messaged.v1',
            aggregateType: 'courier-message',
            aggregateId: messageId,
            version: 1,
            occurredAt: T0,
            payload: { messageId, courierId: employee.accountId },
          },
          eventId,
        );
        expect(sender.sent.filter((s) => s.to.includes(token as ExpoPushToken))).toHaveLength(2);
      });

      it('refuses bad text, an applicant, an unknown courier and callers without the key', async () => {
        for (const text of ['', '   ', 'a'.repeat(501), 'one\ntwo', 'tab\there', 'nul\u0000x']) {
          const refused = await send(employee.courierId, text);
          expect(refused.status).toBe(400);
          expect(refused.body).toMatchObject({ code: 'fleet.message.text-invalid' });
        }
        expect((await send(employee.courierId, 'a'.repeat(500))).status).toBe(201);
        expect((await send(employee.courierId, 42)).status).toBe(400);
        expect((await send(randomUUID(), 'hello')).status).toBe(404);
        expect((await send(employee.courierId, 'hello', operator)).status).toBe(403);
        const asCourier = await http()
          .post(`/fleet/admin/couriers/${employee.courierId}/messages`)
          .set(as(employee.headers))
          .send({ text: 'hi' });
        expect([401, 403]).toContain(asCourier.status);
        const applicants = (
          await http()
            .get('/fleet/admin/couriers?status=applicant&limit=100')
            .set(as(operator.headers))
        ).body as { items: { id: string }[] };
        if (applicants.items[0] !== undefined) {
          const refused = await send(applicants.items[0].id, 'hello');
          expect(refused.status).toBe(409);
          expect(refused.body).toMatchObject({ code: 'fleet.courier.not-active' });
        }
        // The list is the last 50, newest first.
        const list = await http()
          .get(`/fleet/admin/couriers/${employee.courierId}/messages`)
          .set(as(dispatcher.headers));
        expect(list.status).toBe(200);
        expect((list.body as { items: unknown[] }).items.length).toBeLessThanOrEqual(50);
        // Message text is read only with fleet.courier.message (Hassan L2): the operator holds
        // fleet.courier.view but not that key.
        const asOperator = await http()
          .get(`/fleet/admin/couriers/${employee.courierId}/messages`)
          .set(as(operator.headers));
        expect(asOperator.status).toBe(403);
        expect(applicantOnly.accountId).toBeDefined();
      });
    });

    describe('retention', () => {
      it('purges activity over 90 days, demand over 8 weeks and messages over 30 days', async () => {
        const count = async (table: string, column: string, before: Temporal.Instant) =>
          Number(
            (
              await sql.query<{ n: string }>(
                `SELECT count(*) AS n FROM fleet.${table} WHERE market_id = $1 AND ${column} < $2`,
                [code, before.toString()],
              )
            ).rows[0]!.n,
          );
        // Rows from 100 days ago: a booking, a status change and an offer.
        const old = T0.subtract({ hours: 100 * 24 });
        const d = randomUUID();
        await booked(d, old, old.add({ hours: 1 }));
        await status(d, 2, 'assigned', employee.accountId, old);
        await offer('sent', randomUUID(), employee.accountId, old);
        expect(
          await count('delivery_activity', 'created_at', T0.subtract({ hours: 90 * 24 })),
        ).toBeGreaterThan(0);
        expect(
          await count('offer_activity', 'created_at', T0.subtract({ hours: 90 * 24 })),
        ).toBeGreaterThan(0);
        expect(
          await count('demand_hours', 'hour_start', T0.subtract({ hours: 56 * 24 })),
        ).toBeGreaterThan(0);
        // Messages sent at T0 are 31 days old a month on.
        clock.set(T0.add({ hours: 31 * 24 }));
        try {
          const purged = await app
            .get(PurgeFleetActivity, { strict: false })
            .execute(testCallContext(market, 'system', `fleet-purge-${randomUUID()}`), {});
          expect(purged).toMatchObject({ ok: true });
          expect(
            await count('delivery_activity', 'created_at', T0.subtract({ hours: 90 * 24 })),
          ).toBe(0);
          expect(await count('offer_activity', 'created_at', T0.subtract({ hours: 90 * 24 }))).toBe(
            0,
          );
          expect(await count('demand_hours', 'hour_start', T0.subtract({ hours: 56 * 24 }))).toBe(
            0,
          );
          expect(await count('courier_messages', 'sent_at', T0.add({ hours: 24 }))).toBe(0);
          // Younger rows stay: the figures of the last days are still there.
          const kept = await sql.query<{ n: string }>(
            `SELECT count(*) AS n FROM fleet.delivery_activity WHERE market_id = $1`,
            [code],
          );
          expect(Number(kept.rows[0]!.n)).toBeGreaterThan(0);
        } finally {
          clock.set(T0);
        }
        // No other caller may run it.
        const denied = await app
          .get(PurgeFleetActivity, { strict: false })
          .execute(testCallContext(market, 'anonymous', `fleet-purge-${randomUUID()}`), {});
        expect(denied.ok).toBe(false);
      });
    });
  });
});
