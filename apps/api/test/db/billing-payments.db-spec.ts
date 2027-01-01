import { randomUUID } from 'node:crypto';
import { Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import {
  PAYMENT_SETTINGS,
  type MarketPaymentSettings,
  type PaymentSettingsProvider,
} from '../../src/modules/billing/application/payments-ports';
import { RunDueCharges } from '../../src/modules/billing/application/use-cases/charges.use-case';
import { DeliveryRecipients } from '../../src/modules/delivery';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { OUTBOX_RELAY, type OutboxRelay } from '../../src/platform/events/event-bus';
import { EVENT_DISPATCHER, type EventDispatcher } from '../../src/platform/events/event-delivery';
import {
  FAKE_TOKENS,
  FakePaymentGateway,
  signFakeWebhook,
} from '../../src/platform/payments/fake-payment-gateway';
import { PAYMENT_GATEWAYS, PaymentGateways } from '../../src/platform/payments/payment-gateways';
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

// Package 105, merchants paying Drive through a gateway, on the real application and database for
// both Market fixtures (AU postpaid in AUD, ZZ prepaid in JPY), with the in-process fake gateway:
// the account and its saved methods, an issued statement charged automatically (postpaid) or from
// the wallet (prepaid), a wallet top-up, a declined card and its retry, the credit hold that
// stops new bookings, two-admin refunds (in the database too), and the signed webhook.

const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const T0 = Temporal.Instant.from('2026-11-10T03:00:00Z');
const ISSUE_AT = Temporal.Instant.from('2026-12-03T12:00:00Z');

interface ChargeBody {
  id: string;
  purpose: string;
  statementId: string | null;
  amount: string;
  currency: string;
  via: string;
  gateway: string | null;
  status: string;
  attempts: number;
  nextAttemptAt: string | null;
  failureCode: string | null;
  refunded: string;
}

interface AccountBody {
  id: string;
  merchantId: string;
  gateway: string;
  terms: string;
  currency: string;
  held: boolean;
  manualHold: string;
  defaultMethodId: string | null;
  walletBalance: string;
  methods: { id: string; kind: string; last4: string | null; isDefault: boolean }[];
  charges: ChargeBody[];
  walletEntries: { kind: string; amount: string; sourceId: string }[];
  version: number;
}

describe('payment gateways (database integration)', () => {
  const clock = new FixedClock(T0);
  const fake = new FakePaymentGateway();
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(PAYMENT_GATEWAYS)
          .useValue(new PaymentGateways([fake]))
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({ consume: () => Promise.resolve({ count: 1, msBeforeNext: 60_000 }) }),
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
    }));
    // Each Market keeps its own terms, amounts and retry days; the gateway is the fake and
    // automatic charging and the credit hold act (not shadow), so the whole path runs here.
    const settings = app.get<PaymentSettingsProvider>(PAYMENT_SETTINGS, { strict: false });
    const filed = settings.get.bind(settings);
    settings.get = (marketId: MarketId): MarketPaymentSettings => {
      const found = filed(marketId);
      return {
        ...found,
        payments: {
          ...found.payments,
          gateways: ['fake'],
          autoCharge: 'on',
          creditHold: 'on',
          chargeDelayDays: 0,
          autoTopUp: { below: 0, amount: 0 },
        },
      };
    };
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
    await app.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    let admin: AdminActor;
    let admin2: AdminActor;
    let operator: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;

    const filed = () =>
      app
        .get<PaymentSettingsProvider>(PAYMENT_SETTINGS, { strict: false })
        .get(marketOf(code).marketId);

    const send = (
      method: 'get' | 'post' | 'put' | 'delete',
      route: string,
      headers: object,
      body?: object,
    ) => {
      const pending = request(app.getHttpServer())
        [method](route)
        .set({ 'x-market-id': code, ...headers });
      return body === undefined ? pending : pending.send(body);
    };
    const base = '/billing/admin/payments';

    async function actors() {
      const made = new TestActors(app, code);
      await made.seedRoles();
      admin = await made.admin(panelHeaders(code).origin);
      admin2 = await made.admin(panelHeaders(code).origin);
      operator = await made.admin(panelHeaders(code).origin, 'operator');
      courier = await made.courier();
    }

    beforeAll(async () => {
      clock.set(T0);
      await actors();
      merchant = await new TestActors(app, code).merchant(admin, `Merchant ${randomUUID()}`);
    });

    const stop = (lat: number, name: string) => ({
      address: '12 Example St',
      postcode: POSTCODE[code]!,
      point: { lat, lng: 153.02 },
      contactName: name,
      contactPhone: '+61 400 000 417',
    });
    const book = () =>
      send('post', '/delivery/deliveries', merchant.headers, {
        externalReference: `PAY-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, 'Shop'),
        dropoff: stop(-27.49, 'Recipient'),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });

    async function settle() {
      const relay = app.get<OutboxRelay>(OUTBOX_RELAY);
      const dispatcher = app.get<EventDispatcher>(EVENT_DISPATCHER);
      for (let round = 0; round < 5; round += 1) {
        await sql.query(
          `UPDATE "platform"."event_delivery" SET "next_attempt_at" = $1::timestamptz
            WHERE "status" = 'pending' AND "subscriber" LIKE 'billing.%'
              AND "next_attempt_at" > $1::timestamptz`,
          [clock.now().toString()],
        );
        while ((await relay.runOnce()).published > 0);
        while ((await dispatcher.runOnce()).claimed > 0);
      }
    }

    async function settleUntil(check: () => Promise<boolean>) {
      for (let attempt = 0; attempt < 25; attempt += 1) {
        await settle();
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }

    async function deliver(id: string) {
      const assigned = await send(
        'post',
        `/delivery/admin/deliveries/${id}/dispatch`,
        admin.headers,
        {
          type: 'courier_assigned',
          courierId: courier.accountId,
          vehicle: 'car',
        },
      );
      expect(assigned.status).toBe(200);
      const pin = (await app
        .get(DeliveryRecipients, { strict: false })
        .forNotification(testCallContext(marketOf(code), 'system'), id as Id<'Delivery'>))!
        .recipientPin!;
      for (const body of [
        { type: 'arrived_at_pickup' },
        { type: 'picked_up' },
        { type: 'arrived_at_dropoff' },
        { type: 'delivered', proof: { kind: 'pin', pin } },
      ]) {
        const done = await send(
          'post',
          `/delivery/courier/deliveries/${id}/events`,
          courier.headers,
          body,
        );
        expect(done.status).toBe(200);
      }
    }

    const account = async () =>
      (await send('get', `${base}/accounts/${merchant.merchantId}`, admin.headers))
        .body as AccountBody;
    const runDue = async () => {
      const ran = await app
        .get(RunDueCharges, { strict: false })
        .execute(testCallContext(marketOf(code), 'system'), {});
      expect(ran.ok).toBe(true);
    };

    it('opens an account, saves a card through the gateway, and keeps merchants out', async () => {
      const settings = filed();
      const denied = await send('get', `${base}/accounts`, merchant.headers);
      expect([401, 403]).toContain(denied.status);

      const opened = await send('post', `${base}/accounts`, admin.headers, {
        merchantId: merchant.merchantId,
      });
      expect(opened.status).toBe(201);
      expect(opened.body).toMatchObject({
        merchantId: merchant.merchantId,
        gateway: 'fake',
        terms: settings.payments.defaultTerms,
        currency: settings.currency,
        held: false,
        methods: [],
      });
      const again = await send('post', `${base}/accounts`, admin.headers, {
        merchantId: merchant.merchantId,
      });
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        409,
        'payments.account-exists',
      ]);

      // The fake's setup page saves a test card at once; the panel then reads the methods again.
      const setup = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/method-setup`,
        admin.headers,
      );
      expect(setup.status).toBe(200);
      expect((setup.body as { setup: { kind: string } }).setup.kind).toBe('redirect');
      const refreshed = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/methods/refresh`,
        admin.headers,
      );
      expect(refreshed.status).toBe(200);
      const body = refreshed.body as AccountBody;
      expect(body.methods).toHaveLength(1);
      expect(body.methods[0]).toMatchObject({ kind: 'card', last4: '4242', isDefault: true });
      expect(body.defaultMethodId).toBe(body.methods[0]!.id);
      // No card number reaches the database: the method row holds the gateway's reference only.
      const stored = await sql.query<{ ref: string; last4: string }>(
        'SELECT ref, last4 FROM billing.payment_methods WHERE account_id = $1',
        [body.id],
      );
      expect(stored.rows.map((row) => row.last4)).toEqual(['4242']);

      // The operator role holds no payment permission (a custom role may be given one).
      expect(
        (await send('get', `${base}/accounts/${merchant.merchantId}`, operator.headers)).status,
      ).toBe(403);
      const noCharge = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/top-ups`,
        operator.headers,
        {
          amount: String(settings.payments.topUp.min),
        },
      );
      expect(noCharge.status).toBe(403);
    });

    it('pays an issued statement: postpaid by an automatic charge, prepaid from the wallet', async () => {
      const settings = filed();
      const prepaid = settings.payments.defaultTerms === 'prepaid';
      if (prepaid) {
        const low = await send(
          'post',
          `${base}/accounts/${merchant.merchantId}/top-ups`,
          admin.headers,
          {
            amount: String(settings.payments.topUp.min - 1),
          },
        );
        expect([low.status, (low.body as { code: string }).code]).toEqual([
          422,
          'payments.top-up-out-of-range',
        ]);
        const topUp = await send(
          'post',
          `${base}/accounts/${merchant.merchantId}/top-ups`,
          admin.headers,
          {
            amount: String(settings.payments.topUp.max),
          },
        );
        expect(topUp.status).toBe(200);
        expect(topUp.body).toMatchObject({
          purpose: 'top-up',
          status: 'succeeded',
          via: 'gateway',
        });
        expect((await account()).walletBalance).toBe(String(settings.payments.topUp.max));
      }

      const booked = await book();
      expect(booked.status).toBe(201);
      await deliver((booked.body as { id: string }).id);
      await settleUntil(async () => {
        const found = await sql.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM billing.fee_lines WHERE merchant_id = $1',
          [merchant.merchantId],
        );
        return found.rows[0]!.n >= 1;
      });
      const draft = await send('post', '/billing/admin/statements', admin.headers, {
        merchantId: merchant.merchantId,
        period: 'month',
        periodStart: '2026-11-01',
      });
      expect(draft.status).toBe(200);
      const statement = draft.body as { id: string; gross: string; version: number };

      clock.set(ISSUE_AT);
      await actors();
      const issued = await send(
        'post',
        `/billing/admin/statements/${statement.id}/issue`,
        admin.headers,
        {
          expectedVersion: statement.version,
        },
      );
      expect(issued.status).toBe(200);
      await settleUntil(async () => {
        const found = await sql.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM billing.charges WHERE statement_id = $1',
          [statement.id],
        );
        return found.rows[0]!.n >= 1;
      });

      if (prepaid) {
        const after = await account();
        const paid = after.charges.find((charge) => charge.statementId === statement.id)!;
        expect(paid).toMatchObject({ via: 'wallet', status: 'succeeded', amount: statement.gross });
        expect(after.walletBalance).toBe(
          String(BigInt(settings.payments.topUp.max) - BigInt(statement.gross)),
        );
        expect(after.walletEntries.map((entry) => entry.kind).sort()).toEqual([
          'statement',
          'top-up',
        ]);
      } else {
        const scheduled = (await account()).charges.find(
          (charge) => charge.statementId === statement.id,
        )!;
        expect(scheduled).toMatchObject({
          via: 'gateway',
          status: 'scheduled',
          amount: statement.gross,
        });
        await runDue();
        const paid = (await account()).charges.find((charge) => charge.id === scheduled.id)!;
        expect(paid).toMatchObject({ status: 'succeeded', attempts: 1 });
        expect(fake.charges.size).toBeGreaterThan(0);
        // A second run charges nothing twice (one live charge per statement, in the database too).
        await runDue();
        const dup = await sql
          .query(
            `INSERT INTO billing.charges (market_id, tenant_id, id, account_id, merchant_id, purpose,
               statement_id, amount, currency, via, gateway, method_id, status, attempts, next_attempt_at,
               refunded, requested_by, created_at, updated_at, version)
             SELECT market_id, tenant_id, gen_random_uuid(), account_id, merchant_id, purpose,
               statement_id, amount, currency, via, gateway, method_id, 'scheduled', 0, next_attempt_at,
               0, requested_by, created_at, updated_at, 1
             FROM billing.charges WHERE id = $1`,
            [scheduled.id],
          )
          .then(
            () => 'inserted',
            (error: { code?: string }) => error.code,
          );
        expect(dup).toBe('23505');
      }
    });

    it('keeps a try that may have reached the gateway, refuses a second top-up, and takes its late success', async () => {
      const settings = filed();
      if (settings.payments.defaultTerms !== 'prepaid') return;
      const before = BigInt((await account()).walletBalance);
      fake.failNext({ code: 'fake.timeout', transient: true });
      const lost = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/top-ups`,
        admin.headers,
        {
          amount: String(settings.payments.topUp.min),
        },
      );
      expect(lost.status).toBe(200);
      const charge = lost.body as ChargeBody;
      expect(charge).toMatchObject({ status: 'sending', attempts: 0 });
      // A double submit (or an admin trying again) never starts a second charge.
      const again = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/top-ups`,
        admin.headers,
        {
          amount: String(settings.payments.topUp.min),
        },
      );
      expect([again.status, (again.body as { code: string }).code]).toEqual([
        409,
        'payments.top-up-pending',
      ]);
      // The provider took it after all: its webhook settles the try and credits the wallet.
      const event = JSON.stringify({
        id: `evt_${randomUUID().replaceAll('-', '')}`,
        type: 'payment.updated',
        kind: 'charge-succeeded',
        chargeRef: 'fpay_late_1',
        chargeId: charge.id,
        attempt: 1,
      });
      const hook = await request(app.getHttpServer())
        .post(`/payments/${code}/webhooks/fake`)
        .set('content-type', 'application/json')
        .set('x-fake-signature', signFakeWebhook(event))
        .send(event);
      expect(hook.status).toBe(200);
      const after = await account();
      expect(after.charges.find((row) => row.id === charge.id)).toMatchObject({
        status: 'succeeded',
        attempts: 1,
      });
      expect(BigInt(after.walletBalance)).toBe(before + BigInt(settings.payments.topUp.min));
      // A stale failure of that try changes nothing.
      const stale = JSON.stringify({
        id: `evt_${randomUUID().replaceAll('-', '')}`,
        type: 'payment.updated',
        kind: 'charge-failed',
        chargeRef: 'fpay_late_0',
        chargeId: charge.id,
        attempt: 1,
      });
      await request(app.getHttpServer())
        .post(`/payments/${code}/webhooks/fake`)
        .set('content-type', 'application/json')
        .set('x-fake-signature', signFakeWebhook(stale))
        .send(stale);
      expect((await account()).charges.find((row) => row.id === charge.id)).toMatchObject({
        status: 'succeeded',
      });
      // Another payment of the same try arrives (paid twice): kept, flagged, never credited twice.
      const twice = JSON.stringify({
        id: `evt_${randomUUID().replaceAll('-', '')}`,
        type: 'payment.updated',
        kind: 'charge-succeeded',
        chargeRef: 'fpay_late_2',
        chargeId: charge.id,
        attempt: 1,
      });
      const flagged = await request(app.getHttpServer())
        .post(`/payments/${code}/webhooks/fake`)
        .set('content-type', 'application/json')
        .set('x-fake-signature', signFakeWebhook(twice))
        .send(twice);
      expect(flagged.status).toBe(200);
      const listed = await send(
        'get',
        `${base}/charges?merchantId=${merchant.merchantId}&overpaid=true`,
        admin.headers,
      );
      expect(listed.status).toBe(200);
      expect((listed.body as { charges: (ChargeBody & { overpaid: boolean })[] }).charges).toEqual([
        expect.objectContaining({
          id: charge.id,
          status: 'succeeded',
          overpaid: true,
          failureCode: 'payments.paid-twice',
        }),
      ]);
      expect(BigInt((await account()).walletBalance)).toBe(
        before + BigInt(settings.payments.topUp.min),
      );
      const stored = await sql.query<{ extra_charge_ref: string }>(
        'SELECT extra_charge_ref FROM billing.charges WHERE id = $1',
        [charge.id],
      );
      expect(stored.rows[0]!.extra_charge_ref).toBe('fpay_late_2');
      const published = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM billing.outbox
          WHERE type = 'billing.overpayment-detected.v1' AND aggregate_id = $1`,
        [charge.id],
      );
      expect(published.rows[0]!.n).toBe(1);
    });

    it('retries a declined card by the Market schedule and never charges one attempt twice', async () => {
      const settings = filed();
      if (settings.payments.defaultTerms !== 'prepaid') {
        // Postpaid: the same path runs through a top-up-free manual statement charge in the
        // unit tests; here a declined default card on a prepaid account is enough.
        return;
      }
      const attached = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/methods`,
        admin.headers,
        {
          sourceToken: FAKE_TOKENS.declined,
        },
      );
      expect(attached.status).toBe(200);
      const declined = (attached.body as AccountBody).methods.find((method) => !method.isDefault)!;
      const setDefault = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/methods/${declined.id}/default`,
        admin.headers,
      );
      expect(setDefault.status).toBe(200);
      const topUp = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/top-ups`,
        admin.headers,
        {
          amount: String(settings.payments.topUp.min),
        },
      );
      expect(topUp.status).toBe(200);
      const first = topUp.body as ChargeBody;
      expect(first).toMatchObject({
        status: 'scheduled',
        attempts: 1,
        failureCode: 'fake.card_declined',
      });
      expect(Temporal.Instant.from(first.nextAttemptAt!).toString()).toBe(
        clock
          .now()
          .add({ hours: settings.payments.retryDays[0]! * 24 })
          .toString(),
      );
      const before = fake.charges.size;
      await runDue();
      expect(fake.charges.size).toBe(before);

      for (const days of settings.payments.retryDays) {
        clock.advance(Temporal.Duration.from({ hours: days * 24 }));
        await runDue();
      }
      // Sessions are short: new actors after the days that passed.
      await actors();
      const last = (await account()).charges.find((charge) => charge.id === first.id)!;
      expect(last).toMatchObject({
        status: 'failed',
        attempts: settings.payments.retryDays.length + 1,
      });
      // Back to the good card for the rest of the story.
      const good = (await account()).methods.find((method) => method.id !== declined.id)!;
      await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/methods/${good.id}/default`,
        admin.headers,
      );
    });

    it('stops new bookings under a credit hold, and lets them again once it is released', async () => {
      const hold = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/credit-hold`,
        admin.headers,
        {
          hold: 'hold',
          reason: 'Disputed statement',
        },
      );
      expect(hold.status).toBe(200);
      expect(hold.body).toMatchObject({ held: true, manualHold: 'hold' });
      const refused = await book();
      expect([refused.status, (refused.body as { code: string }).code]).toEqual([
        402,
        'billing.credit-hold',
      ]);
      const noReason = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/credit-hold`,
        admin.headers,
        {
          hold: 'release',
        },
      );
      expect(noReason.status).toBe(400);
      const cleared = await send(
        'post',
        `${base}/accounts/${merchant.merchantId}/credit-hold`,
        admin.headers,
        {
          hold: 'none',
        },
      );
      expect(cleared.status).toBe(200);
      expect((cleared.body as AccountBody).held).toBe(false);
      expect((await book()).status).toBe(201);
    });

    it('refunds only with a second admin, in the application and in the database', async () => {
      const paid = (await account()).charges.find(
        (charge) => charge.status === 'succeeded' && charge.via === 'gateway',
      )!;
      expect(paid).toBeDefined();
      const tooMuch = await send(
        'post',
        `${base}/charges/${paid.id}/refund-requests`,
        admin.headers,
        {
          amount: (BigInt(paid.amount) + 1n).toString(),
          reason: 'Too much',
        },
      );
      expect([tooMuch.status, (tooMuch.body as { code: string }).code]).toEqual([
        422,
        'payments.refund-too-large',
      ]);
      const asked = await send(
        'post',
        `${base}/charges/${paid.id}/refund-requests`,
        admin.headers,
        {
          amount: '1',
          reason: 'Goodwill',
        },
      );
      expect(asked.status).toBe(201);
      const approvalId = (asked.body as { id: string }).id;

      const self = await send('post', `${base}/approvals/${approvalId}/decision`, admin.headers, {
        decision: 'approved',
      });
      expect([self.status, (self.body as { code: string }).code]).toEqual([
        403,
        'approval.same-admin',
      ]);
      // The database refuses it too.
      const direct = await sql
        .query(
          `UPDATE billing.payment_approvals SET status = 'approved', decided_by = requested_by,
             decided_at = now() WHERE id = $1`,
          [approvalId],
        )
        .then(
          () => 'updated',
          (error: { code?: string }) => error.code,
        );
      expect(direct).toBe('23514');

      const decided = await send(
        'post',
        `${base}/approvals/${approvalId}/decision`,
        admin2.headers,
        {
          decision: 'approved',
        },
      );
      expect(decided.status).toBe(200);
      expect(decided.body).toMatchObject({ status: 'approved' });
      expect(fake.refunds.some((refund) => refund.amount.amount === 1n)).toBe(true);
      const after = (await account()).charges.find((charge) => charge.id === paid.id)!;
      expect(after.refunded).toBe('1');
      const audit = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM platform.audit_log
          WHERE action IN ('billing.payment-approval.requested', 'billing.payment-approval.decided')
            AND target_id = $1`,
        [approvalId],
      );
      expect(audit.rows[0]!.n).toBe(2);
    });

    it('accepts only signed gateway webhooks, each event once', async () => {
      const url = `/payments/${code}/webhooks/fake`;
      const event = JSON.stringify({
        id: `evt_${randomUUID().replaceAll('-', '')}`,
        type: 'payment.updated',
        kind: 'charge-succeeded',
        chargeRef: 'fpay_unknown',
      });
      const unsigned = await request(app.getHttpServer())
        .post(url)
        .set('content-type', 'application/json')
        .set('x-fake-signature', '0'.repeat(64))
        .send(event);
      expect(unsigned.status).toBe(400);
      for (let time = 0; time < 2; time += 1) {
        const signed = await request(app.getHttpServer())
          .post(url)
          .set('content-type', 'application/json')
          .set('x-fake-signature', signFakeWebhook(event))
          .send(event);
        expect(signed.status).toBe(200);
      }
      const kept = await sql.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM billing.provider_events WHERE event_id = $1`,
        [(JSON.parse(event) as { id: string }).id],
      );
      expect(kept.rows[0]!.n).toBe(1);
    });
  });
});
