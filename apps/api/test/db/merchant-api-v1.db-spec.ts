import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { TestActors, type AdminActor, type MerchantActor } from './actor-support';
import { testDatabaseUrl } from './test-database';

// The public merchant API v1 (package 104) on the real application and database, for both
// Market fixtures: a merchant key reads its account, quotes, books under an Idempotency-Key
// (replayed, refused when reused with another body), lists, reads, changes the instructions and
// cancels its deliveries; refusals are RFC 9457 problems; an admin narrows a key's scopes and
// limit; the ZZ fixture is a sandbox whose simulated courier walks a delivery to DELIVERED, and
// AU refuses the simulator.

/** The fields of v1 answers these tests read. */
interface V1Body {
  readonly id: string;
  readonly keyId: string;
  readonly status: string | number;
  readonly code: string;
  readonly total: { readonly amount: string };
  readonly data: readonly { readonly id: string }[];
  readonly hasMore: boolean;
  readonly dropoff: { readonly notes?: string };
  readonly errors: readonly unknown[];
  readonly items: readonly unknown[];
}
const bodyOf = (response: { readonly body: unknown }): V1Body => response.body as V1Body;

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };

describe('merchant API v1 (database integration)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
    }));
  });

  afterAll(async () => {
    await app.close();
  });

  const stop = (code: string, lat: number) => ({
    address: '1 Example St',
    postcode: POSTCODE[code]!,
    point: { lat, lng: 153.02 },
    contactName: 'Sam',
    contactPhone: '+61 400 000 000',
  });
  const parcel = { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' };
  const booking = (code: string, reference: string) => ({
    externalReference: reference,
    pickup: stop(code, -27.47),
    dropoff: stop(code, -27.49),
    parcel,
    mode: 'on_demand',
  });
  const server = () => request(app.getHttpServer());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    let admin: AdminActor;
    let merchant: MerchantActor;
    let other: MerchantActor;
    let limited: MerchantActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      merchant = await actors.merchant(admin, `Store ${randomUUID()}`);
      other = await actors.merchant(admin, `Store ${randomUUID()}`);
      limited = await actors.merchant(admin, `Store ${randomUUID()}`);
    });

    const as = (actor: MerchantActor) => ({ 'x-market-id': code, ...actor.headers });

    it("answers the key's account with every scope by default, and rate-limit headers", async () => {
      const me = await server().get('/v1/me').set(as(merchant));
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({
        object: 'api_key',
        merchantId: merchant.merchantId,
        mode: code === 'ZZ' ? 'test' : 'live',
        scopes: [
          'quotes:write',
          'deliveries:read',
          'deliveries:write',
          'webhooks:read',
          'webhooks:write',
        ],
      });
      expect(Number(me.headers['ratelimit-limit'])).toBeGreaterThan(0);
    });

    it('quotes, books once under an Idempotency-Key, replays it and refuses its reuse', async () => {
      const quote = await server()
        .post('/v1/quotes')
        .set(as(merchant))
        .send({
          pickup: { postcode: POSTCODE[code], point: { lat: -27.47, lng: 153.02 } },
          dropoff: { postcode: POSTCODE[code], point: { lat: -27.49, lng: 153.02 } },
          parcel,
          mode: 'on_demand',
        });
      expect(quote.status).toBe(200);
      expect(bodyOf(quote).total.amount).toMatch(/^[0-9]+$/u);

      const key = randomUUID();
      const body = {
        ...booking(code, `shop-${randomUUID()}`),
        expectedTotal: bodyOf(quote).total.amount,
      };
      const first = await server()
        .post('/v1/deliveries')
        .set(as(merchant))
        .set('Idempotency-Key', key)
        .send(body);
      expect(first.status).toBe(201);
      expect(first.body).not.toHaveProperty('courierId');
      const replay = await server()
        .post('/v1/deliveries')
        .set(as(merchant))
        .set('Idempotency-Key', key)
        .send(body);
      expect(replay.status).toBe(201);
      expect(replay.headers['idempotent-replayed']).toBe('true');
      expect(bodyOf(replay).id).toBe(bodyOf(first).id);
      const reused = await server()
        .post('/v1/deliveries')
        .set(as(merchant))
        .set('Idempotency-Key', key)
        .send({ ...body, externalReference: `shop-${randomUUID()}` });
      expect(reused.status).toBe(422);
      expect(reused.headers['content-type']).toMatch(/application\/problem\+json/u);
      expect(reused.body).toMatchObject({ status: 422, code: 'idempotency.key-reused' });
    });

    it('lists, reads, changes instructions and cancels; another merchant sees a 404 problem', async () => {
      const reference = `shop-${randomUUID()}`;
      const created = await server()
        .post('/v1/deliveries')
        .set(as(merchant))
        .send(booking(code, reference));
      expect(created.status).toBe(201);
      const id = bodyOf(created).id;

      const page = await server().get('/v1/deliveries').query({ limit: 1 }).set(as(merchant));
      expect(page.status).toBe(200);
      expect(bodyOf(page).data).toHaveLength(1);
      expect(bodyOf(page).hasMore).toBe(true);
      const byReference = await server()
        .get('/v1/deliveries')
        .query({ external_reference: reference })
        .set(as(merchant));
      expect(bodyOf(byReference).data.map((row) => row.id)).toEqual([id]);

      const changed = await server()
        .patch(`/v1/deliveries/${id}/instructions`)
        .set(as(merchant))
        .send({ notes: 'Leave at the side gate' });
      expect(changed.status).toBe(200);
      expect(bodyOf(changed).dropoff.notes).toBe('Leave at the side gate');

      const hidden = await server().get(`/v1/deliveries/${id}`).set(as(other));
      expect(hidden.status).toBe(404);
      expect(hidden.body).toMatchObject({ code: 'delivery.not-found', status: 404 });

      const noProof = await server().get(`/v1/deliveries/${id}/proof`).set(as(merchant));
      expect(noProof.status).toBe(404);

      const cancelled = await server()
        .post(`/v1/deliveries/${id}/cancel`)
        .set(as(merchant))
        .send({ reason: 'Customer changed their mind' });
      expect(cancelled.status).toBe(200);
      expect(bodyOf(cancelled).status).toBe('CANCELLED');
    });

    it('refuses a bad body as a 400 problem naming the fields', async () => {
      const bad = await server().post('/v1/deliveries').set(as(merchant)).send({ parcel: 1 });
      expect(bad.status).toBe(400);
      expect(bodyOf(bad).code).toBe('validation.failed');
      expect(bodyOf(bad).errors.length).toBeGreaterThan(0);
    });

    it("narrows a key's scopes and limit by an admin, audited, and enforces them", async () => {
      const me = await server().get('/v1/me').set(as(limited));
      const keyId = bodyOf(me).keyId;
      const set = await server()
        .put(`/merchant-api/admin/merchants/${limited.merchantId}/keys/${keyId}/profile`)
        .set({ 'x-market-id': code, ...admin.headers })
        .send({ scopes: ['quotes:write'], requestsPerMinute: 2 });
      expect(set.status).toBe(200);
      const listed = await server()
        .get(`/merchant-api/admin/merchants/${limited.merchantId}/keys`)
        .set({ 'x-market-id': code, ...admin.headers });
      expect(bodyOf(listed).items).toEqual([
        expect.objectContaining({ keyId, scopes: ['quotes:write'], requestsPerMinute: 2 }),
      ]);

      const denied = await server().get('/v1/deliveries').set(as(limited));
      expect(denied.status).toBe(403);
      expect(bodyOf(denied).code).toBe('api.scope-missing');
      // The first /v1/me counted one; a refused scope is not counted; the second is the last.
      expect((await server().get('/v1/me').set(as(limited))).status).toBe(200);
      const over = await server().get('/v1/me').set(as(limited));
      expect(over.status).toBe(429);
      expect(bodyOf(over).code).toBe('api.rate-limited');
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    });

    it("holds a key's scopes on the older merchant routes too (Hassan H1)", async () => {
      const readOnly = await new TestActors(app, code).merchant(admin, `Store ${randomUUID()}`);
      const me = await server().get('/v1/me').set(as(readOnly));
      const keyId = bodyOf(me).keyId;
      const set = await server()
        .put(`/merchant-api/admin/merchants/${readOnly.merchantId}/keys/${keyId}/profile`)
        .set({ 'x-market-id': code, ...admin.headers })
        .send({ scopes: ['deliveries:read'], requestsPerMinute: null });
      expect(set.status).toBe(200);

      const book = await server()
        .post('/delivery/deliveries')
        .set(as(readOnly))
        .send(booking(code, `shop-${randomUUID()}`));
      expect(book.status).toBe(403);
      expect(bodyOf(book).code).toBe('api.scope-missing');
      const subscribe = await server()
        .post('/notifications/webhook-subscriptions')
        .set(as(readOnly))
        .send({ url: 'https://hooks.example.com/drive', eventTypes: ['delivery.created'] });
      expect(subscribe.status).toBe(403);
      const list = await server().get('/notifications/webhook-subscriptions').set(as(readOnly));
      expect(list.status).toBe(403);
      // A full key still uses the older routes, so the marketplace keeps working.
      const full = await server()
        .post('/delivery/deliveries')
        .set(as(merchant))
        .send(booking(code, `shop-${randomUUID()}`));
      expect([200, 201]).toContain(full.status);
    });

    it('simulates a courier only in the sandbox Market', async () => {
      const created = await server()
        .post('/v1/deliveries')
        .set(as(merchant))
        .send(booking(code, `shop-${randomUUID()}`));
      const id = bodyOf(created).id;
      const advance = () =>
        server()
          .post(`/v1/sandbox/deliveries/${id}/advance`)
          .set(as(merchant))
          .send({ step: 'next' });
      if (code !== 'ZZ') {
        const refused = await advance();
        expect(refused.status).toBe(403);
        expect(bodyOf(refused).code).toBe('api.sandbox-only');
        return;
      }
      let status = String(bodyOf(created).status);
      for (let i = 0; i < 8 && status !== 'DELIVERED'; i += 1) {
        const step = await advance();
        expect(step.status).toBe(200);
        status = String(bodyOf(step).status);
      }
      expect(status).toBe('DELIVERED');
      const proof = await server().get(`/v1/deliveries/${id}/proof`).set(as(merchant));
      expect(proof.body).toMatchObject({ object: 'proof_of_delivery', method: 'pin' });
    });
  });
});
