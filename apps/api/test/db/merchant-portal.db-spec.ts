import { createHmac, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok } from '@mondapac-drive/shared-kernel';
import type { Clock, Id, MarketContext } from '@mondapac-drive/shared-kernel';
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
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import {
  MERCHANT_API_SETTINGS,
  type MerchantApiSettingsProvider,
} from '../../src/modules/merchant-api/application/ports';
import { PurgeStaleSignUps } from '../../src/modules/identity/application/use-cases/portal-onboarding.use-case';
import {
  TRACKING_REPOSITORY,
  type TrackingRepository,
} from '../../src/modules/tracking/application/ports';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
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

    const invitationToken = (address: string, store = merchantId) =>
      inUnit(async () => {
        const invitations = get<InvitationRepository>(INVITATION_REPOSITORY);
        const invitation = await invitations.findPendingFor(
          market,
          'merchant-user',
          address,
          store as Id<'Merchant'>,
        );
        const minted = get<LinkTokens>(INVITATION_TOKENS).issue();
        const sent = invitation!.dispatch(minted.tokenHash, get<Clock>(CLOCK).now(), 60);
        if (!sent.ok) throw new Error('invitation not dispatchable');
        await invitations.save(market, invitation!);
        return minted.token;
      });

    const signUp = (address: string, name: string, password = PASSWORD) =>
      server()
        .post('/merchant-portal/public/sign-up')
        .set(anonymous)
        .send({
          businessName: name,
          businessNumber: approval ? ABN : null,
          displayName: 'Sam Owner',
          email: address,
          password,
        });

    const signIn = async (address: string, password = PASSWORD): Promise<Session> => {
      const response = await server()
        .post('/identity/merchant-user/sign-in')
        .set(anonymous)
        .send({ email: address, password });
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
      const shared = new MemoryRateLimitCounters();
      ({ app } = await createTestApp({
        panelOrigins: true,
        env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
        override: (builder) =>
          builder
            .overrideProvider(RATE_LIMIT_COUNTERS)
            .useValue({
              consume: (...args: Parameters<MemoryRateLimitCounters['consume']>) =>
                (args[0].startsWith('merchant-portal') || args[0].startsWith('merchant-api-key')
                  ? shared
                  : new MemoryRateLimitCounters()
                ).consume(...args),
            })
            // No geocoding vendor in tests: a file's addresses are all placed here.
            .overrideProvider(GEOCODER)
            .useValue({
              locate: () => Promise.resolve({ point: { lat: -27.47, lng: 153.02 } }),
            }),
      }));
      // One client address signs many stores up here; the mail limits have their own specs.
      const policy = app.get<IdentityMarketPolicy>(IDENTITY_MARKET_POLICY, { strict: false });
      const limits = policy.mailThrottles(testMarketContext(code, PLATFORM_TENANT_ID));
      jest.spyOn(policy, 'mailThrottles').mockReturnValue({
        ...limits,
        account: { ...limits.account, limit: 1000 },
        origin: { ...limits.origin, limit: 1000 },
      });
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
        .send({ token: await verificationToken(ownerEmail), password: PASSWORD });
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
      // Reading never mints a link.
      expect(detail.body).not.toHaveProperty('trackingUrl');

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
        .send({ token: await verificationToken(otherEmail), password: PASSWORD });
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
      const v1 = await server().get('/v1/deliveries').set(owner.headers);
      expect(v1.status).toBe(401);
      const older = await server().get(`/delivery/deliveries/${deliveryId}`).set(owner.headers);
      expect(older.status).toBe(401);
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
          token: await invitationToken(address, store.merchantId),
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
      const wrong = await server()
        .post('/identity/merchant-user/second-factor/enrol')
        .set(owner.headers)
        .send({ password: 'not the password at all' });
      expect(wrong.status).toBeGreaterThanOrEqual(400);
      expect(wrong.body).not.toHaveProperty('secret');
      // Enrolment needs the setting on; an enrolled factor is then asked for whatever it says.
      const policy = get<IdentityMarketPolicy>(IDENTITY_MARKET_POLICY);
      const settings = policy.merchantPortal(market);
      const spy = jest
        .spyOn(policy, 'merchantPortal')
        .mockReturnValue({ ...settings, secondFactor: 'optional' });
      const enrol = await server()
        .post('/identity/merchant-user/second-factor/enrol')
        .set(owner.headers)
        .send({ password: PASSWORD });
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

    const openStore = async (who: string) => {
      const address = email(who);
      await signUp(address, `${who} ${randomUUID()}`);
      await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token: await verificationToken(address), password: PASSWORD });
      let session = await signIn(address);
      const me = await server().get('/merchant-portal/me').set(session.headers);
      const id = bodyOf(me).merchant.id;
      if (approval) {
        await server()
          .post(`/merchant-portal/admin/merchants/${id}/approve`)
          .set({ 'x-market-id': code, ...admin.headers })
          .send({});
        session = await signIn(address);
      }
      return { address, id, session };
    };

    /** Runs with the application clock `hours` ahead. */
    const later = async <T>(hours: number, work: () => Promise<T>): Promise<T> => {
      const clock = get<Clock>(CLOCK);
      const ahead = clock.now().add({ hours });
      const spy = jest.spyOn(clock, 'now').mockReturnValue(ahead);
      try {
        return await work();
      } finally {
        spy.mockRestore();
      }
    };

    const verify = async (address: string) =>
      server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token: await verificationToken(address), password: PASSWORD });

    const tryPassword = async (address: string, password: string) =>
      bodyOf(
        await server()
          .post('/identity/merchant-user/sign-in')
          .set(anonymous)
          .send({ email: address, password }),
      ).code;

    it('never lets a second sign-up take over a pending one while its link lives', async () => {
      const address = email('pending');
      const attacker = 'another long passphrase 106';
      await signUp(address, 'First');
      await verificationToken(address);
      // A second sign-up answers alike and changes nothing.
      const accountId = (await inUnit(() => accountOf(address))).state.id;
      expect((await signUp(address, 'Second', attacker)).status).toBe(202);
      const kept = await inUnit(() => accountOf(address));
      expect(kept.state.id).toBe(accountId);
    });

    it('replaces a sign-up only after its link expired', async () => {
      const address = email('expired');
      const second = 'another long passphrase 106';
      await signUp(address, 'First');
      await verificationToken(address);
      const before = (await inUnit(() => accountOf(address))).state.id;
      await later(100, () => signUp(address, 'Second', second).then((r) => r));
      const after = (await inUnit(() => accountOf(address))).state.id;
      expect(after).not.toBe(before);
      expect((await later(100, () => verify(address))).status).toBe(200);
      // The password chosen on the verify page counts, never a sign-up's.
      expect(await tryPassword(address, second)).not.toBe('signed-in');
      expect(await tryPassword(address, PASSWORD)).toBe('signed-in');
    });

    it('lets only the mailbox holder set the password: a squatter who signed up first cannot sign in', async () => {
      const address = email('first-wins');
      const squatter = 'another long passphrase 106';
      // The squatter signs up first with the victim's address; the victim's own sign-up changes
      // nothing while the link lives, and the victim opens the mailed link.
      await signUp(address, 'Squatter', squatter);
      await signUp(address, 'Owner');
      expect((await verify(address)).status).toBe(200);
      expect(await tryPassword(address, squatter)).not.toBe('signed-in');
      expect(await tryPassword(address, PASSWORD)).toBe('signed-in');
    });

    it('refuses a verification without a password, and keeps the link usable', async () => {
      const address = email('no-password');
      await signUp(address, 'Owner');
      const token = await verificationToken(address);
      const bare = await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token });
      expect(bare.status).toBe(400);
      const weak = await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token, password: 'short' });
      expect(weak.status).toBe(400);
      const done = await server()
        .post('/merchant-portal/public/verify-email')
        .set(anonymous)
        .send({ token, password: PASSWORD });
      expect(done.status).toBe(200);
    });

    it('purges sign-ups nobody verified, a day after their link expired', async () => {
      const address = email('stale');
      await signUp(address, 'Stale');
      const purge = () =>
        app
          .get(PurgeStaleSignUps, { strict: false })
          .execute(testCallContext(market, 'system', `purge-${randomUUID()}`), {});
      await purge();
      await expect(inUnit(() => accountOf(address))).resolves.toBeDefined();
      const done = await later(100, purge);
      expect(done.ok && done.value.discarded).toBeGreaterThan(0);
      await expect(inUnit(() => accountOf(address))).rejects.toThrow('no account');
      // A verified store stays.
      await expect(inUnit(() => accountOf(ownerEmail))).resolves.toBeDefined();
    });

    it('lets an invitee take an address a stranger only signed up with; stores never block each other', async () => {
      const store = await openStore('inviter');
      const rival = await openStore('rival');
      const address = email('squatted');
      await signUp(address, 'Squatter', 'another long passphrase 106');
      const invite = (by: Session) =>
        server()
          .post('/merchant-portal/team/invitations')
          .set(by.headers)
          .send({ email: address, role: 'merchant-viewer' });
      expect((await invite(rival.session)).status).toBe(201);
      expect((await invite(store.session)).status).toBe(201);
      const accepted = await server()
        .post('/merchant-portal/public/accept-invitation')
        .set(anonymous)
        .send({
          token: await invitationToken(address, store.id),
          displayName: 'Real Person',
          password: PASSWORD,
        });
      expect(accepted.body).toEqual({ code: 'accepted' });
      const session = await signIn(address);
      const me = await server().get('/merchant-portal/me').set(session.headers);
      expect(bodyOf(me).merchant.id).toBe(store.id);
    });

    it('refuses control characters in a decline reason, and replaces a declined unverified sign-up', async () => {
      const address = email('declined');
      await signUp(address, 'To decline');
      const accountId = (await inUnit(() => accountOf(address))).state.id;
      const listed = await server()
        .get('/merchant-portal/admin/merchants')
        .query({ state: 'pending-verification' })
        .set({ 'x-market-id': code, ...admin.headers });
      const row = bodyOf(listed).items.find(
        (item) => (item as unknown as { ownerEmail: string }).ownerEmail === address,
      )!;
      const decline = (reason: string) =>
        server()
          .post(`/merchant-portal/admin/merchants/${row.merchantId}/decline`)
          .set({ 'x-market-id': code, ...admin.headers })
          .send({ reason });
      expect((await decline('bad \u202e reason')).status).toBe(400);
      expect((await decline('Not a store')).status).toBe(200);
      await signUp(address, 'Again');
      expect((await inUnit(() => accountOf(address))).state.id).not.toBe(accountId);
    });

    it("keeps one store away from another's key, invitation, member and webhook", async () => {
      const a = await openStore('iso-a');
      const b = await openStore('iso-b');
      const key = await server()
        .post('/merchant-portal/keys')
        .set(a.session.headers)
        .send({ label: 'A' });
      const invited = await server()
        .post('/merchant-portal/team/invitations')
        .set(a.session.headers)
        .send({ email: email('iso-member'), role: 'merchant-viewer' });
      const team = await server().get('/merchant-portal/team').set(a.session.headers);
      const member = bodyOf(team).members[0]!.accountId;
      const hook = await server()
        .post('/merchant-portal/webhooks')
        .set(a.session.headers)
        .send({ url: 'https://hooks.example.com/a', eventTypes: ['delivery.booked'] });
      const as = b.session.headers;
      const attempts = [
        () =>
          server()
            .post(`/merchant-portal/keys/${bodyOf(key).keyId}/revoke`)
            .set(as)
            .send({}),
        () =>
          server()
            .delete(
              `/merchant-portal/team/invitations/${(invited.body as { invitationId: string }).invitationId}`,
            )
            .set(as),
        () =>
          server()
            .put(`/merchant-portal/team/${member}/role`)
            .set(as)
            .send({ role: 'merchant-viewer' }),
        () => server().post(`/merchant-portal/team/${member}/remove`).set(as).send({}),
        () =>
          server()
            .post(`/merchant-portal/webhooks/${bodyOf(hook).id}/rotate-secret`)
            .set(as)
            .send({}),
        () =>
          server()
            .post(`/merchant-portal/webhooks/${bodyOf(hook).id}/disable`)
            .set(as)
            .send({}),
      ];
      for (const attempt of attempts) expect((await attempt()).status).toBe(404);
    });

    it("checks the delivery is the store's before it mints a tracking link", async () => {
      const b = await openStore('track-b');
      // Tracking's read: only issuing a link reaches it.
      const link = jest.spyOn(get<TrackingRepository>(TRACKING_REPOSITORY), 'findDelivery');
      try {
        const post = (by: Session) =>
          server()
            .post(`/merchant-portal/deliveries/${deliveryId}/tracking-link`)
            .set(by.headers)
            .send({});
        expect((await post(b.session)).status).toBe(404);
        await server().get(`/merchant-portal/deliveries/${deliveryId}`).set(owner.headers);
        expect(link).not.toHaveBeenCalled();
        await post(owner);
        expect(link).toHaveBeenCalledTimes(1);
      } finally {
        link.mockRestore();
      }
    });

    it('holds a portal key to the API switch and limit on the older routes too', async () => {
      const store = await openStore('keyed');
      const issued = await server()
        .post('/merchant-portal/keys')
        .set(store.session.headers)
        .send({ label: 'Own' });
      const bearer = { 'x-market-id': code, authorization: `Bearer ${bodyOf(issued).key}` };
      const older = () =>
        server()
          .post('/delivery/quotes')
          .set(bearer)
          .send({
            pickup: { postcode: POSTCODE[code]!, point: { lat: -27.47, lng: 153.02 } },
            dropoff: { postcode: POSTCODE[code]!, point: { lat: -27.49, lng: 153.02 } },
            parcel,
            mode: 'on_demand',
          });
      expect((await older()).status).toBe(200);
      const provider = get<MerchantApiSettingsProvider>(MERCHANT_API_SETTINGS);
      const settings = provider.get(market.marketId);
      const spy = jest.spyOn(provider, 'get');
      try {
        spy.mockReturnValue({ ...settings, enabled: false });
        const off = await older();
        expect(off.status).toBe(503);
        expect(bodyOf(off).code).toBe('api.disabled');
        spy.mockReturnValue({ ...settings, defaultRequestsPerMinute: 1 });
        expect((await older()).status).toBe(429);
      } finally {
        spy.mockRestore();
      }
    });

    it('limits the rows and requests of a store, and large bodies to a portal session', async () => {
      const store = await openStore('limited');
      const registry = app.get(MarketRegistry, { strict: false });
      const config = registry.get(market.marketId);
      const spy = jest.spyOn(registry, 'get').mockReturnValue({
        ...config,
        merchantPortal: { ...config.merchantPortal!, importRowsPerHour: 1 },
        merchantApi: { ...config.merchantApi!, defaultRequestsPerMinute: 1 },
      });
      try {
        const csv =
          'externalReference,pickupAddress,pickupPostcode,pickupContactName,pickupContactPhone,' +
          'dropoffAddress,dropoffPostcode,dropoffContactName,dropoffContactPhone,weightGrams,' +
          'volumeLitres,temperature\n' +
          'r1,a,1,b,+61400000000,c,1,d,+61400000000,1,1,ambient\n' +
          'r2,a,1,b,+61400000000,c,1,d,+61400000000,1,1,ambient';
        const imported = await server()
          .post('/merchant-portal/imports')
          .set(store.session.headers)
          .send({ csv, dryRun: true });
        expect(imported.status).toBe(429);
        expect((await book(store.session)).status).toBe(201);
        expect((await book(store.session)).status).toBe(429);
      } finally {
        spy.mockRestore();
      }
      const anonymousBig = await server()
        .post('/merchant-portal/imports')
        .set(anonymous)
        .send({ csv: 'x'.repeat(100_000) });
      expect(anonymousBig.status).toBe(413);
    });

    it("lets an admin reset a store person's second factor", async () => {
      const store = await openStore('reset');
      const policy = get<IdentityMarketPolicy>(IDENTITY_MARKET_POLICY);
      const settings = policy.merchantPortal(market);
      const spy = jest
        .spyOn(policy, 'merchantPortal')
        .mockReturnValue({ ...settings, secondFactor: 'optional' });
      try {
        const enrol = await server()
          .post('/identity/merchant-user/second-factor/enrol')
          .set(store.session.headers)
          .send({ password: PASSWORD });
        const { secret } = enrol.body as { readonly secret: string };
        await server()
          .post('/identity/merchant-user/second-factor/confirm')
          .set(store.session.headers)
          .send({ code: totp(secret, get<Clock>(CLOCK).now().epochMilliseconds) });
      } finally {
        spy.mockRestore();
      }
      expect(await tryPassword(store.address, PASSWORD)).toBe('second-factor-required');
      const reset = () =>
        server()
          .post(`/merchant-portal/admin/merchants/${store.id}/reset-second-factor`)
          .set({ 'x-market-id': code, ...admin.headers })
          .send({ email: store.address });
      expect((await reset()).status).toBe(200);
      expect((await server().get('/merchant-portal/me').set(store.session.headers)).status).toBe(
        401,
      );
      expect(await tryPassword(store.address, PASSWORD)).toBe('signed-in');
      expect((await reset()).status).toBe(409);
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
