import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Id } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import { Client } from 'pg';
import request from 'supertest';
import { DeliveryRecipients } from '../../src/modules/delivery';
import { PurgeCustodyPoints } from '../../src/modules/delivery/application/use-cases/parcel-custody.use-case';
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
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Parcel scanning and the chain of custody (package 93) on the real application and database,
// for both Market fixtures (AU: QR labels, at most 20 parcels; ZZ: Code 128, at most 10): labels
// at booking, scans at pickup and drop-off, the wrong-parcel and required-scan guards, a
// dispatcher's override (audited), "this parcel is for delivery #N", labels as a PDF.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const MAX_PARCELS: Readonly<Record<string, number>> = { AU: 20, ZZ: 10 };
/** `scanning.maxParcelChanges` of each Market fixture. */
const CHANGES: Readonly<Record<string, number>> = { AU: 10, ZZ: 3 };

describe('parcel custody (database integration)', () => {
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
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let otherMerchant: MerchantActor;
    let courier: CourierActor;
    let otherCourier: CourierActor;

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
      const origin = panelHeaders(code).origin;
      admin = await actors.admin(origin);
      dispatcher = await actors.admin(origin, 'dispatcher');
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
    const book = (parcels?: object[], extra: object = {}) =>
      post('/delivery/deliveries', merchant.headers, {
        ...extra,
        externalReference: `order-${randomUUID()}`,
        pickup: stop(-27.47),
        dropoff: stop(-27.49),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
        ...(parcels === undefined ? {} : { parcels }),
      });
    async function assigned(parcels?: object[]): Promise<{ id: string; number: number }> {
      const created = await book(parcels);
      expect(created.status).toBe(201);
      const { id, quote } = created.body as { id: string; quote: { vehicle: string } };
      const dispatched = await post(`/delivery/admin/deliveries/${id}/dispatch`, admin.headers, {
        type: 'courier_assigned',
        courierId: courier.accountId,
        vehicle: quote.vehicle,
      });
      expect(dispatched.status).toBe(200);
      const { rows } = await sql.query<{ number: string }>(
        'SELECT number FROM delivery.deliveries WHERE id = $1',
        [id],
      );
      return { id, number: Number(rows[0]!.number) };
    }
    const report = (id: string, body: object) =>
      post(`/delivery/courier/deliveries/${id}/events`, courier.headers, body);
    const scan = (id: string, stage: string, scans: object[], by: CourierActor = courier) =>
      post(`/delivery/courier/deliveries/${id}/scans`, by.headers, {
        stage,
        scans,
        point: { lat: -27.4912345, lng: 153.0212345 },
      });
    const custody = async (id: string) =>
      (await get(`/delivery/admin/deliveries/${id}/custody`, admin.headers)).body as {
        parcels: { seq: number; code: string; source: string }[];
        guards: Record<string, { state: string; code?: string; missing?: string[] }>;
        entries: {
          step: string;
          code: string | null;
          method: string | null;
          reason: string | null;
          point: unknown;
          actor: { kind: string };
        }[];
      };
    const pinOf = async (id: string) =>
      (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;

    it("labels the parcels at booking: the merchant's barcode or a Drive code", async () => {
      const barcode = `SO-${randomUUID().slice(0, 8)}`;
      const { id } = await assigned([{ barcode }, {}]);
      const view = await custody(id);
      expect(view.parcels.map((p) => [p.seq, p.source])).toEqual([
        [1, 'merchant'],
        [2, 'drive'],
      ]);
      expect(view.parcels[0]!.code).toBe(barcode);
      expect(view.parcels[1]!.code).toMatch(/^MD[0-9A-F]{10}02$/u);
      expect(view.entries.map((e) => e.step)).toEqual(['labelled', 'labelled']);

      const tooMany = await book(Array.from({ length: MAX_PARCELS[code]! + 1 }, () => ({})));
      expect([tooMany.status, (tooMany.body as { code: string }).code]).toEqual([
        422,
        'parcel.too-many',
      ]);
    });

    it('blocks pickup after a wrong parcel until a dispatcher overrides', async () => {
      const { id } = await assigned([{ barcode: `A-${randomUUID().slice(0, 8)}` }, {}]);
      const [first, second] = (await custody(id)).parcels;
      expect((await report(id, { type: 'arrived_at_pickup' })).status).toBe(200);

      const read = await scan(id, 'pickup', [
        { code: first!.code, method: 'camera' },
        { code: 'NOT-OURS-1', method: 'camera' },
      ]);
      expect(read.status).toBe(200);
      expect(read.body).toEqual({
        matched: [first!.code],
        missing: [second!.code],
        extra: [{ code: 'NOT-OURS-1' }],
        complete: false,
      });
      const refused = await report(id, { type: 'picked_up' });
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        422,
        'parcel.wrong-parcel',
      ]);

      const typed = await scan(id, 'pickup', [{ code: second!.code, method: 'manual' }]);
      expect((typed.body as { code: string }).code).toBe('parcel.reason-required');
      const fixed = await scan(id, 'pickup', [
        { code: second!.code, method: 'manual', reason: 'Label wet' },
      ]);
      expect(fixed.body).toMatchObject({ missing: [], complete: true });
      // The right parcels do not clear the wrong one: a dispatcher checks and overrides.
      expect(((await report(id, { type: 'picked_up' })).body as { code: string }).code).toBe(
        'parcel.wrong-parcel',
      );
      const lifted = await post(
        `/delivery/admin/deliveries/${id}/custody/override`,
        dispatcher.headers,
        { stage: 'pickup', reason: 'Other order parcel left at the shop' },
      );
      expect(lifted.status).toBe(200);
      expect((await report(id, { type: 'picked_up' })).status).toBe(200);

      const parcels = await get(`/delivery/courier/deliveries/${id}/parcels`, courier.headers);
      expect(parcels.body).toMatchObject({
        policy: { pickup: 'optional', dropoff: 'optional', allowManualEntry: true },
        parcels: [
          { pickedUp: true, droppedOff: false },
          { pickedUp: true, droppedOff: false },
        ],
        guards: { pickup: { state: 'ok' }, dropoff: { state: 'ok' } },
      });
      const { rows } = await sql.query<{ step: string; method: string; lat: number }>(
        `SELECT step, method, lat FROM delivery.custody_events
          WHERE delivery_id = $1 AND stage = 'pickup' ORDER BY at, id`,
        [id],
      );
      expect(rows).toEqual([
        { step: 'scanned', method: 'camera', lat: -27.49123 },
        { step: 'wrong_parcel', method: 'camera', lat: -27.49123 },
        { step: 'scanned', method: 'manual', lat: -27.49123 },
        { step: 'override', method: null, lat: null },
      ]);
      // Only the job's courier: another answers not found.
      const stranger = await get(
        `/delivery/courier/deliveries/${id}/parcels`,
        otherCourier.headers,
      );
      expect(stranger.status).toBe(404);
      const wrongStage = await scan(id, 'pickup', [{ code: first!.code, method: 'camera' }]);
      expect((wrongStage.body as { code: string }).code).toBe('parcel.wrong-stage');
    });

    it("names the courier's other job a parcel belongs to", async () => {
      const other = await assigned([{ barcode: `B-${randomUUID().slice(0, 8)}` }]);
      const { id } = await assigned();
      const otherCode = (await custody(other.id)).parcels[0]!.code;
      for (const target of [other.id, id]) {
        await report(target, { type: 'arrived_at_pickup' });
        await report(target, { type: 'picked_up' });
      }
      await report(id, { type: 'arrived_at_dropoff' });
      const read = await scan(id, 'dropoff', [{ code: otherCode, method: 'camera' }]);
      expect(read.body).toMatchObject({
        extra: [{ code: otherCode, otherDeliveryNumber: other.number }],
        complete: false,
      });
      const pin = await pinOf(id);
      const refused = await report(id, { type: 'delivered', proof: { kind: 'pin', pin } });
      expect((refused.body as { code: string }).code).toBe('parcel.wrong-parcel');
      // The refusal did not use a PIN attempt: the dispatcher overrides and the PIN works.
      const notByCourier = await post(
        `/delivery/admin/deliveries/${id}/custody/override`,
        dispatcher.headers,
        { stage: 'dropoff', reason: '' },
      );
      expect(notByCourier.status).toBe(400);
      const lifted = await post(
        `/delivery/admin/deliveries/${id}/custody/override`,
        dispatcher.headers,
        { stage: 'dropoff', reason: 'Checked by phone: right parcel handed over' },
      );
      expect(lifted.status).toBe(200);
      expect((lifted.body as { guards: object }).guards).toMatchObject({
        dropoff: { state: 'ok' },
      });
      const again = await post(
        `/delivery/admin/deliveries/${id}/custody/override`,
        dispatcher.headers,
        { stage: 'dropoff', reason: 'twice' },
      );
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        409,
        'parcel.override-not-needed',
      ]);
      expect((await report(id, { type: 'delivered', proof: { kind: 'pin', pin } })).status).toBe(
        200,
      );
      const { rows } = await sql.query<{ action: string }>(
        `SELECT action FROM platform.audit_log WHERE target_id = $1 AND action LIKE 'delivery.custody%'`,
        [id],
      );
      expect(rows).toEqual([{ action: 'delivery.custody.overridden' }]);
      const view = await custody(id);
      expect(view.entries.map((e) => e.step)).toEqual([
        'labelled',
        'handed_to_courier',
        'wrong_parcel',
        'override',
        'handed_to_recipient',
      ]);
    });

    it("requires every drop-off scan where the merchant's override asks for it", async () => {
      const change = await post('/settings/admin/operations/changes', admin.headers, {
        section: 'scanning',
        values: {
          'delivery.scanning.merchants': { [merchant.merchantId]: { dropoff: 'required' } },
        },
      });
      expect(change.status).toBe(201);
      const { id } = await assigned([{}, {}]);
      const [first, second] = (await custody(id)).parcels;
      for (const type of ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']) {
        await report(id, { type });
      }
      await scan(id, 'dropoff', [{ code: first!.code, method: 'camera' }]);
      const pin = await pinOf(id);
      const refused = await report(id, { type: 'delivered', proof: { kind: 'pin', pin } });
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        422,
        'parcel.scan-required',
      ]);
      expect((await custody(id)).guards['dropoff']).toEqual({
        state: 'blocked',
        code: 'parcel.scan-required',
        missing: [second!.code],
      });
      await scan(id, 'dropoff', [{ code: second!.code, method: 'camera' }]);
      expect((await report(id, { type: 'delivered', proof: { kind: 'pin', pin } })).status).toBe(
        200,
      );
      // Back to the file's rules for the other tests of this Market.
      await post('/settings/admin/operations/changes', admin.headers, {
        section: 'scanning',
        values: null,
      });
    });

    it("treats a code shared with the courier's other job as a wrong parcel", async () => {
      const shared = `SHARED-${randomUUID().slice(0, 8)}`;
      const other = await assigned([{ barcode: shared }]);
      const { id } = await assigned([{ barcode: shared }]);
      await report(id, { type: 'arrived_at_pickup' });
      const read = await scan(id, 'pickup', [{ code: shared, method: 'camera' }]);
      expect(read.body).toEqual({
        matched: [],
        missing: [shared],
        extra: [{ code: shared, otherDeliveryNumber: other.number }],
        complete: false,
      });
    });

    it('refuses scans past the cap of a stage', async () => {
      const { id } = await assigned();
      await report(id, { type: 'arrived_at_pickup' });
      const cap = 4 * MAX_PARCELS[code]! + 20;
      for (let sent = 0; sent < cap; sent += 50) {
        const batch = Array.from({ length: Math.min(50, cap - sent) }, (_, i) => ({
          code: `X${sent + i}`,
          method: 'camera',
        }));
        expect((await scan(id, 'pickup', batch)).status).toBe(200);
      }
      const over = await scan(id, 'pickup', [{ code: 'ONE-MORE', method: 'camera' }]);
      expect([over.status, (over.body as { code: string }).code]).toEqual([
        429,
        'parcel.too-many-scans',
      ]);
    });

    it("clears the courier's position after the Market's retention", async () => {
      const { id } = await assigned();
      await report(id, { type: 'arrived_at_pickup' });
      await scan(id, 'pickup', [{ code: 'OLD-1', method: 'camera' }]);
      // Only the owner may move a log entry back in time; the application never can.
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        await owner.query(
          `UPDATE delivery.custody_events SET at = at - interval '400 days' WHERE delivery_id = $1`,
          [id],
        );
      } finally {
        await owner.end();
      }
      const purge = app.get(PurgeCustodyPoints, { strict: false });
      const done = await purge.execute(testCallContext(marketOf(code), 'system'), {});
      expect(done.ok && done.value).toBeGreaterThanOrEqual(1);
      const { rows } = await sql.query<{ lat: number | null }>(
        `SELECT lat FROM delivery.custody_events WHERE delivery_id = $1 AND stage = 'pickup'`,
        [id],
      );
      expect(rows).toEqual([{ lat: null }]);
    });

    it('prints the labels as a PDF for the panel and the merchant', async () => {
      const { id } = await assigned([{}, {}, {}]);
      const panel = await get(`/delivery/admin/deliveries/${id}/labels.pdf`, admin.headers)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });
      expect(panel.status).toBe(200);
      expect(panel.headers['content-type']).toBe('application/pdf');
      const pdf = (panel.body as Buffer).toString('latin1');
      expect(pdf.startsWith('%PDF-1.4')).toBe(true);
      expect(pdf).toContain('/Count 3');
      expect(pdf).not.toContain('Example St');
      expect((await get(`/delivery/deliveries/${id}/labels.pdf`, merchant.headers)).status).toBe(
        200,
      );
      expect(
        (await get(`/delivery/deliveries/${id}/labels.pdf`, otherMerchant.headers)).status,
      ).toBe(404);
    });

    it('lets the merchant set the parcels after booking, until the courier scans one', async () => {
      const put = (id: string, headers: object, body: object) =>
        request(server())
          .put(`/delivery/deliveries/${id}/parcels`)
          .set({ 'x-market-id': code, ...headers })
          .send(body);
      const { id } = await assigned();
      const [booked] = (await custody(id)).parcels;
      const barcode = `BOX-${randomUUID().slice(0, 8)}`;
      const set = await put(id, merchant.headers, { parcels: [{}, { barcode }, {}] });
      expect(set.status).toBe(200);
      const body = set.body as {
        parcels: { seq: number; code: string; source: string }[];
        changed: boolean;
      };
      expect(body.changed).toBe(true);
      expect(body.parcels.map((p) => [p.seq, p.source])).toEqual([
        [1, 'drive'],
        [2, 'merchant'],
        [3, 'drive'],
      ]);
      // Parcel 1 keeps its Drive code: a label printed at booking stays right.
      expect(body.parcels[0]!.code).toBe(booked!.code);
      const view = await custody(id);
      expect(view.parcels.map((p) => p.code)).toEqual(body.parcels.map((p) => p.code));
      expect(view.entries.filter((e) => e.step === 'labelled')).toHaveLength(4);

      const again = await put(id, merchant.headers, { parcels: [{}, { barcode }, {}] });
      expect([again.status, (again.body as { changed: boolean }).changed]).toEqual([200, false]);
      const codeOf = (answer: { body: unknown }) => (answer.body as { code: string }).code;
      expect(codeOf(await put(id, merchant.headers, { parcels: [{ barcode }, { barcode }] }))).toBe(
        'parcel.duplicate-code',
      );
      const tooMany = Array.from({ length: MAX_PARCELS[code]! + 1 }, () => ({}));
      expect(codeOf(await put(id, merchant.headers, { parcels: tooMany }))).toBe('parcel.too-many');
      expect((await put(id, merchant.headers, { parcels: [] })).status).toBe(400);
      expect((await put(id, otherMerchant.headers, { parcels: [{}] })).status).toBe(404);
      // The Market caps how often the list changes (AU 10, ZZ 3); the booking's list is the first.
      for (let change = 2; change <= CHANGES[code]!; change += 1) {
        const next = await put(id, merchant.headers, {
          parcels: Array.from({ length: change % 2 === 0 ? 2 : 3 }, () => ({})),
        });
        expect(next.status).toBe(200);
      }
      const capped = await put(id, merchant.headers, { parcels: [{}, { barcode }, {}, {}] });
      expect([capped.status, codeOf(capped)]).toEqual([409, 'parcel.too-many-changes']);
      // The list as it stands is still answered (a retry after a lost answer), without a write.
      const current = CHANGES[code]! % 2 === 0 ? [{}, {}] : [{}, {}, {}];
      const retry = await put(id, merchant.headers, { parcels: current });
      expect([retry.status, (retry.body as { changed: boolean }).changed]).toEqual([200, false]);

      expect((await report(id, { type: 'arrived_at_pickup' })).status).toBe(200);
      expect(
        (await scan(id, 'pickup', [{ code: body.parcels[0]!.code, method: 'camera' }])).status,
      ).toBe(200);
      const locked = await put(id, merchant.headers, { parcels: [{}] });
      expect([locked.status, codeOf(locked)]).toEqual([409, 'parcel.locked']);
      const same = await put(id, merchant.headers, { parcels: current });
      expect([same.status, (same.body as { changed: boolean }).changed]).toEqual([200, false]);

      // The database refuses too, whoever asks (Hassan M1): a scanned delivery keeps its parcels.
      const owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      try {
        await expect(
          owner.query('DELETE FROM delivery.parcels WHERE delivery_id = $1', [id]),
        ).rejects.toThrow(/scanned delivery/u);
      } finally {
        await owner.end();
      }
      expect((await custody(id)).parcels).toHaveLength(current.length);
    });

    it('takes the parcels with the ready signal, and marks nothing ready when they are refused', async () => {
      const ready = (id: string, body?: object) => {
        const call = request(server())
          .post(`/delivery/deliveries/${id}/ready`)
          .set({ 'x-market-id': code, ...merchant.headers });
        return body === undefined ? call : call.send(body);
      };
      const created = await book();
      expect(created.status).toBe(201);
      const { id } = created.body as { id: string };

      const tooMany = Array.from({ length: MAX_PARCELS[code]! + 1 }, () => ({}));
      const refused = await ready(id, { parcels: tooMany });
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        422,
        'parcel.too-many',
      ]);

      const marked = await ready(id, { parcels: [{}, {}] });
      expect(marked.status).toBe(200);
      expect(marked.body).toMatchObject({ deliveryId: id, changed: true });
      expect((marked.body as { parcels: unknown[] }).parcels).toHaveLength(2);
      expect((await custody(id)).parcels).toHaveLength(2);

      // Without parcels the signal is as before: no `parcels` in the answer.
      const repeat = await ready(id);
      expect(repeat.status).toBe(200);
      expect(repeat.body).toMatchObject({ changed: false });
      expect(repeat.body).not.toHaveProperty('parcels');
    });

    it("prints the booking's display reference when it gives one, else its own reference", async () => {
      const pdfOf = async (id: string): Promise<string> => {
        const answer = await get(`/delivery/deliveries/${id}/labels.pdf`, merchant.headers)
          .buffer(true)
          .parse((res, done) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk: Buffer) => chunks.push(chunk));
            res.on('end', () => done(null, Buffer.concat(chunks)));
          });
        expect(answer.status).toBe(200);
        return (answer.body as Buffer).toString('latin1');
      };
      const shown = await book(undefined, { displayReference: 'SHOP-1042' });
      expect(shown.status).toBe(201);
      const withDisplay = await pdfOf((shown.body as { id: string }).id);
      expect(withDisplay).toContain('Ref SHOP-1042');
      expect(withDisplay).not.toContain('Ref order-');
      const plain = await book();
      expect(plain.status).toBe(201);
      expect(await pdfOf((plain.body as { id: string }).id)).toContain('Ref order-');
    });
  });
});
