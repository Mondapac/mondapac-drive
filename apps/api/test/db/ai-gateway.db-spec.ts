import { randomUUID } from 'node:crypto';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import {
  AI_ROUTE_CATALOGUE,
  RouteCatalogue,
} from '../../src/platform/ai/catalogue/route-catalogue';
import { MODEL_PROVIDER } from '../../src/platform/ai/model-provider';
import { AiUsage } from '../../src/platform/ai/usage/ai-usage';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { checkedRow, FakeModelProvider } from '../support/ai-fakes';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import {
  TestActors,
  type AdminActor,
  type CourierActor,
  type MerchantActor,
} from './actor-support';
import { testDatabaseUrl } from './test-database';

// Package 84 on the real application and database, for both Market fixtures: the AI gateway lite
// is off by default; an admin switches a capability on in Settings > AI with a model and caps; the
// report summary and "why is this delivery late" then answer a labelled suggestion from the fake
// model, with only non-personal operational data sent and one usage row (no text) written; the
// emergency stop turns everything off at once. No model is called: the provider is a fake.
//
// The application's clock is far ahead of every other spec file's (as in the settings suite), so
// these settings changes reach no other file's application.

const T0 = Temporal.Instant.from('2098-03-02T01:00:00Z');
const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const REGION: Readonly<Record<string, string>> = { AU: 'ap-southeast-2', ZZ: 'zz-test-1' };
const FAMILY = 'claude-haiku-5-5';

describe('AI gateway lite (database integration)', () => {
  const clock = new FixedClock(T0);
  const provider = new FakeModelProvider();
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: {
        DATABASE_URL: testDatabaseUrl(),
        HOSTED_MARKETS: TEST_MARKETS.join(','),
        AI_BEDROCK_API_KEY: 'test-bedrock-key-0123456789abcdef',
      },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) })
          .overrideProvider(MODEL_PROVIDER)
          .useValue(provider)
          .overrideProvider(AI_ROUTE_CATALOGUE)
          .useValue(
            // One row per fixture region: the Bedrock model ids differ only so the ids do.
            new RouteCatalogue([
              checkedRow('bedrock-mantle', FAMILY, REGION.AU!, 'au.anthropic.'),
              checkedRow('bedrock-mantle', FAMILY, REGION.ZZ!),
            ]),
          ),
    }));
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    let admin: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    let deliveryId: string;

    const http = () => request(app.getHttpServer());
    const as = (headers: object) => ({ 'x-market-id': code, ...headers });
    const get = (route: string, by: AdminActor = admin) => http().get(route).set(as(by.headers));
    const post = (route: string, headers: object, body: object = {}) =>
      http().post(route).set(as(headers)).send(body);
    const setAi = (values: Record<string, unknown> | null, by: AdminActor = admin) => {
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      return post('/settings/admin/operations/changes', by.headers, { section: 'ai', values });
    };
    const reportStatus = () => get('/reporting/admin/report/ai-summary/status');
    const summary = (by: AdminActor = admin) =>
      post('/reporting/admin/report/ai-summary', by.headers, { range: '7d' });
    const explain = (by: AdminActor = admin) =>
      post(`/delivery/admin/deliveries/${deliveryId}/ai/delay-explanation`, by.headers);

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      admin = await actors.admin(origin);
      dispatcher = await actors.admin(origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      void courier;
      const stop = (lat: number, name: string, phone: string) => ({
        address: '12 Secret Street',
        postcode: POSTCODE[code]!,
        point: { lat, lng: 153.02 },
        contactName: name,
        contactPhone: phone,
        notes: 'Gate code 9911',
      });
      const created = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `AI-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, 'Sender Person', '+61 700 000 000'),
        dropoff: stop(-27.49, 'Recipient Person', '+61 400 000 999'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      deliveryId = (created.body as { id: string }).id;
    });

    afterAll(async () => {
      await setAi(null);
    });

    it('is off by default: buttons hidden, calls refused, nothing sent', async () => {
      const before = provider.calls.length;
      expect((await reportStatus()).body).toEqual({ available: false });
      expect((await get('/delivery/admin/ai/delay-explanation/status')).body).toEqual({
        available: false,
      });
      expect((await summary()).status).toBe(503);
      expect((await explain()).status).toBe(503);
      expect(provider.calls.length).toBe(before);

      const status = await get('/settings/admin/ai/status');
      expect(status.status).toBe(200);
      const body = status.body as {
        keys: Record<string, boolean>;
        routes: { id: string; location: string }[];
        capabilities: { id: string; on: boolean; reason: string | null }[];
      };
      expect(body.keys).toEqual({
        'anthropic-api': false,
        'bedrock-mantle': true,
        'openai-api': false,
        'gemini-api': false,
      });
      expect(body.routes.length).toBeGreaterThan(0);
      expect(body.capabilities.map((c) => c.id).sort()).toEqual([
        'assistant.delivery-summary',
        'assistant.reply-draft',
        'delivery.delay-explanation',
        'reporting.ops-summary',
      ]);
      expect(body.capabilities.map((c) => [c.on, c.reason])).toEqual([
        [false, 'off'],
        [false, 'off'],
        [false, 'off'],
        [false, 'off'],
      ]);
      expect(JSON.stringify(body)).not.toContain('test-bedrock-key');
    });

    it('answers a labelled suggestion once switched on, with model and caps, sending no person', async () => {
      const on = await setAi({
        'ai.capabilities': { 'reporting.ops-summary': true, 'delivery.delay-explanation': true },
        'ai.caps.marketDayMicroUsd': 5_000_000,
        'ai.caps.marketMonthMicroUsd': 50_000_000,
        'ai.caps.capabilityDayMicroUsd': {
          'reporting.ops-summary': 1_000_000,
          'delivery.delay-explanation': 1_000_000,
        },
        'ai.models.write': [FAMILY],
      });
      expect(on.status).toBe(201);
      expect((await reportStatus()).body).toEqual({ available: true });

      provider.script.push('Bookings are steady; the figures do not show why one failed.');
      const report = await summary();
      expect(report.status).toBe(200);
      expect(report.headers['cache-control']).toBe('no-store');
      expect(report.body).toMatchObject({
        label: 'ai-suggestion',
        model: `${code === 'AU' ? 'au.' : ''}anthropic.${FAMILY}`,
        text: 'Bookings are steady; the figures do not show why one failed.',
      });

      provider.script.push('Finding a courier took longest.');
      const late = await explain();
      expect(late.status).toBe(200);
      expect(late.body).toMatchObject({
        label: 'ai-suggestion',
        text: 'Finding a courier took longest.',
      });

      const sent = JSON.stringify(provider.calls.slice(-2).map((call) => call.request));
      for (const secret of ['Person', '+61', 'Secret Street', 'Gate code', '-27.4', deliveryId]) {
        expect(sent).not.toContain(secret);
      }
      expect(provider.calls.at(-1)!.credentials).toMatchObject({
        route: 'bedrock-mantle',
        region: REGION[code],
      });

      const rows = await sql.query<{ capability: string; outcome: string }>(
        `SELECT capability, outcome, cost_micro_usd FROM platform.ai_calls
          WHERE market_id = $1 AND occurred_at >= $2 ORDER BY occurred_at`,
        [code, T0.toString()],
      );
      expect(rows.rows.map((row) => [row.capability, row.outcome])).toEqual(
        expect.arrayContaining([
          ['reporting.ops-summary', 'ok'],
          ['delivery.delay-explanation', 'ok'],
        ]),
      );
      const columns = await sql.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = 'platform' AND table_name = 'ai_calls'`,
      );
      expect(columns.rows.map((row) => row.column_name)).not.toContain('text');
    });

    it('refuses an answer with a link, and a courier or merchant call', async () => {
      provider.script.push('See https://example.com for more.');
      expect((await summary()).status).toBe(502);
      expect(
        (await post('/reporting/admin/report/ai-summary', merchant.headers, {})).status,
      ).not.toBe(200);
    });

    it('lets the dispatcher see the buttons but not change Settings > AI', async () => {
      expect((await reportStatus()).body).toEqual({ available: true });
      expect((await setAi({ 'ai.stopped': true }, dispatcher)).status).toBe(403);
    });

    // Hassan 84 L1: the caps hold on PostgreSQL under concurrency, and a late settle after the
    // sweeper counts the spend once.
    it('lets only one of two concurrent reservations take the last room of a cap', async () => {
      const usage = app.get(AiUsage);
      const market = marketOf(code);
      const capability = `reporting.race-${randomUUID().slice(0, 8)}`;
      const caps = { marketDay: 1e9, marketMonth: 1e9, capabilityDay: { [capability]: 1_500 } };
      const ttl = Temporal.Duration.from({ minutes: 1 });
      const both = await Promise.all([
        usage.reserve(market, capability, caps, 1_000, ttl),
        usage.reserve(market, capability, caps, 1_000, ttl),
      ]);
      expect(both.filter((held) => held === 'over-budget')).toHaveLength(1);
      const held = both.find((one) => one !== 'over-budget');
      if (held === undefined) throw new Error('one must hold');
      await usage.settle(market, held, null);
      expect((await usage.spend(market, [capability])).capabilityDayMicroUsd[capability]).toBe(0);
    });

    it('counts a reservation the sweeper ended once, even when its settle comes late', async () => {
      const usage = app.get(AiUsage);
      const market = marketOf(code);
      const capability = `reporting.sweep-${randomUUID().slice(0, 8)}`;
      const caps = { marketDay: 1e9, marketMonth: 1e9, capabilityDay: { [capability]: 10_000 } };
      const held = await usage.reserve(
        market,
        capability,
        caps,
        2_000,
        Temporal.Duration.from({ seconds: 1 }),
      );
      if (held === 'over-budget') throw new Error('room expected');
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      expect((await usage.sweep(market)).released).toBeGreaterThanOrEqual(1);
      await usage.settle(market, held, {
        occurredAt: clock.now(),
        provider: 'anthropic',
        model: 'anthropic.test',
        attempt: 1,
        inputTokens: 10,
        outputTokens: 10,
        costMicroUsd: 500,
        latencyMs: 5,
        outcome: 'ok',
      });
      // The sweeper counted the whole estimate as spent (held is what is committed, spent
      // included); the late settle adds only its usage row.
      expect((await usage.spend(market, [capability])).capabilityDayMicroUsd[capability]).toBe(
        2_000,
      );
      const rows = await sql.query<{ held: string; spent: string }>(
        `SELECT held_micro_usd AS held, spent_micro_usd AS spent FROM platform.ai_budget_counters
          WHERE market_id = $1 AND scope_key = $2`,
        [code, capability],
      );
      expect(rows.rows.map((row) => [Number(row.held), Number(row.spent)])).toEqual([
        [2_000, 2_000],
      ]);
    });

    it('turns every capability off at once with the emergency stop', async () => {
      const stop = await setAi({
        'ai.stopped': true,
        'ai.capabilities': { 'reporting.ops-summary': true, 'delivery.delay-explanation': true },
        'ai.caps.marketDayMicroUsd': 5_000_000,
        'ai.caps.marketMonthMicroUsd': 50_000_000,
        'ai.models.write': [FAMILY],
      });
      expect(stop.status).toBe(201);
      const before = provider.calls.length;
      expect((await reportStatus()).body).toEqual({ available: false });
      expect((await summary()).status).toBe(503);
      expect((await explain()).status).toBe(503);
      expect(provider.calls.length).toBe(before);
    });
  });
});
