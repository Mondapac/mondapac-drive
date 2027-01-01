import { randomUUID } from 'node:crypto';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import { OUTSIDE_READS, type OutsideReads } from '../../src/modules/incentives/application/ports';
import { EvaluateAwards } from '../../src/modules/incentives/application/use-cases/evaluate-awards.use-case';
import { RefreshTiers } from '../../src/modules/incentives/application/use-cases/refresh-tiers.use-case';
import { RATE_LIMIT_COUNTERS } from '../../src/platform/rate-limit/rate-limit-counters';
import { incentivesMarkets } from '../support/incentives-markets';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { TestActors, type AdminActor, type CourierActor } from './actor-support';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Handoff 98 on the real application and database, for both Market fixtures: a campaign is
// created by one admin and approved by another (the creator may not), an operator only reads,
// awards are worked out from delivered deliveries (AU runs in shadow: recorded, never paid, no
// event; ZZ is on: granted, with an award event for payouts), the cost report and tiers read
// them, and the courier sees campaigns only while the section is on. What incentives reads of
// other modules (pay, contractor, referrals, forecast) is a fake here: each module's own specs
// cover those reads.

/** Every courier is a contractor; nobody was referred; no forecast. */
const outside: OutsideReads = {
  areaOf: () => Promise.resolve('unused'),
  payOf: () => Promise.resolve({ status: 'paid', earningMinor: 500n }),
  referralStarts: () => Promise.resolve(new Map()),
  isContractor: () => Promise.resolve(true),
  demandOutlook: () => Promise.resolve({ on: false, slots: [] }),
};

describe('incentives (database integration)', () => {
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) })
          .overrideProvider(OUTSIDE_READS)
          .useValue(outside),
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
    const market = marketOf(code);
    const settings = incentivesMarkets.settings(market.marketId);
    const timeZone = incentivesMarkets.timeZone(market.marketId);
    const currency = incentivesMarkets.currency(market.marketId);
    const on = settings.state === 'on';
    let creator: AdminActor;
    let approver: AdminActor;
    let operator: AdminActor;
    let courier: CourierActor;
    let campaignId: string;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      creator = await actors.admin(origin);
      approver = await actors.admin(origin);
      operator = await actors.admin(origin, 'operator');
      courier = await actors.courier();
    });

    const http = () => request(app.getHttpServer());
    const post = (route: string, headers: object, body: object = {}) =>
      http()
        .post(route)
        .set({ 'x-market-id': code, ...headers })
        .send(body);
    const get = (route: string, headers: object) =>
      http()
        .get(route)
        .set({ 'x-market-id': code, ...headers });
    const system = () => testCallContext(market, 'system', `incentives-${randomUUID()}`);
    const today = () => Temporal.Now.zonedDateTimeISO(timeZone).toPlainDate().toString();
    const perDelivery = settings.peak.perDelivery.default;

    it('creates a campaign pending a second admin; the creator may not approve it', async () => {
      const created = await post('/incentives/admin/campaigns', creator.headers, {
        name: `Peak ${randomUUID().slice(0, 8)}`,
        rule: { kind: 'peak', perDelivery: String(perDelivery) },
        schedule: { from: today(), to: today(), dailyFrom: null, dailyTo: null, weekdays: [] },
        areas: [],
        budget: String(settings.limits.maxCampaignBudget),
      });
      expect(created.status).toBe(201);
      expect(created.body).toMatchObject({
        status: 'pending',
        budget: { amount: String(settings.limits.maxCampaignBudget), currency },
        spent: { amount: '0', currency },
      });
      campaignId = (created.body as { id: string }).id;

      const same = await post(`/incentives/admin/campaigns/${campaignId}/approve`, creator.headers);
      expect(same.status).toBe(403);
      expect(same.body).toMatchObject({ code: 'incentives.campaign.same-admin' });

      const approved = await post(
        `/incentives/admin/campaigns/${campaignId}/approve`,
        approver.headers,
        { note: 'Lunch rush' },
      );
      expect(approved.status).toBe(200);
      expect(approved.body).toMatchObject({ status: 'active', decisionNote: 'Lunch rush' });
    });

    it('lets an operator read campaigns but not create or approve one', async () => {
      const list = await get('/incentives/admin/campaigns', operator.headers);
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({ state: settings.state, currency });
      expect(
        (list.body as { campaigns: { id: string }[] }).campaigns.map((item) => item.id),
      ).toContain(campaignId);
      const refused = await post('/incentives/admin/campaigns', operator.headers, {
        name: 'Operator campaign',
        rule: { kind: 'peak', perDelivery: String(perDelivery) },
        schedule: { from: today(), to: today(), dailyFrom: null, dailyTo: null, weekdays: [] },
        areas: [],
        budget: '100',
      });
      expect(refused.status).toBe(403);
      const cancel = await post(
        `/incentives/admin/campaigns/${campaignId}/cancel`,
        operator.headers,
      );
      expect(cancel.status).toBe(403);
    });

    it('refuses a campaign outside the settings with a 422 code', async () => {
      const refused = await post('/incentives/admin/campaigns', creator.headers, {
        name: 'Too much',
        rule: { kind: 'peak', perDelivery: String(settings.peak.perDelivery.max + 1) },
        schedule: { from: today(), to: today(), dailyFrom: null, dailyTo: null, weekdays: [] },
        areas: [],
        budget: '100',
      });
      expect(refused.status).toBe(422);
      expect(refused.body).toMatchObject({ code: 'incentives.campaign.amount-invalid' });
    });

    it('works awards out once: shadow in a shadow Market, granted with an event when on', async () => {
      const deliveryId = randomUUID();
      const now = Temporal.Now.instant();
      const local = now.toZonedDateTimeISO(timeZone);
      await sql.query(
        `INSERT INTO incentives.deliveries
           (market_id, tenant_id, delivery_id, courier_id, service_area_code, delivered_at,
            local_date, local_minute, pay_status, earning_minor, recorded_at)
         VALUES ($1, $2, $3, $4, 'AREA', $5, $6, $7, 'paid', 500, $5)`,
        [
          code,
          market.tenantId,
          deliveryId,
          courier.accountId,
          new Date(now.epochMilliseconds),
          local.toPlainDate().toString(),
          local.hour * 60 + local.minute,
        ],
      );

      for (let run = 0; run < 2; run += 1) {
        const evaluated = await app.get(EvaluateAwards).execute(system(), {});
        expect(evaluated.ok).toBe(true);
      }

      const awards = await sql.query<{ mode: string; amount_minor: string; reason: string }>(
        `SELECT mode, amount_minor, reason FROM incentives.awards
          WHERE market_id = $1 AND campaign_id = $2 AND courier_id = $3`,
        [code, campaignId, courier.accountId],
      );
      expect(awards.rows).toEqual([
        {
          mode: on ? 'granted' : 'shadow',
          amount_minor: String(perDelivery),
          reason: `delivery:${deliveryId}`,
        },
      ]);
      const events = await sql.query<{ type: string }>(
        `SELECT type FROM incentives.outbox WHERE market_id = $1 AND type = $2
            AND payload->>'campaignId' = $3 AND payload->>'courierId' = $4`,
        [code, 'incentives.award-granted.v1', campaignId, courier.accountId],
      );
      expect(events.rows).toHaveLength(on ? 1 : 0);

      const listed = await get(
        `/incentives/admin/campaigns/${campaignId}/awards`,
        operator.headers,
      );
      expect(listed.status).toBe(200);
      expect(
        (listed.body as { awards: { courierId: string }[] }).awards.filter(
          (award) => award.courierId === courier.accountId,
        ),
      ).toHaveLength(1);

      const report = await get('/incentives/admin/report', operator.headers);
      expect(report.status).toBe(200);
      const row = (
        report.body as { byCampaign: { campaignId: string; awards: number }[] }
      ).byCampaign.find((item) => item.campaignId === campaignId);
      expect(row?.awards).toBeGreaterThanOrEqual(1);
    });

    it('ranks couriers by completed deliveries', async () => {
      const refreshed = await app.get(RefreshTiers).execute(system(), {});
      expect(refreshed.ok).toBe(true);
      const tiers = await sql.query<{ rank: number; deliveries: number }>(
        `SELECT rank, deliveries FROM incentives.courier_tiers
          WHERE market_id = $1 AND courier_id = $2`,
        [code, courier.accountId],
      );
      expect(tiers.rows).toEqual([{ rank: 0, deliveries: 1 }]);
      const overview = await get('/incentives/admin/tiers', operator.headers);
      expect(overview.status).toBe(200);
    });

    it('shows the courier campaigns only while the section is on', async () => {
      const mine = await get('/incentives/courier/me', courier.headers);
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({ offered: on, currency });
      const campaigns = (mine.body as { campaigns: { id: string }[] }).campaigns;
      expect(campaigns.some((item) => item.id === campaignId)).toBe(on);
      const demand = await get('/incentives/courier/demand', courier.headers);
      expect(demand.status).toBe(200);
      const refused = await get('/incentives/courier/me', operator.headers);
      expect(refused.status).toBe(401);
    });
  });
});
