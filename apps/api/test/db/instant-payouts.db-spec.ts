import { createHmac, randomUUID } from 'node:crypto';
import { devNull } from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  err,
  money,
  ok,
  Temporal,
  uuidV7,
  type CallContext,
  type Id,
  type MarketId,
  type Money,
} from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac-drive/shared-kernel/testing';
import { Client } from 'pg';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import {
  DELIVERY_FACTS,
  PAYEE_DIRECTORY,
  PAYOUT_GATEWAY,
  PAYOUT_SETTINGS,
  PROVIDER_WEBHOOK_VERIFIER,
  type DeliveryFacts,
  type GatewayRefusal,
  type PayoutGateway,
  type PayoutSettingsProvider,
} from '../../src/modules/payouts/application/ports';
import {
  GetCourierStatement,
  GetDeliveryPay,
} from '../../src/modules/payouts/application/use-cases/courier-statements.use-case';
import { GetCourierBalance } from '../../src/modules/payouts/application/use-cases/get-courier-balance.use-case';
import { HandleProviderWebhook } from '../../src/modules/payouts/application/use-cases/handle-provider-webhook.use-case';
import {
  INSTANT_CUTOFF_GUARD_MINUTES,
  INSTANT_GRACE_SECONDS,
  QuoteInstantPayout,
  RequestInstantPayout,
  SendInstantPayouts,
} from '../../src/modules/payouts/application/use-cases/instant-payouts.use-case';
import { RecordDeliveryEarning } from '../../src/modules/payouts/application/use-cases/record-delivery-earning.use-case';
import { RunPayouts } from '../../src/modules/payouts/application/use-cases/run-payouts.use-case';
import { StartPayoutOnboarding } from '../../src/modules/payouts/application/use-cases/start-payout-onboarding.use-case';
import {
  ACCOUNT_ONBOARD,
  EARNINGS_VIEW,
  INSTANT_REQUEST,
} from '../../src/modules/payouts/contracts/permissions';
import type { Payee } from '../../src/modules/payouts/domain/payee';
import { latestCutoff } from '../../src/modules/payouts/domain/payout-schedule';
import type { InstantPayoutSettings } from '../../src/modules/payouts/domain/payout-settings';
import { InMemoryPayeeDirectory } from '../../src/modules/payouts/infrastructure/in-memory-payee-directory';
import { StripeWebhookVerifier } from '../../src/modules/payouts/infrastructure/stripe-webhook-verifier';
import { AUTHORISATION_CHECK, type AuthorisationCheck } from '../../src/platform/authz';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { ProviderSecret } from '../../src/platform/config/payment-provider';
import { payoutMarkets } from '../support/payouts-markets';
import { testAppConfig, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Cash out now (handoff 97) on the database, in AU and ZZ: the quote, a cash-out debited once
// and paid out (transfer, then instant payout), its idempotency, two taps at once, refusals that
// give debits back, the provider's late failure, a run after a cash-out (never paid twice), and
// the week's statement and a delivery's pay. Each test lives in its own week, from 2036.

const WEBHOOK_SECRET = 'whsec_instant_test_0123456789';
const COURIER_KEYS = new Set<string>([EARNINGS_VIEW.key, ACCOUNT_ONBOARD.key, INSTANT_REQUEST.key]);

const authorisation: AuthorisationCheck = {
  check(context, declaration) {
    const { rule } = declaration;
    if (rule.kind !== 'permissions' || context.actor.kind !== 'authenticated') {
      return Promise.resolve({ allowed: true });
    }
    const courier = context.actor.population === 'courier';
    const allowed = rule.allOf.every((key) => COURIER_KEYS.has(key) === courier);
    return Promise.resolve(
      allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
    );
  },
};

class FakeGateway implements PayoutGateway {
  enabled = true;
  readonly transfers: { destination: string; amount: Money; idempotencyKey: string }[] = [];
  readonly payouts: { account: string; amount: Money; idempotencyKey: string }[] = [];
  readonly transferRefusals = new Map<string, GatewayRefusal[]>();
  readonly payoutRefusals = new Map<string, GatewayRefusal[]>();
  #ids = new Map<string, string>();

  #id(prefix: string, key: string): string {
    let id = this.#ids.get(key);
    if (id === undefined) {
      id = `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
      this.#ids.set(key, id);
    }
    return id;
  }

  createAccount(request: { idempotencyKey: string }) {
    return Promise.resolve(ok({ accountId: this.#id('acct', request.idempotencyKey) }));
  }

  createOnboardingLink(request: { accountId: string }) {
    return Promise.resolve(
      ok({
        url: `https://connect.stripe.com/setup/e/${request.accountId}/x`,
        expiresAt: Temporal.Instant.from('2040-01-01T00:00:00Z'),
      }),
    );
  }

  createTransfer(request: { destination: string; amount: Money; idempotencyKey: string }) {
    this.transfers.push(request);
    const refusal = this.transferRefusals.get(request.destination)?.shift();
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    return Promise.resolve(ok({ transferId: this.#id('tr', request.idempotencyKey) }));
  }

  createInstantPayout(request: { account: string; amount: Money; idempotencyKey: string }) {
    this.payouts.push(request);
    const refusal = this.payoutRefusals.get(request.account)?.shift();
    if (refusal !== undefined) return Promise.resolve(err(refusal));
    return Promise.resolve(ok({ payoutId: this.#id('po', request.idempotencyKey) }));
  }

  transfersOfGroup() {
    return Promise.resolve(ok([]));
  }
}

/** The file's payout settings with cash-outs switched on (AU's file has them off). */
const instantChanges = new Map<string, Partial<InstantPayoutSettings>>();
const settingsProvider: PayoutSettingsProvider = {
  get(marketId: MarketId, at?: Temporal.Instant) {
    const settings = payoutMarkets.get(marketId, at);
    return {
      ...settings,
      instant: { ...settings.instant, state: 'on', ...instantChanges.get(marketId) },
    };
  },
};

const newId = <K extends string>() =>
  uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))) as Id<K>;

describe('cash out now (database integration)', () => {
  const clock = new FixedClock(Temporal.Instant.from('2036-03-05T00:00:00Z'));
  const payees = new InMemoryPayeeDirectory();
  const facts = new Map<string, DeliveryFacts>();
  const gateway = new FakeGateway();
  let app: INestApplicationContext;
  let sql: Client;
  const use = <T>(type: new (...args: never[]) => T): T => app.get(type, { strict: false });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ DATABASE_URL: testDatabaseUrl() }),
          logDestination: pino.destination(devNull),
        }),
      ],
    })
      .overrideProvider(CLOCK)
      .useValue(clock)
      .overrideProvider(AUTHORISATION_CHECK)
      .useValue(authorisation)
      .overrideProvider(PAYEE_DIRECTORY)
      .useValue(payees)
      .overrideProvider(DELIVERY_FACTS)
      .useValue({ factsOf: (_: CallContext, id: string) => Promise.resolve(facts.get(id)) })
      .overrideProvider(PAYOUT_GATEWAY)
      .useValue(gateway)
      .overrideProvider(PAYOUT_SETTINGS)
      .useValue(settingsProvider)
      .overrideProvider(PROVIDER_WEBHOOK_VERIFIER)
      .useValue(new StripeWebhookVerifier([new ProviderSecret(WEBHOOK_SECRET)]))
      .compile();
    app = await moduleRef.init();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  afterEach(() => {
    instantChanges.clear();
  });

  /**
   * Opens the latest closed period's run without sending its lines: the payouts flow spec runs
   * in parallel on the same Markets, and two ticks sending one Market's lines would race.
   */
  async function openRun(context: CallContext) {
    gateway.enabled = false;
    try {
      expect((await use(RunPayouts).execute(context, {})).ok).toBe(true);
    } finally {
      gateway.enabled = true;
    }
  }

  /**
   * One test's world in its own week: the clock on that week's Wednesday, an hour after the
   * cash-out hours open (local), the latest run opened.
   */
  async function world(code: string, week: number) {
    const market = marketOf(code);
    const settings = settingsProvider.get(market.marketId);
    const day = Temporal.PlainDate.from('2036-03-05').add({ weeks: week });
    clock.set(
      day
        .toZonedDateTime({
          timeZone: settings.timezone,
          plainTime: Temporal.PlainTime.from(settings.instant.hours.from).add({ hours: 1 }),
        })
        .toInstant(),
    );
    const system = () => testCallContext(market, 'system', `instant-job-${newId()}`);
    const person = (population: 'courier' | 'admin', accountId: string = newId()) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: accountId as Id<'Account'>,
          sessionId: newId(),
          merchantId: null,
        }),
        `instant-${population}-${newId()}`,
      );
    const m = (amount: bigint | number) => money(BigInt(amount), settings.currency);
    const courier = (overrides: Partial<Payee> = {}): string => {
      const courierId = newId();
      payees.add(market.marketId, {
        courierId,
        engagement: 'contractor',
        taxRegistered: true,
        businessIdVerified: true,
        ...overrides,
      });
      return courierId;
    };
    const signed = (body: string) => {
      const t = clock.now().epochMilliseconds / 1000;
      const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
      return { rawBody: Buffer.from(body), signatureHeader: `t=${t},v1=${v1}` };
    };
    const webhook = (type: string, object: object, created?: number) =>
      use(HandleProviderWebhook).execute(
        testCallContext(market, 'anonymous', `instant-hook-${newId()}`),
        signed(
          JSON.stringify({
            id: `evt_${randomUUID().replaceAll('-', '')}`,
            type,
            ...(created === undefined ? {} : { created }),
            data: { object },
          }),
        ),
      );
    /** A delivery `minutesAgo` minutes ago, earned. */
    const earned = async (courierId: string, minutesAgo: number) => {
      const deliveryId = newId();
      facts.set(deliveryId, { vehicle: 'van', distanceMetres: 10_000, temperature: 'frozen' });
      const done = await use(RecordDeliveryEarning).execute(system(), {
        deliveryId,
        courierId,
        deliveredAt: clock.now().subtract({ minutes: minutesAgo }),
      });
      expect(done.ok).toBe(true);
      return deliveryId;
    };
    const readyAccount = async (courierId: string): Promise<string> => {
      const link = await use(StartPayoutOnboarding).execute(person('courier', courierId), {});
      if (!link.ok) throw new Error(link.error.code);
      const accountId = /setup\/e\/([^/]+)\//.exec(link.value.url)![1]!;
      const created = Math.floor(clock.now().epochMilliseconds / 1000);
      expect(
        await webhook('account.updated', { id: accountId, payouts_enabled: true }, created),
      ).toEqual(ok({ outcome: 'applied' }));
      return accountId;
    };
    const balanceOf = async (courierId: string) => {
      const found = await use(GetCourierBalance).execute(person('courier', courierId), {});
      if (!found.ok) throw new Error(found.error.code);
      return found.value.balance.total;
    };
    const quote = async (courierId: string) => {
      const found = await use(QuoteInstantPayout).execute(person('courier', courierId), {});
      if (!found.ok) throw new Error(found.error.code);
      return found.value;
    };
    const cashOut = (courierId: string, amount: Money, key = `tap-${newId()}`) =>
      use(RequestInstantPayout).execute(person('courier', courierId), { amount, key });
    const rowsOf = async (courierId: string) => {
      const { rows } = await sql.query<{ kind: string; amount: string; reason: string | null }>(
        `SELECT kind, (amount + tax_amount)::text AS amount, reason FROM payouts.ledger_entries
          WHERE market_id = $1 AND courier_id = $2 AND payout_line_id IS NOT NULL
          ORDER BY recorded_at, kind`,
        [code, courierId],
      );
      return rows;
    };
    // Open the latest run, so a cash-out is not between a cutoff and its run.
    await openRun(system());
    return {
      market,
      settings,
      m,
      courier,
      person,
      system,
      webhook,
      earned,
      readyAccount,
      balanceOf,
      quote,
      cashOut,
      rowsOf,
    };
  }

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const week = TEST_MARKETS.indexOf(code) * 20;

    it('quotes, then cashes out once: transfer and instant payout of the net, gross debited', async () => {
      const w = await world(code, week + 1);
      const courierId = w.courier();
      const account = await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const owed = await w.balanceOf(courierId);

      const { quote } = await w.quote(courierId);
      expect(quote.refusal).toBeUndefined();
      expect(quote.available).toEqual(
        owed.amount < BigInt(w.settings.instant.maximum) ? owed : w.m(w.settings.instant.maximum),
      );

      const done = await w.cashOut(courierId, quote.available, 'tap-first-0001');
      expect(done.ok && done.value.recorded).toBe(true);
      const payout = done.ok ? done.value.payout : undefined;
      expect(payout).toMatchObject({ status: 'paid', gross: quote.available, fee: quote.fee });
      expect(gateway.transfers.filter((t) => t.destination === account)).toEqual([
        expect.objectContaining({
          amount: quote.net,
          idempotencyKey: `instant-transfer-${payout!.id}`,
        }),
      ]);
      expect(gateway.payouts.filter((p) => p.account === account)).toEqual([
        expect.objectContaining({
          amount: quote.net,
          idempotencyKey: `instant-payout-${payout!.id}`,
        }),
      ]);
      expect((await w.balanceOf(courierId)).amount).toBe(owed.amount - quote.available.amount);
      const kinds = (await w.rowsOf(courierId)).map((row) => row.kind).sort();
      expect(kinds).toEqual(quote.fee.amount > 0n ? ['fee', 'payout'] : ['payout']);
      const { rows: audit } = await sql.query<{ action: string }>(
        `SELECT action FROM platform.audit_log WHERE market_id = $1 AND target_id = $2`,
        [code, courierId],
      );
      expect(audit.map((row) => row.action)).toContain('payouts.instant.requested');

      // The same tap again answers the same cash-out; another amount under it is refused.
      const again = await w.cashOut(courierId, quote.available, 'tap-first-0001');
      expect(again.ok && again.value).toMatchObject({
        recorded: false,
        payout: { id: payout!.id },
      });
      expect(await w.cashOut(courierId, w.m(1), 'tap-first-0001')).toEqual(
        err(expect.objectContaining({ code: 'payouts.key-reused' })),
      );
      expect((await w.quote(courierId)).recent.map((item) => item.id)).toEqual([payout!.id]);
    });

    it('never debits two taps at once beyond what is settled', async () => {
      const w = await world(code, week + 2);
      const courierId = w.courier();
      await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const { quote } = await w.quote(courierId);
      const share = w.m((quote.available.amount * 6n) / 10n);

      const results = await Promise.all([w.cashOut(courierId, share), w.cashOut(courierId, share)]);

      const made = results.filter((result) => result.ok);
      expect(made).toHaveLength(1);
      const refused = results.find((result) => !result.ok);
      expect(refused).toEqual(
        err(
          expect.objectContaining({
            code: expect.stringMatching(/^payouts\.instant-(busy|over-available)$/) as unknown,
          }),
        ),
      );
    });

    it('waits for unsettled earnings, and refuses a courier without a payable account', async () => {
      const w = await world(code, week + 3);
      const fresh = w.courier();
      await w.readyAccount(fresh);
      await w.earned(fresh, 1);
      expect((await w.quote(fresh)).quote.refusal).toBe('below-minimum');
      expect(await w.cashOut(fresh, w.m(w.settings.instant.minimum))).toEqual(
        err(expect.objectContaining({ code: 'payouts.instant-over-available' })),
      );

      const noAccount = w.courier();
      await w.earned(noAccount, w.settings.instant.settleMinutes + 30);
      const { quote } = await w.quote(noAccount);
      expect(quote).toMatchObject({ refusal: 'not-eligible', holdReason: 'no-payout-account' });
      const employee = w.courier({ engagement: 'employee' });
      expect((await w.quote(employee)).quote).toMatchObject({ holdReason: 'paid-by-payroll' });

      instantChanges.set(w.market.marketId, { state: 'off' });
      const ready = w.courier();
      await w.readyAccount(ready);
      await w.earned(ready, w.settings.instant.settleMinutes + 30);
      expect(await w.cashOut(ready, w.m(w.settings.instant.minimum))).toEqual(
        err(expect.objectContaining({ code: 'payouts.instant-off' })),
      );
      instantChanges.set(w.market.marketId, { state: 'shadow' });
      expect((await w.quote(ready)).quote.refusal).toBe('shadow');
      expect(await w.cashOut(ready, w.m(w.settings.instant.minimum))).toEqual(
        err(expect.objectContaining({ code: 'payouts.instant-shadow' })),
      );
    });

    it('gives both debits back when the transfer is refused, and the fee when the card is', async () => {
      const w = await world(code, week + 4);
      const courierId = w.courier();
      const account = await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const owed = await w.balanceOf(courierId);
      const amount = w.m(w.settings.instant.minimum * 2);

      gateway.transferRefusals.set(account, [{ code: 'stripe.account_invalid', transient: false }]);
      const failed = await w.cashOut(courierId, amount);
      expect(failed.ok && failed.value.payout.status).toBe('failed');
      expect(await w.balanceOf(courierId)).toEqual(owed);

      gateway.payoutRefusals.set(account, [
        { code: 'stripe.instant_payouts_unsupported', transient: false },
      ]);
      const standard = await w.cashOut(courierId, amount);
      expect(standard.ok && standard.value.payout.status).toBe('standard');
      const fee = standard.ok ? standard.value.payout.fee : w.m(0);
      // The net still went to the account (paid on its normal schedule); the fee came back.
      expect((await w.balanceOf(courierId)).amount).toBe(owed.amount - amount.amount + fee.amount);
      // A failed cash-out does not count against today's limits.
      expect((await w.quote(courierId)).quote.remainingCount).toBe(w.settings.instant.perDay - 1);
    });

    it('retries a lost answer with the same keys, and gives the fee back when the card fails later', async () => {
      const w = await world(code, week + 5);
      const courierId = w.courier();
      const account = await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const amount = w.m(w.settings.instant.minimum * 2);
      gateway.transferRefusals.set(account, [{ code: 'stripe.unreachable', transient: true }]);

      const asked = await w.cashOut(courierId, amount);
      expect(asked.ok && asked.value.payout.status).toBe('requested');
      const id = asked.ok ? asked.value.payout.id : '';
      // Inside the grace the job leaves it to its request; after it, the job finishes it.
      expect(await use(SendInstantPayouts).execute(w.system(), {})).toEqual(
        ok(expect.objectContaining({ sent: 0 })),
      );
      clock.advance(Temporal.Duration.from({ seconds: INSTANT_GRACE_SECONDS + 1 }));
      const tick = await use(SendInstantPayouts).execute(w.system(), {});
      expect(tick.ok && tick.value.paid).toBeGreaterThanOrEqual(1);
      const keys = gateway.transfers
        .filter((t) => t.destination === account)
        .map((t) => t.idempotencyKey);
      expect(keys).toEqual([`instant-transfer-${id}`, `instant-transfer-${id}`]);

      const before = await w.balanceOf(courierId);
      const payoutId = gateway.payouts.find((p) => p.account === account)!;
      const providerPayout = (await w.quote(courierId)).recent[0]!;
      expect(providerPayout.status).toBe('paid');
      const { rows } = await sql.query<{ provider_payout_id: string }>(
        `SELECT provider_payout_id FROM payouts.instant_payouts WHERE market_id = $1 AND id = $2`,
        [code, id],
      );
      expect(payoutId.idempotencyKey).toBe(`instant-payout-${id}`);
      const failedLater = await w.webhook('payout.failed', {
        id: rows[0]!.provider_payout_id,
        metadata: { marketId: code, instantPayoutId: id },
      });
      expect(failedLater).toEqual(ok({ outcome: 'applied' }));
      expect((await w.quote(courierId)).recent[0]!.status).toBe('standard');
      expect((await w.balanceOf(courierId)).amount).toBe(before.amount + providerPayout.fee.amount);
    });

    it('never pays a cashed-out amount again in the next run', async () => {
      const w = await world(code, week + 6);
      const courierId = w.courier();
      const account = await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const owed = await w.balanceOf(courierId);
      const amount = w.m(w.settings.instant.minimum);
      expect((await w.cashOut(courierId, amount)).ok).toBe(true);

      clock.advance(Temporal.Duration.from({ hours: 24 * 8 }));
      await openRun(w.system());
      const { rows } = await sql.query<{ total: string; destination: string }>(
        `SELECT (amount + tax_amount)::text AS total, destination FROM payouts.payout_lines
          WHERE market_id = $1 AND courier_id = $2`,
        [code, courierId],
      );
      expect(rows).toEqual([{ total: String(owed.amount - amount.amount), destination: account }]);
      expect(await w.balanceOf(courierId)).toEqual(w.m(0));
    });

    it('refuses a cash-out in the minutes before a cutoff, until its run opens (Hassan M1)', async () => {
      const w = await world(code, week + 7);
      instantChanges.set(w.market.marketId, { hours: { from: '00:00', to: '00:00' } });
      const courierId = w.courier();
      await w.readyAccount(courierId);
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      // The next cutoff: the latest one a day (daily) or a week (weekly) on.
      const ahead = clock.now().add({ hours: w.settings.schedule.cadence === 'weekly' ? 168 : 24 });
      const next = latestCutoff(w.settings.schedule, w.settings.timezone, ahead);
      clock.set(next.subtract({ minutes: INSTANT_CUTOFF_GUARD_MINUTES - 2 }));
      expect(await w.cashOut(courierId, w.m(w.settings.instant.minimum))).toEqual(
        err(expect.objectContaining({ code: 'payouts.instant-run-in-progress' })),
      );
      clock.set(next.add({ minutes: 1 }));
      await openRun(w.system());
      await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      expect((await w.cashOut(courierId, w.m(w.settings.instant.minimum))).ok).toBe(true);
    });

    it("states the week's pay, tax and cash-outs, and one delivery's pay part by part", async () => {
      const w = await world(code, week + 7);
      const courierId = w.courier();
      await w.readyAccount(courierId);
      const deliveryId = await w.earned(courierId, w.settings.instant.settleMinutes + 30);
      const amount = w.m(w.settings.instant.minimum);
      const done = await w.cashOut(courierId, amount);
      expect(done.ok).toBe(true);

      const statement = await use(GetCourierStatement).execute(w.person('courier', courierId), {
        period: 'week',
      });
      expect(statement.ok).toBe(true);
      const found = statement.ok ? statement.value : undefined;
      const pay = await use(GetDeliveryPay).execute(w.person('courier', courierId), {
        deliveryId,
      });
      expect(pay.ok).toBe(true);
      const delivery = pay.ok ? pay.value : undefined;
      expect(found).toMatchObject({ view: 'contractor', deliveries: 1, truncated: false });
      expect(found!.deliveryLines.map((line) => line.deliveryId)).toEqual([deliveryId]);
      expect(found!.totals.deliveryPay).toEqual(delivery!.delivery.earning.total);
      expect(found!.totals.tax).toEqual(delivery!.tax);
      const fee = done.ok ? done.value.payout.fee : w.m(0);
      expect(found!.totals.fees).toEqual(w.m(-fee.amount));
      expect(found!.totals.paidOut).toEqual(w.m(-(amount.amount - fee.amount)));
      const parts = delivery!.delivery.earning;
      expect(
        parts.base.amount +
          parts.distance.amount +
          parts.coldChain.amount +
          parts.waiting.amount +
          parts.boost.amount,
      ).toBe(parts.total.amount);

      // Another courier's delivery is not found, and no admin reads a courier's statement here.
      expect(
        await use(GetDeliveryPay).execute(w.person('courier', w.courier()), { deliveryId }),
      ).toEqual(err(expect.objectContaining({ code: 'payouts.delivery-not-found' })));
      expect(await use(GetCourierStatement).execute(w.person('admin'), { period: 'year' })).toEqual(
        err(expect.objectContaining({ code: 'access.denied' })),
      );
    });
  });
});
