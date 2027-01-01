import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok } from '@mondapac-drive/shared-kernel';
import type { Clock, MarketContext } from '@mondapac-drive/shared-kernel';
import request from 'supertest';
import {
  ACCOUNT_REPOSITORY,
  type AccountRepository,
} from '../../src/modules/identity/application/ports/account.repository';
import {
  INVITATION_REPOSITORY,
  type InvitationRepository,
} from '../../src/modules/identity/application/ports/invitation.repository';
import { INVITATION_TOKENS } from '../../src/modules/identity/application/ports/second-factor-tokens';
import {
  LINK_TOKENS,
  type LinkTokens,
} from '../../src/modules/identity/application/ports/link-secrets';
import {
  ONE_TIME_LINK_REPOSITORY,
  type OneTimeLinkRepository,
} from '../../src/modules/identity/application/ports/one-time-link.repository';
import {
  IDENTITY_MARKET_POLICY,
  type IdentityMarketPolicy,
} from '../../src/modules/identity/application/ports/identity-market-policy';
import { GEOCODER } from '../../src/modules/delivery/application/ports';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { MemoryRateLimitCounters } from '../support/memory-rate-limit-counters';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { TestActors, type AdminActor } from './actor-support';
import { testDatabaseUrl } from './test-database';

// The merchant portal (package 106) on the real application and database, for both Market
// fixtures: AU signs up with approval and an ABN, ZZ opens at once. The mail handler is stood in
// for by issuing the link's token as it would.

interface Body {
  readonly code: string;
  readonly csrfToken: string;
  readonly merchantState: string;
  readonly id: string;
  readonly key: string;
  readonly keyId: string;
  readonly deliveryId: string;
  readonly role: string;
  readonly merchant: { readonly id: string; readonly state: string };
  readonly items: readonly { readonly merchantId: string; readonly id: string }[];
  readonly data: readonly { readonly id: string }[];
  readonly members: readonly { readonly accountId: string; readonly role: string }[];
  readonly rows: readonly {
    readonly ok: boolean;
    readonly deliveryId?: string;
    readonly error?: { readonly code: string; readonly field?: string };
  }[];
}
const bodyOf = (response: { readonly body: unknown }): Body => response.body as Body;

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const PASSWORD = 'correct horse battery staple 106';
const ABN = '51 824 753 556';

/** The authenticator app's code for a base32 secret at a time (RFC 6238, SHA-1, 6 digits). */
function totp(secret: string, epochMilliseconds: number): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/=+$/u, '')]
    .map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0'))
    .join('');
  const key = Buffer.from((bits.match(/.{8}/gu) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(epochMilliseconds / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

interface Session {
  readonly headers: Readonly<Record<string, string>>;
}

describe('merchant portal (database integration)', () => {
  let app: NestExpressApplication;

  const server = () => request(app.getHttpServer());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const approval = code === 'AU';
    const origin = { origin: panelHeaders(code).origin, 'sec-fetch-site': 'same-origin' };
    const anonymous = { 'x-market-id': code, ...origin };
    const email = (who: string) => `${who}-${code.toLowerCase()}-${randomUUID()}@example.com`;
    const ownerEmail = email('owner');
    let market: MarketContext;
    let admin: AdminActor;
    let owner: Session;
    let merchantId: string;
    let deliveryId: string;

    afterAll(async () => {
      await app.close();
    });

    const get = <T>(token: symbol): T => app.get<T>(token, { strict: false });

    const inUnit = async <T>(work: () => Promise<T>): Promise<T> => {
      const done = await get<UnitOfWork>(UNIT_OF_WORK).run(market, async () => ok(await work()));
      if (!done.ok) throw new Error('unit failed');
      return done.value;
    };

    const accountOf = async (address: string) => {
      const account = await get<AccountRepository>(ACCOUNT_REPOSITORY).findByEmail(
        market,
        'merchant-user',
        address,
      );
      if (account === null) throw new Error('no account');
      return account;
    };

    const verificationToken = (address: string) =>
      inUnit(async () => {
        const links = get<OneTimeLinkRepository>(ONE_TIME_LINK_REPOSITORY);
        const account = await accountOf(address);
        const link = await links.findFor(market, account.state.id, 'verify-email');
        const minted = get<LinkTokens>(LINK_TOKENS).issue();
        const issued = link!.issue(minted.tokenHash, get<Clock>(CLOCK).now(), 60);
        if (!issued.ok) throw new Error('link not issuable');
        await links.save(market, link!);
        return minted.token;
      });

    const invitationToken = (address: string) =>
      inUnit(async () => {
        const invitations = get<InvitationRepository>(INVITATION_REPOSITORY);
        const invitation = await invitations.findPendingFor(market, 'merchant-user', address);
        const minted = get<LinkTokens>(INVITATION_TOKENS).issue();
        const sent = invitation!.dispatch(minted.tokenHash, get<Clock>(CLOCK).now(), 60);
        if (!sent.ok) throw new Error('invitation not dispatchable');
        await invitations.save(market, invitation!);
        return minted.token;
      });

    const signUp = (address: string, name: string) =>
      server()
        .post('/merchant-portal/public/sign-up')
        .set(anonymous)
        .send({
          businessName: name,
          businessNumber: approval ? ABN : null,
          displayName: 'Sam Owner',
          email: address,
          password: PASSWORD,
        });

    const signIn = async (address: string): Promise<Session> => {
      const response = await server()
        .post('/identity/merchant-user/sign-in')
        .set(anonymous)
        .send({ email: address, password: PASSWORD });
      expect(response.body).toMatchObject({ code: 'signed-in' });
      const cookie = (response.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      return { headers: { ...anonymous, cookie, 'x-csrf-token': bodyOf(response).csrfToken } };
    };

    const join = async (by: Session, role: string): Promise<Session> => {
      const address = email(role);
      const invited = await server()
        .post('/merchant-portal/team/invitations')
        .set(by.headers)
        .send({ email: address, role });
      expect(invited.status).toBe(201);
      const accepted = await server()
        .post('/merchant-portal/public/accept-invitation')
        .set(anonymous)
        .send({
          token: await invitationToken(address),
          displayName: 'Team Member',
          password: PASSWORD,
        });
      expect(accepted.body).toEqual({ code: 'accepted' });
      return signIn(address);
    };

    const stop = (lat: number) => ({
      address: '1 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: 'Sam',
      contactPhone: '+61 400 000 000',
    });
    const parcel = { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' };
    const booking = (reference: string) => ({
      externalReference: reference,
      pickup: stop(-27.47),
      dropoff: stop(-27.49),
      parcel,
      mode: 'on_demand',
    });
    const book = (by: Session) =>
      server()
        .post('/merchant-portal/deliveries')
        .set(by.headers)
        .send(booking(`shop-${randomUUID()}`));

    // Every request counts from nothing: the anonymous limit is per client address, and this
    // spec signs in more often than one address may (the limiter has its own specs).
    beforeAll(async () => {
      ({ app } = await createTestApp({
        panelOrigins: true,
        env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
        override: (builder) =>
          builder
            .overrideProvider(RATE_LIMIT_COUNTERS)
            .useValue({
              consume: (...args: Parameters<MemoryRateLimitCounters['consume']>) =>
                new MemoryRateLimitCounters().consume(...args),
            })
            // No geocoding vendor in tests: a file's addresses are all placed here.
            .overrideProvider(GEOCODER)
            .useValue({
              locate: () => Promise.resolve({ point: { lat: -27.47, lng: 153.02 } }),
            }),
      }));
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      market = actors.market;
      admin = await actors.admin(panelHeaders(code).origin);
    });

    it('signs a store up with one answer for a new and a known address', async () => {
      const first = await signUp(ownerEmail, `Portal ${randomUUID()}`);
      expect(first.status).toBe(202);
      const again = await signUp(ownerEmail, `Portal ${randomUUID()}`);
      expect(again.status).toBe(202);
      expect(again.body).toEqual(first.body);

      const early = await server()
        .post('/identity/merchant-user/sign-in')
        .set(anonymous)
        .send({ email: ownerEmail, password: PASSWORD });
      expect(early.body).not.toHaveProperty('csrfToken');

      const verified = await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token: await verificationToken(ownerEmail) });
      expect(verified.body).toEqual({
        merchantState: approval ? 'pending-approval' : 'active',
      });
    });

    it('holds a pending store back until an admin approves it', async () => {
      owner = await signIn(ownerEmail);
      const me = await server().get('/merchant-portal/me').set(owner.headers);
      expect(me.status).toBe(200);
      expect(bodyOf(me).role).toBe('merchant-owner');
      merchantId = bodyOf(me).merchant.id;

      if (approval) {
        expect((await book(owner)).status).toBe(403);
        const waiting = await server()
          .get('/merchant-portal/admin/merchants')
          .query({ state: 'pending-approval' })
          .set({ 'x-market-id': code, ...admin.headers });
        expect(waiting.status).toBe(200);
        expect(JSON.stringify(waiting.body)).toContain(ownerEmail);
        const approved = await server()
          .post(`/merchant-portal/admin/merchants/${merchantId}/approve`)
          .set({ 'x-market-id': code, ...admin.headers })
          .send({});
        expect(approved.status).toBeLessThan(300);
      }
    });

    it('books, lists, searches and reads a delivery, hidden from another store', async () => {
      const created = await book(owner);
      expect(created.status).toBe(201);
      deliveryId = bodyOf(created).id;
      const listed = await server()
        .get('/merchant-portal/deliveries')
        .query({ limit: 10, from: '2000-01-01' })
        .set(owner.headers);
      expect(listed.status).toBe(200);
      expect(bodyOf(listed).data.map((row) => row.id)).toContain(deliveryId);
      const detail = await server()
        .get(`/merchant-portal/deliveries/${deliveryId}`)
        .set(owner.headers);
      expect(detail.status).toBe(200);
      expect(detail.body).toHaveProperty('timeline');
      expect(detail.body).toHaveProperty('trackingUrl');

      // The prefill is a booking body: sending it back books again.
      const prefill = await server()
        .post(`/merchant-portal/deliveries/${deliveryId}/book-again`)
        .set(owner.headers)
        .send({});
      expect(prefill.status).toBe(200);
      const rebooked = await server()
        .post('/merchant-portal/deliveries')
        .set(owner.headers)
        .send(prefill.body as object);
      expect(rebooked.body).toHaveProperty('id');
      expect(rebooked.status).toBe(201);

      const otherEmail = email('other');
      await signUp(otherEmail, `Other ${randomUUID()}`);
      await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token: await verificationToken(otherEmail) });
      const other = await signIn(otherEmail);
      if (approval) {
        const me = await server().get('/merchant-portal/me').set(other.headers);
        await server()
          .post(`/merchant-portal/admin/merchants/${bodyOf(me).merchant.id}/approve`)
          .set({ 'x-market-id': code, ...admin.headers })
          .send({});
      }
      const hidden = await server()
        .get(`/merchant-portal/deliveries/${deliveryId}`)
        .set(other.headers);
      expect(hidden.status).toBe(404);
      const cancel = await server()
        .post(`/merchant-portal/deliveries/${deliveryId}/cancel`)
        .set(other.headers)
        .send({ reason: 'Not ours' });
      expect(cancel.status).toBe(404);
    });

    it("manages the store's webhook endpoints and accepts a reset request", async () => {
      const added = await server()
        .post('/merchant-portal/webhooks')
        .set(owner.headers)
        .send({ url: 'https://hooks.example.com/drive', eventTypes: ['delivery.booked'] });
      expect(added.status).toBe(201);
      expect(added.body).toHaveProperty('secret');
      const listed = await server().get('/merchant-portal/webhooks').set(owner.headers);
      expect(bodyOf(listed).items).toHaveLength(1);
      expect(bodyOf(listed).items[0]).not.toHaveProperty('secret');
      const disabled = await server()
        .post(`/merchant-portal/webhooks/${bodyOf(added).id}/disable`)
        .set(owner.headers)
        .send({});
      expect(disabled.status).toBe(200);

      const reset = await server()
        .post('/identity/merchant-user/password-reset')
        .set(anonymous)
        .send({ email: ownerEmail });
      expect(reset.status).toBe(202);
    });

    it('keeps portal cookies and API keys on their own routes', async () => {
      const issued = await server()
        .post('/merchant-portal/keys')
        .set(owner.headers)
        .send({ label: 'Shop' });
      expect(issued.status).toBe(201);
      const bearer = { authorization: `Bearer ${bodyOf(issued).key}` };
      expect(
        (
          await server()
            .get('/v1/me')
            .set({ 'x-market-id': code, ...bearer })
        ).status,
      ).toBe(200);
      expect(
        (
          await server()
            .get('/merchant-portal/me')
            .set({ 'x-market-id': code, ...bearer })
        ).status,
      ).toBe(401);
      for (const path of ['/v1/deliveries', '/delivery/deliveries']) {
        const response = await server().get(path).set(owner.headers);
        expect([401, 403, 404]).toContain(response.status);
        expect(response.body).not.toHaveProperty('data');
      }
    });

    it('holds each store role to its keys and keeps the last owner', async () => {
      const viewer = await join(owner, 'merchant-viewer');
      expect((await book(viewer)).status).toBe(403);
      expect((await server().get('/merchant-portal/deliveries').set(viewer.headers)).status).toBe(
        200,
      );
      const manager = await join(owner, 'merchant-manager');
      expect((await book(manager)).status).toBe(201);
      expect((await server().get('/merchant-portal/team').set(manager.headers)).status).toBe(403);
      const key = await server()
        .post('/merchant-portal/keys')
        .set(manager.headers)
        .send({ label: 'No' });
      expect(key.status).toBe(403);

      const team = await server().get('/merchant-portal/team').set(owner.headers);
      const self = bodyOf(team).members.find((member) => member.role === 'merchant-owner')!;
      const demoted = await server()
        .put(`/merchant-portal/team/${self.accountId}/role`)
        .set(owner.headers)
        .send({ role: 'merchant-viewer' });
      expect(demoted.status).toBe(409);
      expect(bodyOf(demoted).code).toBe('team.last-owner');
      const removed = await server()
        .post(`/merchant-portal/team/${self.accountId}/remove`)
        .set(owner.headers)
        .send({});
      expect(removed.status).toBe(409);
      expect((await book(owner)).status).toBe(201);
    });

    it('imports a file: every row checked first, then booked once per reference', async () => {
      const header =
        'externalReference,pickupAddress,pickupPostcode,pickupContactName,pickupContactPhone,' +
        'dropoffAddress,dropoffPostcode,dropoffContactName,dropoffContactPhone,weightGrams,' +
        'volumeLitres,temperature';
      const row = (reference: string, weight: string) =>
        `${reference},"1 Example St, Unit 2",${POSTCODE[code]},Sam,+61 400 000 000,` +
        `2 Example St,${POSTCODE[code]},Kim,+61 400 000 001,${weight},10,ambient`;
      const send = (csv: string, dryRun = false) =>
        server().post('/merchant-portal/imports').set(owner.headers).send({ csv, dryRun });
      const reference = `csv-${randomUUID()}`;

      const bad = await send([header, row(reference, '2000'), row('', 'x')].join('\n'));
      expect(bad.status).toBe(200);
      expect(bodyOf(bad).rows.map((r) => r.ok)).toEqual([true, false]);
      expect(bodyOf(bad).rows[1]!.error?.code).toBe('validation.failed');
      expect(bodyOf(bad).rows.every((r) => r.deliveryId === undefined)).toBe(true);

      const good = [header, row(reference, '2000')].join('\n');
      const checked = await send(good, true);
      expect(bodyOf(checked).rows).toEqual([{ row: 1, ok: true, externalReference: reference }]);
      const booked = await send(good);
      const id = bodyOf(booked).rows[0]!.deliveryId;
      expect(id).toEqual(expect.any(String));
      const resent = await send(good);
      expect(bodyOf(resent).rows[0]!.deliveryId).toBe(id);

      const unknown = await send('nope\n1');
      expect(unknown.status).toBe(400);
      expect(bodyOf(unknown).code).toBe('csv.unknown-column');

      // Beyond the 64 KiB of every other route, within the import's own limit.
      const long = await send(
        [header, ...Array.from({ length: 900 }, () => row('x', '1'))].join('\n'),
      );
      expect(bodyOf(long).code).toBe('csv.too-many-rows');
    });

    it('follows the Market settings: closed, invite only and a required second factor', async () => {
      const policy = get<IdentityMarketPolicy>(IDENTITY_MARKET_POLICY);
      const settings = policy.merchantPortal(market);
      const spy = jest.spyOn(policy, 'merchantPortal');
      try {
        for (const signUpMode of ['closed', 'invite'] as const) {
          spy.mockReturnValue({ ...settings, signUpMode });
          const refused = await signUp(email('closed'), 'Closed');
          expect(bodyOf(refused).code).toBe('sign-up.closed');
        }
        spy.mockReturnValue({ ...settings, secondFactor: 'required' });
        expect((await server().get('/merchant-portal/deliveries').set(owner.headers)).status).toBe(
          403,
        );
        expect((await server().get('/merchant-portal/me').set(owner.headers)).status).toBe(200);
      } finally {
        spy.mockRestore();
      }
    });

    it('invites the owner of a store an admin created, who then reads it', async () => {
      const store = await new TestActors(app, code).merchant(admin, `Store ${randomUUID()}`);
      const address = email('invited');
      const invited = await server()
        .post(`/merchant-portal/admin/merchants/${store.merchantId}/invite-owner`)
        .set({ 'x-market-id': code, ...admin.headers })
        .send({ email: address, displayName: 'Invited Owner' });
      expect(invited.status).toBe(201);
      const accepted = await server()
        .post('/merchant-portal/public/accept-invitation')
        .set(anonymous)
        .send({
          token: await invitationToken(address),
          displayName: 'Invited Owner',
          password: PASSWORD,
        });
      expect(accepted.body).toEqual({ code: 'accepted' });
      const session = await signIn(address);
      const me = await server().get('/merchant-portal/me').set(session.headers);
      expect(bodyOf(me)).toMatchObject({
        role: 'merchant-owner',
        merchant: { id: store.merchantId, state: 'active' },
      });
    });

    it('enrols an authenticator app and then asks for its code at sign-in', async () => {
      // Enrolment needs the setting on; an enrolled factor is then asked for whatever it says.
      const policy = get<IdentityMarketPolicy>(IDENTITY_MARKET_POLICY);
      const settings = policy.merchantPortal(market);
      const spy = jest
        .spyOn(policy, 'merchantPortal')
        .mockReturnValue({ ...settings, secondFactor: 'optional' });
      const enrol = await server()
        .post('/identity/merchant-user/second-factor/enrol')
        .set(owner.headers)
        .send({});
      expect(enrol.status).toBeLessThan(300);
      const { secret } = enrol.body as { readonly secret: string };
      const now = get<Clock>(CLOCK).now().epochMilliseconds;
      const confirmed = await server()
        .post('/identity/merchant-user/second-factor/confirm')
        .set(owner.headers)
        .send({ code: totp(secret, now) });
      expect(confirmed.status).toBeLessThan(300);
      spy.mockRestore();

      const first = await server()
        .post('/identity/merchant-user/sign-in')
        .set(anonymous)
        .send({ email: ownerEmail, password: PASSWORD });
      expect(bodyOf(first).code).toBe('second-factor-required');
      expect(first.headers['set-cookie']).toBeUndefined();
      const second = await server()
        .post('/identity/merchant-user/sign-in/second-factor')
        .set(anonymous)
        .send({
          challengeId: (first.body as { challengeId: string }).challengeId,
          // The next step: the confirmation spent the current one.
          code: totp(secret, now + 30_000),
        });
      expect(second.body).toMatchObject({ code: 'signed-in' });
      const cookie = (second.headers['set-cookie'] as unknown as string[])[0]!.split(';')[0]!;
      owner = {
        headers: { ...anonymous, cookie, 'x-csrf-token': bodyOf(second).csrfToken },
      };
    });

    it('stops a suspended store', async () => {
      const suspended = await server()
        .post(`/identity/admin/merchants/${merchantId}/suspend`)
        .set({ 'x-market-id': code, ...admin.headers })
        .send({});
      expect(suspended.status).toBeLessThan(300);
      expect((await book(owner)).status).toBe(401);
      const again = await server()
        .post('/identity/merchant-user/sign-in')
        .set(anonymous)
        .send({ email: ownerEmail, password: PASSWORD });
      expect(bodyOf(again).code).toBe('second-factor-required');
    });
  });
});
