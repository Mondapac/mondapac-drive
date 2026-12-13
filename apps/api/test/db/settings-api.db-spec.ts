import { randomUUID } from 'node:crypto';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { FixedClock } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { CLOCK } from '../../src/platform/clock/clock.module';
import {
  RATE_LIMIT_COUNTERS,
  type RateLimitCounters,
} from '../../src/platform/rate-limit/rate-limit-counters';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS, testMarketId } from '../support/test-config';
import { TestActors, type AdminActor, type MerchantActor } from './actor-support';
import { testDatabaseUrl } from './test-database';

// Package 69 on the real application and database, for both Market fixtures: settings changed
// at run time over the Market files. A price change waits for a second admin (never its
// proposer) and then prices quotes; the dispatcher changes the dispatch rules and nothing else;
// a value outside the file's rules is refused with its issues; operating hours close the
// Market to quotes; every change is in the page's history and the audit log.
//
// The application's clock is far ahead of every other spec file's: they share this database,
// and a change applies only from its start, so none of these changes reaches another file's
// application.

/** A postcode inside an enabled service area of each fixture (config/service-areas). */
const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
/** A vehicle each fixture offers, and its base fee in the file. */
const VEHICLE: Readonly<Record<string, readonly [string, number]>> = {
  AU: ['car', 1000],
  ZZ: ['van', 2000],
};
/** Monday 5 January 2099, midday UTC. */
const T0 = Temporal.Instant.from('2099-01-05T12:00:00Z');

const unlimited: RateLimitCounters = {
  consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }),
};

describe('settings API (database integration)', () => {
  const clock = new FixedClock(T0);
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue(unlimited),
    }));
  });

  afterAll(async () => {
    await app.close();
  });

  const http = () => request(app.getHttpServer());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const marketId = testMarketId(code);
    const as = (headers: object) => ({ 'x-market-id': code, ...headers });
    const [vehicle, baseFee] = VEHICLE[code]!;
    const feePath = `delivery.rateCard.vehicles.${vehicle}.baseFee`;
    let alice: AdminActor;
    let bob: AdminActor;
    let dispatcher: AdminActor;
    let operator: AdminActor;
    let merchant: MerchantActor;

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      const origin = panelHeaders(code).origin;
      alice = await actors.admin(origin);
      bob = await actors.admin(origin);
      dispatcher = await actors.admin(origin, 'dispatcher');
      operator = await actors.admin(origin, 'operator');
      merchant = await actors.merchant(alice, `Merchant ${randomUUID()}`);
    });

    const page = (section: string, by: AdminActor = alice) =>
      http().get(`/settings/admin/sections/${section}`).set(as(by.headers));
    const propose = (category: string, by: AdminActor, body: object) => {
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      return http().post(`/settings/admin/${category}/changes`).set(as(by.headers)).send(body);
    };
    const decide = (category: string, id: string, action: string, by: AdminActor) => {
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      return http()
        .post(`/settings/admin/${category}/changes/${id}/${action}`)
        .set(as(by.headers))
        .send({});
    };
    const quote = () =>
      http()
        .post('/delivery/quotes')
        .set(as(merchant.headers))
        .send({
          pickup: { postcode: POSTCODE[code], point: { lat: -27.47, lng: 153.02 } },
          dropoff: { postcode: POSTCODE[code], point: { lat: -27.49, lng: 153.02 } },
          parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
          mode: 'on_demand',
          vehicle,
        });
    const fee = () =>
      (
        app.get(MarketRegistry).get(marketId).delivery.rateCard.vehicles as Record<
          string,
          { baseFee: number }
        >
      )[vehicle]!.baseFee;

    it('shows a page with the values in force and the file defaults', async () => {
      const read = await page('rate-card', operator);
      expect(read.status).toBe(200);
      const body = read.body as {
        needsApproval: boolean;
        leaves: { path: string; value: unknown; defaultValue: unknown }[];
        context: { currency: string };
        inForce: unknown;
      };
      expect(body.needsApproval).toBe(true);
      expect(body.leaves.find((leaf) => leaf.path === feePath)).toEqual(
        expect.objectContaining({ kind: 'integer', defaultValue: baseFee }),
      );
      expect(body.context.currency).toMatch(/^[A-Z]{3}$/);
      expect((await page('nonsense')).status).toBe(400);
    });

    it('holds a price change for a second admin, then prices quotes with it', async () => {
      const before = await quote();
      expect(before.status).toBe(200);
      const total = (before.body as { total: { amount: string } }).total.amount;

      expect(
        (await propose('pricing', dispatcher, { section: 'rate-card', values: { [feePath]: 1 } }))
          .status,
      ).toBe(403);
      const proposed = await propose('pricing', alice, {
        section: 'rate-card',
        values: { [feePath]: baseFee + 100 },
        note: 'New fares',
      });
      expect(proposed.status).toBe(201);
      const change = proposed.body as { id: string; status: string };
      expect(change.status).toBe('pending');
      expect(fee()).toBe(baseFee);
      // One pending change per page.
      expect(
        (await propose('pricing', bob, { section: 'rate-card', values: { [feePath]: 5 } })).body,
      ).toEqual(expect.objectContaining({ code: 'settings.change-pending' }));

      const own = await decide('pricing', change.id, 'approve', alice);
      expect(own.status).toBe(403);
      expect((own.body as { code: string }).code).toBe('settings.same-admin');
      expect((await decide('pricing', change.id, 'approve', dispatcher)).status).toBe(403);
      const approved = await decide('pricing', change.id, 'approve', bob);
      expect(approved.status).toBe(200);
      expect((approved.body as { status: string }).status).toBe('approved');

      expect(fee()).toBe(baseFee + 100);
      const after = await quote();
      expect(after.status).toBe(200);
      expect(BigInt((after.body as { total: { amount: string } }).total.amount)).toBeGreaterThan(
        BigInt(total),
      );
      const read = (await page('rate-card')).body as {
        inForce: { id: string } | null;
        pending: unknown;
        history: { id: string }[];
      };
      expect(read.inForce?.id).toBe(change.id);
      expect(read.pending).toBeNull();
      expect(read.history[0]?.id).toBe(change.id);

      // Back to the file's prices, through the same two people.
      const reset = await propose('pricing', bob, { section: 'rate-card', values: null });
      expect(reset.status).toBe(201);
      const resetId = (reset.body as { id: string }).id;
      expect((await decide('pricing', resetId, 'approve', alice)).status).toBe(200);
      expect(fee()).toBe(baseFee);
    });

    it('lets a rejected or withdrawn price change never apply', async () => {
      const first = await propose('pricing', alice, {
        section: 'rate-card',
        values: { [feePath]: baseFee + 1 },
      });
      const rejected = await decide('pricing', (first.body as { id: string }).id, 'reject', bob);
      expect((rejected.body as { status: string }).status).toBe('rejected');
      const second = await propose('pricing', alice, {
        section: 'rate-card',
        values: { [feePath]: baseFee + 2 },
      });
      const withdrawn = await decide(
        'pricing',
        (second.body as { id: string }).id,
        'withdraw',
        alice,
      );
      expect((withdrawn.body as { status: string }).status).toBe('withdrawn');
      expect(fee()).toBe(baseFee);
    });

    it("keeps a two-person decision: no lone withdraw of an approved change or of a colleague's pending one (Hassan M1, L3)", async () => {
      const later = await propose('pricing', alice, {
        section: 'rate-card',
        values: { [feePath]: baseFee + 7 },
        effectiveFrom: clock.now().add({ hours: 48 }).toString(),
      });
      const laterId = (later.body as { id: string }).id;
      const notMine = await decide('pricing', laterId, 'withdraw', bob);
      expect(notMine.status).toBe(403);
      expect((notMine.body as { code: string }).code).toBe('settings.not-proposer');
      expect((await decide('pricing', laterId, 'approve', bob)).status).toBe(200);
      for (const by of [alice, bob]) {
        const undo = await decide('pricing', laterId, 'withdraw', by);
        expect(undo.status).toBe(409);
        expect((undo.body as { code: string }).code).toBe('settings.change-state');
      }
      // Undone the two-person way: a change back to the file's prices, approved by the other.
      const reset = await propose('pricing', bob, { section: 'rate-card', values: null });
      expect(
        (await decide('pricing', (reset.body as { id: string }).id, 'approve', alice)).status,
      ).toBe(200);
    });

    it('holds recipient texts for a second admin and refuses a text with a link or a number (Hassan M3)', async () => {
      const path = 'notifications.sms.templates.delivered';
      const phishing = await propose('operations', alice, {
        section: 'recipient-texts',
        values: { [path]: 'Delivered {reference}. Pay the fee at pay-now.example' },
      });
      expect(phishing.status).toBe(422);
      const hidden = await propose('operations', alice, {
        section: 'recipient-texts',
        values: { [path]: 'Delivered {reference}. Call 0400 000 000' },
      });
      expect(hidden.status).toBe(422);
      const proposed = await propose('operations', alice, {
        section: 'recipient-texts',
        values: { [path]: 'Your order {reference} has arrived.' },
      });
      expect(proposed.status).toBe(201);
      const change = proposed.body as { id: string; status: string };
      expect(change.status).toBe('pending');
      expect((await decide('operations', change.id, 'approve', alice)).status).toBe(403);
      expect((await decide('operations', change.id, 'approve', operator)).status).toBe(403);
      // A price route does not decide an operations change.
      expect((await decide('pricing', change.id, 'approve', bob)).status).toBe(404);
      expect((await decide('operations', change.id, 'approve', bob)).status).toBe(200);
      const reset = await propose('operations', bob, { section: 'recipient-texts', values: null });
      expect(
        (await decide('operations', (reset.body as { id: string }).id, 'approve', alice)).status,
      ).toBe(200);
    });

    it('lets the dispatcher change the dispatch rules, by the file rules, and nothing else', async () => {
      const refused = await propose('dispatch', dispatcher, {
        section: 'dispatch-rules',
        values: { 'dispatch.maxRounds': 0 },
      });
      expect(refused.status).toBe(422);
      expect(refused.body).toEqual(
        expect.objectContaining({
          code: 'settings.invalid-value',
          details: { issues: [expect.stringMatching(/^dispatch\.maxRounds: /)] },
        }),
      );
      const changed = await propose('dispatch', dispatcher, {
        section: 'dispatch-rules',
        values: { 'dispatch.maxRounds': 4, 'dispatch.searchRadiusMetres': 9000 },
      });
      expect(changed.status).toBe(201);
      expect((changed.body as { status: string }).status).toBe('approved');
      expect(app.get(MarketRegistry).get(marketId).dispatch.maxRounds).toBe(4);
      // Not a dispatch page, and not the dispatcher's category.
      expect(
        (
          await propose('dispatch', dispatcher, {
            section: 'scheduling',
            values: { 'delivery.scheduling.maxDaysAhead': 3 },
          })
        ).status,
      ).toBe(400);
      expect(
        (
          await propose('operations', dispatcher, {
            section: 'scheduling',
            values: { 'delivery.scheduling.maxDaysAhead': 3 },
          })
        ).status,
      ).toBe(403);
      // A change set for tomorrow can be withdrawn before it starts.
      const later = await propose('dispatch', dispatcher, {
        section: 'dispatch-rules',
        values: null,
        effectiveFrom: T0.add({ hours: 24 }).toString(),
      });
      const laterId = (later.body as { id: string }).id;
      const read = (await page('dispatch-rules', dispatcher)).body as {
        scheduled: { id: string }[];
      };
      expect(read.scheduled.map((item) => item.id)).toEqual([laterId]);
      expect((await decide('dispatch', laterId, 'withdraw', dispatcher)).status).toBe(200);
      await propose('dispatch', dispatcher, { section: 'dispatch-rules', values: null });
    });

    it('closes the Market to quotes outside its operating hours', async () => {
      const closedAllWeek = {
        week: { mon: null, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null },
        closedDates: [],
      };
      const closed = await propose('operations', alice, {
        section: 'operating-hours',
        values: { 'delivery.operatingHours': closedAllWeek },
      });
      expect(closed.status).toBe(201);
      const refused = await quote();
      expect(refused.status).toBe(422);
      expect((refused.body as { code: string }).code).toBe('schedule.closed');
      await propose('operations', alice, { section: 'operating-hours', values: null });
      expect((await quote()).status).toBe(200);
    });

    it('lists the changes waiting for approval', async () => {
      const waiting = await propose('pricing', alice, {
        section: 'rate-card',
        values: { [feePath]: baseFee + 3 },
      });
      const list = await http()
        .get('/settings/admin/changes?status=pending')
        .set(as(operator.headers));
      expect(list.status).toBe(200);
      expect((list.body as { items: { id: string }[] }).items.map((item) => item.id)).toContain(
        (waiting.body as { id: string }).id,
      );
      await decide('pricing', (waiting.body as { id: string }).id, 'withdraw', alice);
    });
  });
});
