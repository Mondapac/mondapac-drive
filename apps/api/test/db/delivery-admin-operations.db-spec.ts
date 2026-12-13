import { mkdtempSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { Id } from '@mondapac-drive/shared-kernel';
import request from 'supertest';
import { DeliveryRecipients } from '../../src/modules/delivery';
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

// Package 64 on the real application and database, for both Market fixtures: the readable
// delivery number, the list's search and tab counts, the detail's promise and timeline, and the
// admin operations after booking (notes, drop-off edit before pickup, mark failed, re-attempt,
// return, book again, credit note, proof photo through the API). Only an admin reaches them.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(200, 2),
]);

interface Detail {
  readonly id: string;
  readonly number: number;
  readonly status: string;
  readonly attempt: number;
  readonly version: number;
  readonly externalReference: string;
  readonly promisedBy: string;
  readonly late: boolean;
  readonly dropoff: { contactName: string; contactPhone: string; notes?: string };
  readonly proofPhotos: { id: string }[];
  readonly activity: { kind: string; body: string | null; authorAccountId: string }[];
}

describe('delivery admin operations (database integration)', () => {
  const storeDir = mkdtempSync(path.join(tmpdir(), 'drive-ops-'));

  afterAll(() => rmSync(storeDir, { recursive: true, force: true }));

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    let app: NestExpressApplication;
    let admin: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;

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
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
    });

    afterAll(async () => {
      await app.close();
    });

    const post = (route: string, headers: object, body: object = {}) =>
      request(app.getHttpServer())
        .post(route)
        .set({ 'x-market-id': code, ...headers })
        .send(body);
    const get = (route: string, headers: object = admin.headers) =>
      request(app.getHttpServer())
        .get(route)
        .set({ 'x-market-id': code, ...headers });

    const stop = (lat: number, name: string, phone: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: phone,
    });

    async function book(
      seller = 'Halal Butcher',
      phone = '+61 400 000 417',
      temperature: 'ambient' | 'chilled' = 'ambient',
    ): Promise<Detail> {
      const created = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `MKT-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, seller, '+61 700 000 000'),
        dropoff: stop(-27.49, 'Recipient', phone),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      return detail((created.body as { id: string }).id);
    }

    async function detail(id: string): Promise<Detail> {
      const read = await get(`/delivery/admin/deliveries/${id}`);
      expect(read.status).toBe(200);
      return read.body as Detail;
    }

    /** Assigns the courier and walks the delivery to the drop-off. */
    async function toDropoff(id: string, steps = ['arrived_at_pickup', 'picked_up']) {
      const assigned = await post(`/delivery/admin/deliveries/${id}/dispatch`, admin.headers, {
        type: 'courier_assigned',
        courierId: courier.accountId,
        vehicle: 'car',
      });
      expect(assigned.status).toBe(200);
      for (const type of steps) {
        const step = await post(`/delivery/courier/deliveries/${id}/events`, courier.headers, {
          type,
        });
        expect(step.status).toBe(200);
      }
    }

    it('numbers deliveries in booking order and finds them by number, phone end, text and seller', async () => {
      const seller = `Seller ${randomUUID().slice(0, 6)}`;
      const digits = String(Math.floor(Math.random() * 9000) + 1000);
      const first = await book(seller, `+61 400 00${digits}`);
      const second = await book(seller);
      expect(second.number).toBeGreaterThan(first.number);
      expect(first.promisedBy > new Date(0).toISOString()).toBe(true);
      expect(first.late).toBe(false);

      const ids = async (query: string) => {
        const page = await get(`/delivery/admin/deliveries?${query}`);
        expect(page.status).toBe(200);
        return (page.body as { items: { id: string; number: number; sellerName: string }[] }).items;
      };
      // Scoped to this seller: other suites book in parallel and would page these rows out.
      const mine = `seller=${encodeURIComponent(seller)}`;
      expect((await ids(`q=%23${first.number}&${mine}`)).map((row) => row.id)).toEqual([first.id]);
      expect((await ids(`q=${first.number}&${mine}`)).map((row) => row.id)).toContain(first.id);
      expect((await ids(`q=%23${second.number}&${mine}`)).map((row) => row.id)).toEqual([
        second.id,
      ]);
      expect((await ids(`q=${digits}&${mine}`)).map((row) => row.id)).toContain(first.id);
      expect((await ids(`q=${first.externalReference.toLowerCase()}`)).map((r) => r.id)).toEqual([
        first.id,
      ]);
      const bySeller = await ids(`seller=${encodeURIComponent(seller.toUpperCase())}`);
      expect(bySeller.map((row) => row.id).sort()).toEqual([first.id, second.id].sort());
      expect(bySeller[0]!.sellerName).toBe(seller);
      // A LIKE wildcard is text, never a pattern.
      expect(await ids('q=%25')).toBeDefined();

      const counts = await get(
        `/delivery/admin/deliveries/counts?seller=${encodeURIComponent(seller)}`,
      );
      expect(counts.status).toBe(200);
      expect(counts.body).toEqual({ byStatus: { DISPATCHING: 2 }, attention: 0 });

      const today = await get(
        `/delivery/admin/deliveries?seller=${encodeURIComponent(seller)}&bookedFrom=2000-01-01&bookedTo=2000-01-02`,
      );
      expect((today.body as { items: unknown[] }).items).toEqual([]);
      const badDay = await get('/delivery/admin/deliveries?bookedFrom=2026-02-30');
      expect(badDay.status).toBe(400);
    });

    it('keeps internal notes and drop-off edits before pickup on the timeline, by whom', async () => {
      const delivery = await book();

      const note = await post(`/delivery/admin/deliveries/${delivery.id}/notes`, admin.headers, {
        body: 'Recipient asked to call on arrival',
      });
      expect(note.status).toBe(201);

      const edited = await post(
        `/delivery/admin/deliveries/${delivery.id}/dropoff`,
        admin.headers,
        {
          contactName: 'Recipient Two',
          notes: 'Unit 4, ring twice',
          expectedVersion: delivery.version,
        },
      );
      expect(edited.status).toBe(200);
      const stale = await post(`/delivery/admin/deliveries/${delivery.id}/dropoff`, admin.headers, {
        contactName: 'Someone',
        expectedVersion: delivery.version,
      });
      expect([stale.status, (stale.body as { code: string }).code]).toEqual([
        409,
        'delivery.conflict',
      ]);

      const read = await detail(delivery.id);
      expect(read.dropoff).toMatchObject({
        contactName: 'Recipient Two',
        notes: 'Unit 4, ring twice',
      });
      expect(read.activity.map((entry) => [entry.kind, entry.body])).toEqual([
        ['dropoff-edited', 'contactName,notes'],
        ['note', 'Recipient asked to call on arrival'],
      ]);
      expect(read.activity[0]!.authorAccountId).toBe(admin.accountId);

      await toDropoff(delivery.id);
      const late = await post(`/delivery/admin/deliveries/${delivery.id}/dropoff`, admin.headers, {
        contactName: 'Too late',
      });
      expect([late.status, (late.body as { code: string }).code]).toEqual([
        422,
        'delivery.edit-after-pickup',
      ]);
    });

    it('marks a delivery failed at the door, re-attempts it, then starts the return', async () => {
      const { id } = await book();
      const early = await post(`/delivery/admin/deliveries/${id}/fail`, admin.headers, {
        reason: 'recipient-not-home',
      });
      expect(early.status).toBe(422);

      await toDropoff(id);
      const failed = await post(`/delivery/admin/deliveries/${id}/fail`, admin.headers, {
        reason: 'recipient-not-home',
        note: 'No answer at the door',
      });
      expect(failed.status).toBe(200);
      expect(failed.body).toMatchObject({ status: 'DELIVERY_FAILED' });
      const attention = await get('/delivery/admin/deliveries?attention=true&limit=100');
      expect((attention.body as { items: { id: string }[] }).items.map((r) => r.id)).toContain(id);

      const again = await post(`/delivery/admin/deliveries/${id}/reattempt`, admin.headers);
      expect(again.status).toBe(200);
      expect(again.body).toMatchObject({
        status: 'PICKED_UP',
        attempt: 2,
        courierId: courier.accountId,
      });

      await post(`/delivery/courier/deliveries/${id}/events`, courier.headers, {
        type: 'delivery_failed',
        reason: 'Still not home',
      });
      const back = await post(`/delivery/admin/deliveries/${id}/return`, admin.headers);
      expect(back.status).toBe(200);
      expect(back.body).toMatchObject({ status: 'RETURNING' });

      const read = await detail(id);
      expect(read.activity.map((entry) => entry.kind)).toEqual([
        'return-started',
        'reattempt-started',
        'marked-failed',
      ]);
      const history = (read as unknown as { history: { type: string; reason?: string }[] }).history;
      // The history keeps the code (the merchant and the courier read it); the note is the
      // admin timeline's alone (Hassan, package 64 M1).
      expect(history.find((entry) => entry.type === 'delivery_failed')?.reason).toBe(
        'recipient-not-home',
      );
      expect(read.activity.find((entry) => entry.kind === 'marked-failed')?.body).toBe(
        'recipient-not-home: No answer at the door',
      );
      const merchantView = await request(app.getHttpServer())
        .get(`/delivery/deliveries/${id}`)
        .set({ 'x-market-id': code, ...merchant.headers });
      expect(merchantView.status).toBe(200);
      expect(JSON.stringify(merchantView.body)).not.toContain('No answer at the door');
    });

    it('books a copy for the same merchant with a -R reference and names it on the original', async () => {
      const original = await book();
      const live = await post(
        `/delivery/admin/deliveries/${original.id}/book-again`,
        admin.headers,
      );
      // Only a delivery that will not arrive can be booked again (Hassan, package 64 M3).
      expect([live.status, (live.body as { code: string }).code]).toEqual([
        409,
        'delivery.not-rebookable',
      ]);
      await toDropoff(original.id);
      await post(`/delivery/admin/deliveries/${original.id}/fail`, admin.headers, {
        reason: 'recipient-not-home',
      });

      const copy = await post(
        `/delivery/admin/deliveries/${original.id}/book-again`,
        admin.headers,
      );
      expect(copy.status).toBe(201);
      const body = copy.body as Detail & { merchantId: string };
      expect(body.externalReference).toBe(`${original.externalReference}-R1`);
      expect(body.merchantId).toBe(merchant.merchantId);
      expect(body.number).toBeGreaterThan(original.number);
      const second = await post(
        `/delivery/admin/deliveries/${original.id}/book-again`,
        admin.headers,
      );
      expect((second.body as Detail).externalReference).toBe(`${original.externalReference}-R2`);

      const read = await detail(original.id);
      expect(
        read.activity.filter((entry) => entry.kind === 'booked-again').map((e) => e.body),
      ).toEqual([String((second.body as Detail).number), String(body.number)]);
    });

    it('requests a credit note on the fee, and refuses a cold-chain credit for an ambient parcel', async () => {
      const ambient = await book();
      // A credit needs a billed delivery: this one arrives first.
      await toDropoff(ambient.id, ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']);
      const pin = (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), ambient.id as Id<'Delivery'>))!
        .recipientPin!;
      const arrived = await post(
        `/delivery/courier/deliveries/${ambient.id}/events`,
        courier.headers,
        { type: 'delivered', proof: { kind: 'pin', pin } },
      );
      expect(arrived.status).toBe(200);
      const refused = await post(
        `/delivery/admin/deliveries/${ambient.id}/credit-requests`,
        admin.headers,
        { share: 'cold-chain' },
      );
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        422,
        'credit.no-cold-chain-fee',
      ]);

      const half = await post(
        `/delivery/admin/deliveries/${ambient.id}/credit-requests`,
        admin.headers,
        { share: 'half', note: 'Late by an hour' },
      );
      expect(half.status).toBe(201);
      const read = (await get(`/delivery/admin/deliveries/${ambient.id}`)).body as {
        quote: { total: { amount: string } };
        activity: { kind: string; body: string }[];
      };
      expect((half.body as { amount: { amount: string } }).amount.amount).toBe(
        String(BigInt(read.quote.total.amount) / 2n),
      );
      expect(read.activity[0]).toMatchObject({
        kind: 'credit-requested',
        body: 'half: Late by an hour',
      });
      const twice = await post(
        `/delivery/admin/deliveries/${ambient.id}/credit-requests`,
        admin.headers,
        { share: 'full' },
      );
      expect([twice.status, (twice.body as { code: string }).code]).toEqual([
        409,
        'credit.already-requested',
      ]);
    });

    it('serves a proof photo to an admin through the API and writes the opening on the timeline', async () => {
      const { id } = await book();
      await toDropoff(id, ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']);
      const uploaded = await request(app.getHttpServer())
        .post(`/delivery/courier/deliveries/${id}/proof-photos`)
        .set({ 'x-market-id': code, ...courier.headers })
        .attach('photo', PNG, { filename: 'door.png', contentType: 'image/png' });
      expect(uploaded.status).toBe(201);
      const { photoRef } = uploaded.body as { photoRef: string };

      const listed = await detail(id);
      expect(listed.proofPhotos.map((photo) => photo.id)).toEqual([photoRef]);

      const photo = await get(`/delivery/admin/deliveries/${id}/proof-photos/${photoRef}`);
      expect(photo.status).toBe(200);
      expect(photo.headers['content-type']).toBe('image/png');
      expect(photo.headers['cache-control']).toBe('no-store');
      expect(Buffer.from(photo.body as Buffer).equals(PNG)).toBe(true);

      const other = await book();
      const elsewhere = await get(
        `/delivery/admin/deliveries/${other.id}/proof-photos/${photoRef}`,
      );
      expect(elsewhere.status).toBe(404);

      expect((await detail(id)).activity.map((entry) => entry.kind)).toEqual(['proof-viewed']);
      // The courier and the merchant reach none of the admin routes.
      for (const headers of [courier.headers, merchant.headers]) {
        const denied = await get(
          `/delivery/admin/deliveries/${id}/proof-photos/${photoRef}`,
          headers,
        );
        expect(denied.status).toBe(401);
      }
    });
  });
});
