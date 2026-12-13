import { randomUUID } from 'node:crypto';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryRecipients } from '../../src/modules/delivery';
import { CLOCK } from '../../src/platform/clock/clock.module';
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

// Package 67, the sellers (pickup points) of the marketplace, on the real application and
// database, for both Market fixtures: the list and detail read model (outcomes, failure rate,
// late pickups against the Market's threshold, per-day series), the ops profile with its version
// check and audit row, the checkout fee stored at booking, and the credit ceiling.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-10T03:00:00Z');

interface SellerRow {
  sellerKey: string;
  name: string;
  pickupAddress: string;
  pickupSuburb: string | null;
  pickupPostcode: string;
  deliveries: number;
  delivered: number;
  failed: number;
  cancelled: number;
  failureRatePercent: number;
  latePickups: number;
  lastBookedAt: string;
}

describe('delivery sellers (database integration)', () => {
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
    const settings = markets.get(testMarketId(code));
    const threshold = settings.sellers.latePickupMinutes;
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

    /** Assigns, reaches the pickup, waits `waitMinutes` there and picks the parcel up. */
    async function atPickup(id: string, waitMinutes: number) {
      await assign(id);
      await step(id, { type: 'arrived_at_pickup' });
      clock.advance(Temporal.Duration.from({ minutes: waitMinutes }));
      await step(id, { type: 'picked_up' });
      await step(id, { type: 'arrived_at_dropoff' });
    }

    /** Brings a booked delivery to DELIVERED (billable). */
    async function deliverIt(id: string) {
      await atPickup(id, 1);
      await step(id, { type: 'delivered', proof: { kind: 'pin', pin: await pinOf(id) } });
    }
    const requestCredit = (id: string, share = 'full') =>
      send('post', `/delivery/admin/deliveries/${id}/credit-requests`, admin.headers, { share });

    it('lists a seller with its outcomes, failure rate and late pickups, and details it by day', async () => {
      const name = `Seller ${randomUUID().slice(0, 6)}`;
      const key = name.toLowerCase();
      const late = await book(name);
      await atPickup(late.id, threshold + 2);
      await step(late.id, {
        type: 'delivered',
        proof: { kind: 'pin', pin: await pinOf(late.id) },
      });
      const failed = await book(name);
      await atPickup(failed.id, 1);
      await step(failed.id, { type: 'delivery_failed', reason: 'no one home' });
      const cancelled = await book(name);
      const cancel = await send(
        'post',
        `/delivery/admin/deliveries/${cancelled.id}/cancel`,
        admin.headers,
        {
          reason: 'customer changed their mind',
        },
      );
      expect(cancel.status).toBe(200);
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      await book(` ${name.toUpperCase()} `);

      const list = await send(
        'get',
        `/delivery/admin/sellers?q=${encodeURIComponent(key)}`,
        admin.headers,
      );
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      const body = list.body as { days: number; truncated: boolean; sellers: SellerRow[] };
      expect(body).toMatchObject({ days: 30, truncated: false });
      expect(body.sellers).toHaveLength(1);
      expect(body.sellers[0]).toMatchObject({
        sellerKey: key,
        name: name.toUpperCase(),
        pickupAddress: '12 Example St',
        pickupPostcode: POSTCODE[code],
        deliveries: 4,
        delivered: 1,
        failed: 1,
        cancelled: 1,
        failureRatePercent: 50,
        latePickups: 1,
      });
      expect(Number.isNaN(Date.parse(body.sellers[0]!.lastBookedAt))).toBe(false);

      const week = await send(
        'get',
        `/delivery/admin/sellers?q=${encodeURIComponent(key)}&days=7`,
        admin.headers,
      );
      expect((week.body as { days: number }).days).toBe(7);
      const none = await send('get', `/delivery/admin/sellers?q=${randomUUID()}`, admin.headers);
      expect((none.body as { sellers: unknown[] }).sellers).toEqual([]);
      for (const bad of ['days=8', 'days=abc', 'extra=1']) {
        expect((await send('get', `/delivery/admin/sellers?${bad}`, admin.headers)).status).toBe(
          400,
        );
      }

      const detail = await send(
        'get',
        `/delivery/admin/sellers/${encodeURIComponent(key)}?days=7`,
        admin.headers,
      );
      expect(detail.status).toBe(200);
      const read = detail.body as {
        seller: SellerRow;
        profile: unknown;
        latePickups: {
          deliveryId: string;
          number: number;
          externalReference: string;
          waitedMinutes: number;
          at: string;
        }[];
        byDay: { day: string; deliveries: number; failed: number; latePickups: number }[];
      };
      expect(read.seller).toMatchObject({ sellerKey: key, deliveries: 4, latePickups: 1 });
      expect(read.profile).toBeNull();
      expect(read.latePickups).toHaveLength(1);
      expect(read.latePickups[0]).toMatchObject({
        deliveryId: late.id,
        waitedMinutes: threshold + 2,
      });
      expect(read.byDay).toHaveLength(7);
      expect(read.byDay.at(-1)).toMatchObject({ deliveries: 4, failed: 1, latePickups: 1 });
      expect(read.byDay.slice(0, -1).every((d) => d.deliveries === 0)).toBe(true);
      expect(read.byDay.at(-1)!.day).toBe(
        T0.add({ minutes: 60 }).toZonedDateTimeISO(settings.timezone).toPlainDate().toString(),
      );

      // Another seller's key never reads this one's bookings, and a stranger is not found.
      const part = await send(
        'get',
        `/delivery/admin/sellers/${encodeURIComponent(key.slice(0, 8))}`,
        admin.headers,
      );
      expect([part.status, (part.body as { code: string }).code]).toEqual([
        404,
        'seller.not-found',
      ]);
    });

    it('keeps an ops profile with an expected version, audited without its text', async () => {
      const name = `Profile ${randomUUID().slice(0, 6)}`;
      const key = name.toLowerCase();
      await book(name);
      const route = `/delivery/admin/sellers/${encodeURIComponent(key)}/profile`;

      const created = await send('put', route, admin.headers, {
        hours: ' Mon-Fri 9-5 ',
        handoverNotes: 'Ring the bell at the back door',
        expectedVersion: 0,
      });
      expect(created.status).toBe(200);
      expect(created.body).toMatchObject({
        hours: 'Mon-Fri 9-5',
        handoverNotes: 'Ring the bell at the back door',
        updatedBy: admin.accountId,
        version: 1,
      });

      const stale = await send('put', route, admin.headers, {
        hours: 'x',
        handoverNotes: null,
        expectedVersion: 0,
      });
      expect([stale.status, (stale.body as { code: string }).code]).toEqual([
        409,
        'seller.version-conflict',
      ]);
      const ahead = await send('put', route, admin.headers, {
        hours: 'x',
        handoverNotes: null,
        expectedVersion: 5,
      });
      expect(ahead.status).toBe(409);

      const cleared = await send('put', route, admin.headers, { hours: '   ', expectedVersion: 1 });
      expect(cleared.body).toMatchObject({ hours: null, handoverNotes: null, version: 2 });

      const detail = await send(
        'get',
        `/delivery/admin/sellers/${encodeURIComponent(key)}`,
        admin.headers,
      );
      expect((detail.body as { profile: object }).profile).toMatchObject({
        version: 2,
        hours: null,
      });

      for (const bad of [
        { hours: 'a'.repeat(201), expectedVersion: 2 },
        { handoverNotes: 'n'.repeat(1001), expectedVersion: 2 },
        { hours: 'bad\u0000text', expectedVersion: 2 },
        { hours: 'ok', expectedVersion: -1 },
        { hours: 'ok' },
        { hours: 'ok', expectedVersion: 2, sneaky: true },
      ]) {
        expect((await send('put', route, admin.headers, bad)).status).toBe(400);
      }
      const unknown = await send(
        'put',
        `/delivery/admin/sellers/${encodeURIComponent(`nobody ${randomUUID()}`)}/profile`,
        admin.headers,
        { hours: 'x', expectedVersion: 0 },
      );
      expect([unknown.status, (unknown.body as { code: string }).code]).toEqual([
        404,
        'seller.not-found',
      ]);

      const audited = await sql.query(
        `SELECT after FROM platform.audit_log WHERE action = 'delivery.seller-profile.updated'
           AND market_id = $1 AND actor_id = $2 ORDER BY occurred_at, id`,
        [code, admin.accountId],
      );
      const rows = audited.rows.map((row: { after: object }) => row.after);
      expect(rows).toEqual(
        expect.arrayContaining([
          { hoursSet: true, handoverNotesSet: true, version: 1 },
          { hoursSet: false, handoverNotesSet: false, version: 2 },
        ]),
      );
      expect(JSON.stringify(rows)).not.toContain('back door');
    });

    it('lets an operator read and save, and refuses a merchant key and a courier', async () => {
      const name = `Access ${randomUUID().slice(0, 6)}`;
      await book(name);
      const key = encodeURIComponent(name.toLowerCase());
      expect((await send('get', `/delivery/admin/sellers/${key}`, operator.headers)).status).toBe(
        200,
      );
      expect(
        (
          await send('put', `/delivery/admin/sellers/${key}/profile`, operator.headers, {
            hours: 'h',
            expectedVersion: 0,
          })
        ).status,
      ).toBe(200);
      for (const headers of [merchant.headers, courier.headers, {}]) {
        expect([401, 403]).toContain(
          (await send('get', '/delivery/admin/sellers', headers)).status,
        );
        expect([401, 403]).toContain(
          (
            await send('put', `/delivery/admin/sellers/${key}/profile`, headers, {
              hours: 'h',
              expectedVersion: 1,
            })
          ).status,
        );
      }
    });

    it('stores the checkout fee at booking, refuses it malformed, and keeps it out of every answer', async () => {
      const name = `Fee ${randomUUID().slice(0, 6)}`;
      const booked = await book(name, { checkoutFee: '450' });
      const stored = await sql.query<{ checkout_fee_amount: string | null }>(
        'SELECT checkout_fee_amount FROM delivery.deliveries WHERE id = $1',
        [booked.id],
      );
      expect(stored.rows[0]!.checkout_fee_amount).toBe('450');
      const numeric = await book(name, { checkoutFee: 0 });
      expect(
        (
          await sql.query<{ checkout_fee_amount: string | null }>(
            'SELECT checkout_fee_amount FROM delivery.deliveries WHERE id = $1',
            [numeric.id],
          )
        ).rows[0]!.checkout_fee_amount,
      ).toBe('0');
      const none = await book(name);
      expect(
        (
          await sql.query<{ checkout_fee_amount: string | null }>(
            'SELECT checkout_fee_amount FROM delivery.deliveries WHERE id = $1',
            [none.id],
          )
        ).rows[0]!.checkout_fee_amount,
      ).toBeNull();

      for (const bad of ['-1', '1.5', 'abc', -5, 1.5, '0450']) {
        const refused = await send('post', '/delivery/deliveries', merchant.headers, {
          externalReference: `MKT-${randomUUID().slice(0, 8)}`,
          pickup: stop(-27.47, name),
          dropoff: stop(-27.49, 'Recipient'),
          parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
          mode: 'on_demand',
          checkoutFee: bad,
        });
        expect(refused.status).toBe(400);
      }
      for (const route of [
        `/delivery/deliveries/${booked.id}`,
        `/delivery/admin/deliveries/${booked.id}`,
      ]) {
        const headers = route.includes('admin') ? admin.headers : merchant.headers;
        expect(JSON.stringify((await send('get', route, headers)).body)).not.toMatch(/checkout/i);
      }
    });

    it('refuses a credit request above the Market ceiling, once per delivery as before', async () => {
      // A parcel too heavy for the cheap vehicle on a long road: the fee is above the ceiling.
      const far = await book(`Far ${randomUUID().slice(0, 6)}`, {}, -27.83, 20_000);
      expect(BigInt(far.quote.total.amount)).toBeGreaterThan(BigInt(settings.credit.maxAmount));
      await deliverIt(far.id);
      const refused = await send(
        'post',
        `/delivery/admin/deliveries/${far.id}/credit-requests`,
        admin.headers,
        {
          share: 'full',
        },
      );
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        422,
        'credit.above-ceiling',
      ]);

      const near = await book(`Near ${randomUUID().slice(0, 6)}`);
      expect(BigInt(near.quote.total.amount)).toBeLessThanOrEqual(
        BigInt(settings.credit.maxAmount),
      );
      await deliverIt(near.id);
      const full = await send(
        'post',
        `/delivery/admin/deliveries/${near.id}/credit-requests`,
        admin.headers,
        {
          share: 'full',
        },
      );
      expect(full.status).toBe(201);
      const again = await send(
        'post',
        `/delivery/admin/deliveries/${near.id}/credit-requests`,
        admin.headers,
        {
          share: 'half',
        },
      );
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        409,
        'credit.already-requested',
      ]);
    });

    it('refuses a credit on a delivery that was never billed', async () => {
      const open = await book(`Unbilled ${randomUUID().slice(0, 6)}`);
      const notYet = await requestCredit(open.id);
      expect([notYet.status, (notYet.body as { code: string }).code]).toEqual([
        422,
        'credit.not-billable',
      ]);
      // Cancelled from a status whose cancellation costs nothing (dispatching in both Markets).
      const cancelled = await send(
        'post',
        `/delivery/admin/deliveries/${open.id}/cancel`,
        admin.headers,
        { reason: 'customer changed their mind' },
      );
      expect(cancelled.status).toBe(200);
      const after = await requestCredit(open.id);
      expect([after.status, (after.body as { code: string }).code]).toEqual([
        422,
        'credit.not-billable',
      ]);
      // Cancelled from a status that costs a share of the fee: billed, so creditable.
      const assigned = await book(`Billed ${randomUUID().slice(0, 6)}`);
      await assign(assigned.id);
      const cancelAssigned = await send(
        'post',
        `/delivery/admin/deliveries/${assigned.id}/cancel`,
        admin.headers,
        { reason: 'customer changed their mind' },
      );
      expect(cancelAssigned.status).toBe(200);
      expect((await requestCredit(assigned.id, 'half')).status).toBe(201);
    });

    it('lets one of two parallel credit requests through, the other gets 409', async () => {
      const done = await book(`Race ${randomUUID().slice(0, 6)}`);
      await deliverIt(done.id);
      const answers = await Promise.all([requestCredit(done.id), requestCredit(done.id, 'half')]);
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
      expect(answers.find((a) => a.status === 409)!.body as { code: string }).toMatchObject({
        code: 'credit.already-requested',
      });
      const rows = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM delivery.activity WHERE delivery_id = $1 AND kind = 'credit-requested'`,
        [done.id],
      );
      expect(rows.rows[0]!.n).toBe(1);
      // Straight against the table the database refuses the second entry too.
      const direct = await sql
        .query(
          `INSERT INTO delivery.activity (id, market_id, tenant_id, delivery_id, author_account_id, kind, created_at)
           SELECT gen_random_uuid(), market_id, tenant_id, delivery_id, author_account_id, kind, created_at
           FROM delivery.activity WHERE delivery_id = $1 AND kind = 'credit-requested'`,
          [done.id],
        )
        .then(
          () => 'inserted',
          (error: { code?: string }) => error.code,
        );
      expect(direct).toBe('23505');
    });

    it('matches a seller by its exact key and refuses dot segments', async () => {
      const base = `Exact ${randomUUID().slice(0, 6)}`;
      await book(`  ${base}  `);
      await book(`${base} Annex`);
      const detail = await send(
        'get',
        `/delivery/admin/sellers/${encodeURIComponent(base.toLowerCase())}?days=7`,
        admin.headers,
      );
      expect(detail.status).toBe(200);
      expect((detail.body as { seller: { deliveries: number } }).seller.deliveries).toBe(1);
      for (const bad of ['%2E', '%2E%2E', '%20%2E%2E%20']) {
        const refused = await send('get', `/delivery/admin/sellers/${bad}`, admin.headers);
        expect([bad, refused.status]).toEqual([bad, 400]);
      }
      const dots = await send('put', '/delivery/admin/sellers/%2E%2E/profile', admin.headers, {
        hours: 'x',
        handoverNotes: null,
        expectedVersion: 0,
      });
      expect(dots.status).toBe(400);
    });
  });
});
