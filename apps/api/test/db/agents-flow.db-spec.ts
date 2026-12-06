import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import { SALES_WEBHOOK_VERIFIER } from '../../src/modules/agents/application/ports';
import { HmacSalesWebhookVerifier } from '../../src/modules/agents/infrastructure/agents-secrets';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { CSRF_HEADER } from '../../src/platform/call-context/csrf';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { sessionCookieName } from '../../src/platform/call-context/session-cookie';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS, testMarketId } from '../support/test-config';
import { TestActors, type AdminActor } from './actor-support';
import { testDatabaseUrl } from './test-database';

// The agent hub end to end on the real application, identity and database, for both Market
// fixtures (handoff 56): a master admin issues a code for one address, the agent joins with it
// and signs in, the admin refers a shop, the marketplace's signed webhook and the CSV import
// feed net sales, each sale of the referred shop accrues commission at the agent's rate, and
// closing the month makes a statement the admin approves and marks paid. Populations stay
// apart: an agent reads no admin route and an admin no agent route.

const SECRET = randomBytes(32);
const START = Temporal.Instant.from('2031-03-10T00:00:00Z');
const PASSWORD = 'correct horse battery staple 2031';

interface Agent {
  readonly headers: Record<string, string>;
  readonly agentId: string;
}

describe('agent hub (database integration)', () => {
  const clock = new FixedClock(START);
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          // The limiter has its own specs; here every join and sign-in of both Markets would
          // share one client address and one window.
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) })
          .overrideProvider(SALES_WEBHOOK_VERIFIER)
          .useValue(new HmacSalesWebhookVerifier(new Uint8Array(SECRET))),
    }));
  });

  afterAll(async () => {
    await app.close();
  });

  const call = (
    code: string,
    method: 'get' | 'post',
    path: string,
    headers: object,
    body?: object,
  ) => {
    const pending = request(app.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...headers });
    return body === undefined ? pending : pending.send(body);
  };

  /** A net-sales fact, signed as the marketplace signs it. */
  const sendSale = (code: string, fact: object, signWith: Buffer = SECRET, skewSeconds = 0) => {
    const raw = JSON.stringify(fact);
    const timestamp = String(Math.floor(clock.now().epochMilliseconds / 1000) + skewSeconds);
    const signature = createHmac('sha256', signWith).update(`${timestamp}.${raw}`).digest('hex');
    return request(app.getHttpServer())
      .post('/agents/webhooks/net-sales')
      .set({
        'x-market-id': code,
        'content-type': 'application/json',
        'drive-timestamp': timestamp,
        'drive-signature': `v1=${signature}`,
        'drive-event-id': (fact as { id: string }).id,
      })
      .send(raw);
  };

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const currency = code === 'AU' ? 'AUD' : 'JPY';
    const defaultRate = code === 'AU' ? 500 : 700;
    const origin = panelHeaders(code);
    const shopId = `shop-${randomUUID().slice(0, 8)}`;
    let actors: TestActors;
    let admin: AdminActor;

    const signIn = async (email: string): Promise<Record<string, string>> => {
      const response = await call(code, 'post', '/identity/agent/sign-in', origin, {
        email,
        password: PASSWORD,
      });
      expect(response.status).toBe(200);
      const name = sessionCookieName('agent', testMarketId(code));
      const cookies = ([] as string[]).concat(response.headers['set-cookie'] ?? []);
      const cookie = cookies.find((line) => line.startsWith(`${name}=`))!.split(';')[0]!;
      return {
        cookie,
        [CSRF_HEADER]: (response.body as { csrfToken: string }).csrfToken,
        ...origin,
      };
    };

    const join = async (rateBps?: number): Promise<Agent & { readonly email: string }> => {
      const email = `agent-${randomUUID().slice(0, 8)}@example.com`;
      const issued = await call(code, 'post', '/agents/admin/codes', admin.headers, {
        email,
        ...(rateBps === undefined ? {} : { rateBps }),
      });
      expect(issued.status).toBe(201);
      const joined = await call(code, 'post', '/agents/join', origin, {
        code: (issued.body as { code: string }).code,
        email,
        displayName: 'Test Agent',
        password: PASSWORD,
      });
      expect(joined.status).toBe(201);
      const headers = await signIn(email);
      return { email, headers, agentId: (joined.body as { agentId: string }).agentId };
    };

    beforeAll(async () => {
      clock.set(START);
      actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(origin.origin);
    });

    it('issues a code for one address, shows it once, and joins only that address once', async () => {
      const email = `agent-${randomUUID().slice(0, 8)}@example.com`;
      const issued = await call(code, 'post', '/agents/admin/codes', admin.headers, { email });
      expect(issued.status).toBe(201);
      const body = issued.body as { code: string; codeId: string; status: string; rateBps: null };
      expect(body.code).toMatch(/^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
      expect(body.status).toBe('issued');

      const list = await call(code, 'get', '/agents/admin/codes', admin.headers);
      expect(list.status).toBe(200);
      const listed = (list.body as { items: { codeId: string }[] }).items.find(
        (item) => item.codeId === body.codeId,
      );
      expect(listed).toBeDefined();
      expect(listed).not.toHaveProperty('code');

      const joinAs = (address: string) =>
        call(code, 'post', '/agents/join', origin, {
          code: body.code.toLowerCase(),
          email: address,
          displayName: 'Test Agent',
          password: PASSWORD,
        });
      const other = await joinAs(`someone-${randomUUID().slice(0, 8)}@example.com`);
      expect(other.status).toBe(422);
      expect((other.body as { code: string }).code).toBe('agents.code-rejected');

      expect((await joinAs(email)).status).toBe(201);
      const again = await joinAs(email);
      expect(again.status).toBe(422);
      expect((again.body as { code: string }).code).toBe('agents.code-rejected');
    });

    it('refuses a revoked code, and keeps the code routes to admins', async () => {
      const email = `agent-${randomUUID().slice(0, 8)}@example.com`;
      const issued = await call(code, 'post', '/agents/admin/codes', admin.headers, { email });
      const { codeId, code: secret } = issued.body as { codeId: string; code: string };
      const revoked = await call(
        code,
        'post',
        `/agents/admin/codes/${codeId}/revoke`,
        admin.headers,
      );
      expect(revoked.status).toBe(200);
      expect((revoked.body as { status: string }).status).toBe('revoked');
      const joined = await call(code, 'post', '/agents/join', origin, {
        code: secret,
        email,
        displayName: 'Test Agent',
        password: PASSWORD,
      });
      expect(joined.status).toBe(422);

      const agent = await join();
      for (const path of ['/agents/admin/codes', '/agents/admin/agents']) {
        expect([401, 403]).toContain((await call(code, 'get', path, agent.headers)).status);
      }
      expect([401, 403]).toContain((await call(code, 'get', '/agents/me', admin.headers)).status);
    });

    it('accrues commission on a referred shop, closes the month, approves and pays it', async () => {
      clock.set(START);
      admin = await actors.admin(origin.origin);
      const agent = await join();
      const me = await call(code, 'get', '/agents/me', agent.headers);
      expect(me.status).toBe(200);
      expect(me.body).toEqual(
        expect.objectContaining({ agentId: agent.agentId, rateBps: defaultRate, status: 'active' }),
      );

      const referred = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/referrals`,
        admin.headers,
        { shopId, startsAt: '2031-03-02' },
      );
      expect(referred.status).toBe(201);
      const twice = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/referrals`,
        admin.headers,
        { shopId },
      );
      expect(twice.status).toBe(409);
      expect((twice.body as { code: string }).code).toBe('agents.shop-already-referred');

      const fact = {
        id: `sale-${randomUUID()}`,
        type: 'marketplace.shop-net-sales.v1',
        market: code,
        shopId,
        orderId: `order-${randomUUID().slice(0, 8)}`,
        netSales: { amount: '10000', currency },
        occurredAt: '2031-03-05T03:00:00Z',
      };
      const first = await sendSale(code, fact);
      expect(first.status).toBe(200);
      expect(first.body).toEqual({ recorded: true });
      expect((await sendSale(code, fact)).body).toEqual({ recorded: false });
      const clash = await sendSale(code, { ...fact, netSales: { amount: '9999', currency } });
      expect(clash.status).toBe(409);
      expect((clash.body as { code: string }).code).toBe('agents.sale-conflict');
      const forged = await sendSale(code, { ...fact, id: `sale-${randomUUID()}` }, randomBytes(32));
      expect(forged.status).toBe(401);
      // Outside the 300 s window either way.
      for (const skew of [-301, 301]) {
        const stale = await sendSale(code, { ...fact, id: `sale-${randomUUID()}` }, SECRET, skew);
        expect(stale.status).toBe(401);
      }
      // A fact signed for this Market and replayed to the other one (Hassan M1).
      const otherMarket = TEST_MARKETS.find((market) => market !== code)!;
      const replayed = await sendSale(otherMarket, { ...fact, id: `sale-${randomUUID()}` });
      expect(replayed.status).toBe(401);
      const otherCurrency = await sendSale(code, {
        ...fact,
        id: `sale-${randomUUID()}`,
        netSales: { amount: '100', currency: code === 'AU' ? 'JPY' : 'AUD' },
      });
      expect(otherCurrency.status).toBe(422);

      // The CSV import: a partial refund of the same shop, and a row in the wrong currency.
      const csv = [
        'id,shopId,orderId,netSalesMinor,currency,occurredAt',
        `refund-${randomUUID()},${shopId},${fact.orderId},-2001,${currency},2031-03-06T00:00:00Z`,
        `bad-${randomUUID()},${shopId},o-2,100,XXX,2031-03-06T00:00:00Z`,
      ].join('\n');
      const imported = await call(code, 'post', '/agents/admin/sales/import', admin.headers, {
        csv,
      });
      expect(imported.status).toBe(200);
      expect(imported.body).toEqual(
        expect.objectContaining({ recorded: 1, duplicates: 0, rejected: [expect.anything()] }),
      );

      const lines = await call(code, 'get', '/agents/me/lines?unbilled=true', agent.headers);
      expect(lines.status).toBe(200);
      const commissions = (lines.body as { items: { commission: { amount: string } }[] }).items
        .map((line) => line.commission.amount)
        .sort();
      // 10000 x rate, and -2001 x rate rounded half away from zero.
      const refund = -Math.round((2001 * defaultRate) / 10_000);
      expect(commissions).toEqual([String(refund), String((10_000 * defaultRate) / 10_000)].sort());

      // A month not over yet cannot be closed.
      const early = await call(code, 'post', '/agents/admin/statements/close', admin.headers, {
        period: '2031-03',
      });
      expect(early.status).toBe(409);

      clock.set(Temporal.Instant.from('2031-04-02T00:00:00Z'));
      admin = await actors.admin(origin.origin);
      const closed = await call(code, 'post', '/agents/admin/statements/close', admin.headers, {
        period: '2031-03',
      });
      expect(closed.status).toBe(200);
      expect((closed.body as { created: number }).created).toBeGreaterThanOrEqual(1);

      const listed = await call(
        code,
        'get',
        `/agents/admin/statements?agentId=${agent.agentId}`,
        admin.headers,
      );
      const [statement] = (listed.body as { items: { statementId: string; total: unknown }[] })
        .items;
      expect(statement?.total).toEqual({
        amount: String((10_000 * defaultRate) / 10_000 + refund),
        currency,
      });

      const payBeforeApproval = await call(
        code,
        'post',
        `/agents/admin/statements/${statement!.statementId}/mark-paid`,
        admin.headers,
        { paymentReference: 'BANK-123' },
      );
      expect(payBeforeApproval.status).toBe(409);
      const approved = await call(
        code,
        'post',
        `/agents/admin/statements/${statement!.statementId}/approve`,
        admin.headers,
        {},
      );
      expect(approved.status).toBe(200);
      const paid = await call(
        code,
        'post',
        `/agents/admin/statements/${statement!.statementId}/mark-paid`,
        admin.headers,
        { paymentReference: 'BANK-123' },
      );
      expect(paid.status).toBe(200);
      expect(paid.body).toEqual(
        expect.objectContaining({ status: 'paid', paymentReference: 'BANK-123' }),
      );

      const agentNow = { ...agent, headers: await signIn(agent.email) };
      const own = await call(
        code,
        'get',
        `/agents/me/statements/${statement!.statementId}`,
        agentNow.headers,
      );
      expect(own.status).toBe(200);
      expect((own.body as { lines: unknown[] }).lines).toHaveLength(2);

      // Another agent sees none of it, whatever id it names.
      const stranger = await join();
      const theirs = await call(
        code,
        'get',
        `/agents/me/statements/${statement!.statementId}`,
        stranger.headers,
      );
      expect(theirs.status).toBe(404);
      const theirLines = await call(
        code,
        'get',
        `/agents/me/lines?statementId=${statement!.statementId}`,
        stranger.headers,
      );
      expect(theirLines.status).toBe(200);
      expect((theirLines.body as { items: unknown[] }).items).toEqual([]);
      const theirStatements = await call(code, 'get', '/agents/me/statements', stranger.headers);
      expect((theirStatements.body as { items: unknown[] }).items).toEqual([]);
      // An agent that has joined cannot redeem a second code.
      const second = await call(code, 'post', '/agents/admin/codes', admin.headers, {
        email: stranger.email,
      });
      const redeemed = await call(code, 'post', '/agents/me/redeem', stranger.headers, {
        code: (second.body as { code: string }).code,
      });
      expect(redeemed.status).toBe(409);
      expect((redeemed.body as { code: string }).code).toBe('agents.already-joined');
    });

    it('sets a rate from a day on, refuses a past day, and suspends an agent', async () => {
      clock.set(START);
      admin = await actors.admin(origin.origin);
      const agent = await join(1200);
      const detail = await call(
        code,
        'get',
        `/agents/admin/agents/${agent.agentId}`,
        admin.headers,
      );
      expect(detail.status).toBe(200);
      expect((detail.body as { rateBps: number }).rateBps).toBe(1200);

      const past = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/rate`,
        admin.headers,
        {
          rateBps: 900,
          effectiveFrom: '2031-03-01',
        },
      );
      expect(past.status).toBe(400);
      const later = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/rate`,
        admin.headers,
        { rateBps: 900, effectiveFrom: '2031-03-20' },
      );
      expect(later.status).toBe(200);
      const mine = await call(code, 'get', '/agents/me', agent.headers);
      expect(mine.body).toEqual(
        expect.objectContaining({
          rateBps: 1200,
          nextRate: expect.objectContaining({ rateBps: 900 }) as unknown,
        }),
      );

      const suspended = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/suspend`,
        admin.headers,
        {},
      );
      expect(suspended.status).toBe(200);
      expect((await call(code, 'get', '/agents/me', agent.headers)).status).toBe(200);
      const shops = await call(code, 'get', '/agents/me/shops', agent.headers);
      expect(shops.status).toBe(403);
      expect((shops.body as { code: string }).code).toBe('agents.suspended');
      const again = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/suspend`,
        admin.headers,
        {},
      );
      expect(again.status).toBe(409);
    });

    it('keeps a conversation between one agent and the admins, with unread counts and flags', async () => {
      clock.set(START);
      admin = await actors.admin(origin.origin);
      const agent = await join();
      const other = await join();
      type ThreadWire = { threadId: string; unread: number; openFlags: number; shopId: unknown };

      // The agent writes about a shop only if it referred it.
      const notMine = await call(code, 'post', '/agents/me/threads', agent.headers, {
        subject: 'Payout question',
        shopId: `shop-${randomUUID().slice(0, 8)}`,
        body: 'Hello',
      });
      expect(notMine.status).toBe(400);
      const started = await call(code, 'post', '/agents/me/threads', agent.headers, {
        subject: '  Payout question  ',
        body: 'When is March paid?',
      });
      expect(started.status).toBe(201);
      const thread = started.body as ThreadWire;
      expect(thread).toEqual(expect.objectContaining({ unread: 0, openFlags: 0, shopId: null }));

      // The admins see one unread message; the other agent sees nothing of it.
      const inbox = await call(
        code,
        'get',
        `/agents/admin/threads?agentId=${agent.agentId}`,
        admin.headers,
      );
      expect((inbox.body as { items: ThreadWire[] }).items).toEqual([
        expect.objectContaining({ threadId: thread.threadId, unread: 1 }),
      ]);
      for (const path of [
        `/agents/me/threads/${thread.threadId}`,
        `/agents/me/threads/${thread.threadId}/messages`,
      ]) {
        const response = await call(code, 'get', path, other.headers);
        expect(response.status).toBe(404);
        expect((response.body as { code: string }).code).toBe('agents.thread-not-found');
      }
      const intrude = await call(
        code,
        'post',
        `/agents/me/threads/${thread.threadId}/messages`,
        other.headers,
        { body: 'Hi' },
      );
      expect(intrude.status).toBe(404);
      expect(
        (await call(code, 'get', '/agents/me/threads', other.headers)).body as { items: unknown[] },
      ).toEqual({ items: [], nextCursor: null });

      // Reading marks it read for the admins; the reply is unread for the agent.
      const read = await call(
        code,
        'get',
        `/agents/admin/threads/${thread.threadId}/messages`,
        admin.headers,
      );
      expect(read.status).toBe(200);
      expect((read.body as { items: { body: string; author: string }[] }).items).toEqual([
        expect.objectContaining({ body: 'When is March paid?', author: 'agent' }),
      ]);
      clock.set(START.add({ minutes: 1 }));
      const reply = await call(
        code,
        'post',
        `/agents/admin/threads/${thread.threadId}/messages`,
        admin.headers,
        { body: 'On 2 April.' },
      );
      expect(reply.status).toBe(201);
      const admins = await call(
        code,
        'get',
        `/agents/admin/threads/${thread.threadId}`,
        admin.headers,
      );
      expect((admins.body as { thread: ThreadWire }).thread.unread).toBe(0);
      const mine = await call(code, 'get', `/agents/me/threads/${thread.threadId}`, agent.headers);
      expect((mine.body as { thread: ThreadWire }).thread.unread).toBe(1);
      const after = (read.body as { items: { messageId: string }[] }).items[0]!.messageId;
      const newer = await call(
        code,
        'get',
        `/agents/me/threads/${thread.threadId}/messages?after=${after}`,
        agent.headers,
      );
      expect((newer.body as { items: { body: string }[] }).items.map((m) => m.body)).toEqual([
        'On 2 April.',
      ]);
      const reread = await call(
        code,
        'get',
        `/agents/me/threads/${thread.threadId}`,
        agent.headers,
      );
      expect((reread.body as { thread: ThreadWire }).thread.unread).toBe(0);

      // A flag: the agent raises it, only admins acknowledge and resolve it.
      const raised = await call(
        code,
        'post',
        `/agents/me/threads/${thread.threadId}/flags`,
        agent.headers,
        { title: 'Missing commission' },
      );
      expect(raised.status).toBe(201);
      const flagId = (raised.body as { flagId: string }).flagId;
      expect([401, 403, 404]).toContain(
        (await call(code, 'post', `/agents/admin/flags/${flagId}/resolve`, agent.headers, {}))
          .status,
      );
      const flagged = await call(code, 'get', '/agents/admin/threads?flag=open', admin.headers);
      expect((flagged.body as { items: ThreadWire[] }).items).toContainEqual(
        expect.objectContaining({ threadId: thread.threadId, openFlags: 1 }),
      );
      const acknowledged = await call(
        code,
        'post',
        `/agents/admin/flags/${flagId}/acknowledge`,
        admin.headers,
        { assigneeAccountId: admin.accountId },
      );
      expect(acknowledged.status).toBe(200);
      expect(acknowledged.body).toEqual(
        expect.objectContaining({ status: 'acknowledged', assigneeAccountId: admin.accountId }),
      );
      const assigned = await call(
        code,
        'get',
        `/agents/admin/flags?status=acknowledged&assignee=${admin.accountId}`,
        admin.headers,
      );
      expect((assigned.body as { items: { flagId: string }[] }).items).toEqual([
        expect.objectContaining({ flagId }),
      ]);
      const resolved = await call(
        code,
        'post',
        `/agents/admin/flags/${flagId}/resolve`,
        admin.headers,
        {
          note: 'Added to April.',
        },
      );
      expect(resolved.status).toBe(200);
      const twice = await call(
        code,
        'post',
        `/agents/admin/flags/${flagId}/resolve`,
        admin.headers,
        {},
      );
      expect(twice.status).toBe(409);
      expect((twice.body as { code: string }).code).toBe('agents.flag-state');
      const detail = await call(
        code,
        'get',
        `/agents/me/threads/${thread.threadId}`,
        agent.headers,
      );
      expect(detail.body).toEqual({
        thread: expect.objectContaining({ openFlags: 0 }) as unknown,
        flags: [expect.objectContaining({ status: 'resolved', resolutionNote: 'Added to April.' })],
      });
      expect(
        ((await call(code, 'get', '/agents/me/flags', other.headers)).body as { items: unknown[] })
          .items,
      ).toEqual([]);

      // Plain text only, within its bounds.
      for (const body of ['   ', 'x'.repeat(4001), 'bell\u0007']) {
        const refused = await call(
          code,
          'post',
          `/agents/me/threads/${thread.threadId}/messages`,
          agent.headers,
          { body },
        );
        expect(refused.status).toBe(400);
      }

      // An admin opens a thread about a shop with the agent.
      const opened = await call(
        code,
        'post',
        `/agents/admin/agents/${agent.agentId}/threads`,
        admin.headers,
        { subject: 'New shop', shopId: 'any-shop', body: 'Welcome' },
      );
      expect(opened.status).toBe(201);
      expect(opened.body).toEqual(expect.objectContaining({ shopId: 'any-shop', unread: 0 }));
      const list = await call(code, 'get', '/agents/me/threads', agent.headers);
      expect((list.body as { items: ThreadWire[] }).items.map((t) => t.unread)).toEqual([1, 0]);
    });

    it('answers 404 for an unknown or malformed id', async () => {
      for (const id of [randomUUID(), 'not-an-id']) {
        const response = await call(code, 'get', `/agents/admin/agents/${id}`, admin.headers);
        expect(response.status).toBe(404);
        expect((response.body as { code: string }).code).toBe('agents.agent-not-found');
      }
    });
  });
});
