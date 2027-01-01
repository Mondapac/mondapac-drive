import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryOrderGroupView, DeliveryRecipients } from '../../src/modules/delivery';
import { PurgeIdImages } from '../../src/modules/delivery/application/use-cases/returns-verification.use-case';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { createTestApp } from '../support/test-app';
import { markets } from '../support/delivery-markets';
import { panelHeaders, TEST_MARKETS, testMarketId } from '../support/test-config';
import {
  TestActors,
  type AdminActor,
  type CourierActor,
  type MerchantActor,
} from './actor-support';
import { marketOf } from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Returns, multi-seller orders and the ID and age check at the door (package 102) on the real
// application and database, for both Market fixtures (AU: returns $9, tobacco 18+, consolidation
// in shadow; ZZ: returns 7.00 without tax in the price, a 21+ category, consolidation on).

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const AGE_CATEGORY: Readonly<Record<string, string>> = { AU: 'tobacco', ZZ: 'restricted-a' };
const MINIMUM_AGE: Readonly<Record<string, number>> = { AU: 18, ZZ: 21 };

/** The application may not move a check's `at`: the owner does, as time passing would. */
async function asOwner(query: string, values: unknown[]): Promise<void> {
  const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
  await owner.connect();
  try {
    await owner.query(query, values);
  } finally {
    await owner.end();
  }
}

describe('returns, orders and ID checks (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
  });

  const server = () => app.getHttpServer() as Parameters<typeof request>[0];

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    let admin: AdminActor;
    let merchant: MerchantActor;
    let otherMerchant: MerchantActor;
    let courier: CourierActor;
    let otherCourier: CourierActor;
    const settings = markets.get(testMarketId(code));

    beforeAll(async () => {
      ({ app } = await createTestApp({
        panelOrigins: true,
        override: (builder) =>
          builder.overrideProvider(RATE_LIMIT_COUNTERS).useValue({
            consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }),
          }),
        env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
      }));
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      otherMerchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      otherCourier = await actors.courier();
    });

    afterAll(async () => {
      await app.close();
    });

    const get = (url: string, headers: object) =>
      request(server())
        .get(url)
        .set({ 'x-market-id': code, ...headers });
    const post = (url: string, headers: object, body: object) =>
      request(server())
        .post(url)
        .set({ 'x-market-id': code, ...headers })
        .send(body);
    const stop = (lat: number) => ({
      address: '1 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: 'Sam',
      contactPhone: '+61 400 000 000',
    });
    /** A window tomorrow at noon, local, two hours long. */
    const window = () => {
      const start = Temporal.Now.zonedDateTimeISO(settings.timezone)
        .add({ days: 1 })
        .with({ hour: 12, minute: 0, second: 0, millisecond: 0, microsecond: 0, nanosecond: 0 });
      return {
        start: start.toInstant().toString(),
        end: start.add({ hours: 2 }).toInstant().toString(),
      };
    };
    const book = (extra: object = {}, by: MerchantActor = merchant) =>
      post('/delivery/deliveries', by.headers, {
        externalReference: `order-${randomUUID()}`,
        pickup: stop(-27.47),
        dropoff: stop(-27.49),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
        ...extra,
      });
    const codeOf = (response: request.Response) => (response.body as { code?: string }).code;
    const report = (id: string, body: object) =>
      post(`/delivery/courier/deliveries/${id}/events`, courier.headers, body);
    const assign = async (id: string, vehicle: string) => {
      const dispatched = await post(`/delivery/admin/deliveries/${id}/dispatch`, admin.headers, {
        type: 'courier_assigned',
        courierId: courier.accountId,
        vehicle,
      });
      expect(dispatched.status).toBe(200);
    };
    async function atDropoff(extra: object): Promise<string> {
      const created = await book(extra);
      expect(created.status).toBe(201);
      const { id, quote } = created.body as { id: string; quote: { vehicle: string } };
      await assign(id, quote.vehicle);
      for (const type of ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']) {
        expect((await report(id, { type })).status).toBe(200);
      }
      return id;
    }
    const pinOf = async (id: string) =>
      (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;
    const today = () => Temporal.Now.plainDateISO(settings.timezone);

    it('books a return for a window with its fee on top and links it to the delivery', async () => {
      const onDemand = await book({ return: { type: 'customer-return' } });
      expect([onDemand.status, codeOf(onDemand)]).toEqual([422, 'return.window-required']);
      const off = await book({
        return: { type: 'seller-recall' },
        mode: 'scheduled',
        window: window(),
      });
      expect(codeOf(off)).toBe('return.type-unknown');

      const plain = await book({ mode: 'scheduled', window: window() });
      const rma = `RMA-${randomUUID().slice(0, 8)}`;
      const returned = await book({
        mode: 'scheduled',
        window: window(),
        return: { type: 'customer-return', rmaReference: rma },
      });
      expect(returned.status).toBe(201);
      const fee = settings.returns!.types['customer-return']!.fee;
      const body = returned.body as {
        id: string;
        quote: { breakdown: { returnFee?: { amount: string } }; total: { amount: string } };
      };
      expect(body.quote.breakdown.returnFee).toEqual({
        amount: String(fee),
        currency: settings.currency,
      });
      const plainTotal = BigInt((plain.body as typeof body).quote.total.amount);
      expect(BigInt(body.quote.total.amount)).toBeGreaterThanOrEqual(plainTotal + BigInt(fee));

      const checks = await get(`/delivery/admin/deliveries/${body.id}/checks`, admin.headers);
      expect(checks.status).toBe(200);
      expect(checks.body).toMatchObject({
        kind: 'return',
        return: { type: 'customer-return', rmaReference: rma, fee },
        orderParts: [],
        checks: [],
      });
      // A delivery that is not delivered yet cannot be returned; another merchant's is unknown.
      const early = await book({
        mode: 'scheduled',
        window: window(),
        return: { type: 'exchange', originalDeliveryId: (plain.body as { id: string }).id },
      });
      expect(codeOf(early)).toBe('return.original-not-delivered');
      const stranger = await book(
        {
          mode: 'scheduled',
          window: window(),
          return: { type: 'exchange', originalDeliveryId: (plain.body as { id: string }).id },
        },
        otherMerchant,
      );
      expect(codeOf(stranger)).toBe('return.original-not-found');
    });

    it('holds the hand-over of an age-restricted item until the ID check passes', async () => {
      const unknown = await book({ itemCategories: ['no-such-category'] });
      expect(codeOf(unknown)).toBe('verification.category-unknown');

      const id = await atDropoff({ itemCategories: [AGE_CATEGORY[code]] });
      const view = await get(`/delivery/courier/deliveries/${id}/checks`, courier.headers);
      expect(view.body).toMatchObject({
        kind: 'delivery',
        verification: {
          categories: [AGE_CATEGORY[code]],
          minimumAge: MINIMUM_AGE[code],
          idPhotos: false,
        },
      });
      expect(
        (await get(`/delivery/courier/deliveries/${id}/checks`, otherCourier.headers)).status,
      ).toBe(404);

      const pin = await pinOf(id);
      const held = await report(id, { type: 'delivered', proof: { kind: 'pin', pin } });
      expect([held.status, codeOf(held)]).toEqual([422, 'verification.required']);

      const born = today().subtract({ years: MINIMUM_AGE[code]! }).toString();
      const young = today().subtract({ years: MINIMUM_AGE[code]! }).add({ days: 1 }).toString();
      const check = (body: object) =>
        post(`/delivery/courier/deliveries/${id}/id-check`, courier.headers, body);
      const underage = await check({
        outcome: 'passed',
        method: 'id-scan',
        documentType: 'driver-licence',
        dateOfBirth: young,
        documentExpiry: today().add({ years: 2 }).toString(),
      });
      expect(codeOf(underage)).toBe('verification.underage');
      const image = await check({
        outcome: 'passed',
        method: 'id-scan',
        documentType: 'driver-licence',
        dateOfBirth: born,
        documentExpiry: today().add({ years: 2 }).toString(),
        imageId: randomUUID(),
      });
      expect(codeOf(image)).toBe('verification.image-off');
      const upload = await request(server())
        .post(`/delivery/courier/deliveries/${id}/id-images`)
        .set({ 'x-market-id': code, ...courier.headers })
        .attach('photo', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 'id.jpg');
      expect([upload.status, codeOf(upload)]).toEqual([409, 'verification.image-off']);

      const passed = await check({
        outcome: 'passed',
        method: 'id-scan',
        documentType: 'driver-licence',
        dateOfBirth: born,
        documentLast4: 'ab12',
        documentExpiry: today().add({ years: 2 }).toString(),
      });
      expect([passed.status, passed.body]).toEqual([
        200,
        { outcome: 'passed', status: 'AT_DROPOFF' },
      ]);
      // A pass from before the latest arrival at the door does not count (Hassan L4): as if the
      // arrival was undone and recorded again.
      await asOwner(
        "UPDATE delivery.id_checks SET at = at - interval '1 hour' WHERE delivery_id = $1",
        [id],
      );
      const stale = await report(id, { type: 'delivered', proof: { kind: 'pin', pin } });
      expect([stale.status, codeOf(stale)]).toEqual([422, 'verification.required']);
      const afterUndo = await get(`/delivery/courier/deliveries/${id}/checks`, courier.headers);
      expect((afterUndo.body as { verification: { outcome?: string } }).verification.outcome).toBe(
        undefined,
      );
      await asOwner(
        "UPDATE delivery.id_checks SET at = at + interval '1 hour' WHERE delivery_id = $1",
        [id],
      );
      expect((await report(id, { type: 'delivered', proof: { kind: 'pin', pin } })).status).toBe(
        200,
      );

      // Only the result is kept: never the birth date.
      const { rows } = await sql.query<Record<string, unknown>>(
        'SELECT * FROM delivery.id_checks WHERE delivery_id = $1 ORDER BY at',
        [id],
      );
      expect(rows).toHaveLength(1);
      // The last four are kept only where the Market says so (AU: off, the default; ZZ: on).
      const kept = markets.get(testMarketId(code)).verification?.keepLast4AndExpiry === true;
      expect(rows[0]).toMatchObject({
        outcome: 'passed',
        age_confirmed: true,
        document_last4: kept ? 'AB12' : null,
        refusal_reason: null,
      });
      expect(JSON.stringify(rows)).not.toContain(born);
      const admin102 = await get(`/delivery/admin/deliveries/${id}/checks`, admin.headers);
      expect(admin102.body).toMatchObject({
        verification: { idRequired: true, minimumAge: MINIMUM_AGE[code] },
        checks: [
          { outcome: 'passed', hasImage: false, ...(kept ? { documentLast4: 'AB12' } : {}) },
        ],
      });

      // After the Market's retention the hourly job clears the last four and the expiry.
      await asOwner(
        "UPDATE delivery.id_checks SET at = at - interval '100 days' WHERE delivery_id = $1",
        [id],
      );
      const purged = await app
        .get(PurgeIdImages, { strict: false })
        .execute(testCallContext(marketOf(code), 'system'), {});
      expect(purged.ok).toBe(true);
      const after = await sql.query<Record<string, unknown>>(
        'SELECT document_last4, document_expiry, outcome FROM delivery.id_checks WHERE delivery_id = $1',
        [id],
      );
      expect(after.rows[0]).toEqual({
        document_last4: null,
        document_expiry: null,
        outcome: 'passed',
      });
    });

    it('fails a refused hand-over and sends the parcel back', async () => {
      const id = await atDropoff({ itemCategories: [AGE_CATEGORY[code]] });
      const noReason = await post(`/delivery/courier/deliveries/${id}/id-check`, courier.headers, {
        outcome: 'refused',
        method: 'visual',
      });
      expect(codeOf(noReason)).toBe('verification.reason-required');
      const refused = await post(`/delivery/courier/deliveries/${id}/id-check`, courier.headers, {
        outcome: 'refused',
        method: 'visual',
        refusalReason: 'no-id',
      });
      expect([refused.status, refused.body]).toEqual([
        200,
        { outcome: 'refused', status: 'RETURNING' },
      ]);
      const { rows } = await sql.query<{ status: string }>(
        'SELECT status FROM delivery.deliveries WHERE id = $1',
        [id],
      );
      expect(rows[0]!.status).toBe('RETURNING');
      // A delivery that needs no check refuses one.
      const plain = await atDropoff({});
      const needless = await post(
        `/delivery/courier/deliveries/${plain}/id-check`,
        courier.headers,
        {
          outcome: 'refused',
          method: 'visual',
          refusalReason: 'no-id',
        },
      );
      expect([needless.status, codeOf(needless)]).toEqual([409, 'verification.not-needed']);
    });

    it('groups the parts of a multi-seller order and tells dispatch and the courier', async () => {
      const orderReference = `ORD-${randomUUID().slice(0, 8)}`;
      const first = await book({ orderReference });
      const second = await book({ orderReference, pickup: stop(-27.46) });
      expect([first.status, second.status]).toEqual([201, 201]);
      const elsewhere = await book({ orderReference, dropoff: stop(-27.6) });
      expect(codeOf(elsewhere)).toBe('consolidation.dropoff-mismatch');
      const ids = [first, second].map((r) => (r.body as { id: string }).id);

      const group = await app
        .get(DeliveryOrderGroupView, { strict: false })
        .execute(testCallContext(marketOf(code), 'system'), {
          deliveryId: ids[0] as Id<'Delivery'>,
        });
      expect(group).toMatchObject({
        ok: true,
        value: {
          mode: settings.consolidation!.mode,
          parts: ids.map((deliveryId) => ({ deliveryId, status: 'DISPATCHING' })),
        },
      });

      const { vehicle } = (second.body as { quote: { vehicle: string } }).quote;
      await assign(ids[1]!, vehicle);
      const view = await get(`/delivery/courier/deliveries/${ids[1]}/checks`, courier.headers);
      expect(view.body).toEqual({ kind: 'delivery', order: { position: 2, pickups: 2 } });
      const admin102 = await get(`/delivery/admin/deliveries/${ids[0]}/checks`, admin.headers);
      expect(admin102.body).toMatchObject({
        orderReference,
        orderParts: ids.map((deliveryId) => ({ deliveryId })),
      });
    });
  });
});
