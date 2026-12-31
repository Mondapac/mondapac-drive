import { randomInt, randomUUID } from 'node:crypto';
import { Temporal, type Id, type MarketId } from '@mondapac-drive/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac-drive/shared-kernel/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client } from 'pg';
import request from 'supertest';
import {
  COMMUNICATIONS_SETTINGS,
  MASKED_VOICE,
  WEBHOOK_VERIFIER,
  type CommunicationsSettingsProvider,
} from '../../src/modules/communications/application/ports';
import { PurgeCommunications } from '../../src/modules/communications/application/use-cases/maintenance.use-case';
import {
  ConfigCommunicationsSettings,
  FakeMaskedVoice,
  twilioSignature,
  TwilioWebhookVerifier,
} from '../../src/modules/communications/infrastructure/communications-adapters';
import { IssueTrackingLink } from '../../src/modules/tracking';
import { CLOCK } from '../../src/platform/clock/clock.module';
import { SubscriptionRegistry } from '../../src/platform/events/event-subscriptions';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { issueDelivery } from '../../src/platform/persistence/outbox/delivery-ledger';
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

// Package 90 end to end on the real application and database, for both Market fixtures: a
// courier and a recipient write to each other, the courier gets a call code and the voice
// webhook connects it from the pool number, the recipient answers by SMS and rings back, a
// dispatcher reads the transcript, and no answer ever holds a recipient's number. The provider
// is faked; its webhook signatures are real.

const TOKEN = 'a'.repeat(32);
const BASE = 'https://api.drive.example';
const POSTCODE: Readonly<Record<string, string>> = { AU: '4000', ZZ: '1000' };
const PREFIX: Readonly<Record<string, string>> = { AU: '+614', ZZ: '+9995' };
/** AU ships with no numbers bought: the test gives it two once the relay is checked. */
const AU_POOL: string[] = ['+61255500101', '+61255500102'];

describe('communications (database integration)', () => {
  const clock = new FixedClock(Temporal.Now.instant());
  const voice = new FakeMaskedVoice();
  const pools = new Map<string, string[]>();
  /** Set to make every counted post, callback and code read as past its limit. */
  let throttled = false;
  const budgets = new Map<string, number>();
  const sid = () => `CA${randomUUID().replaceAll('-', '')}`;
  let app: NestExpressApplication;
  let sql: Client;

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: { DATABASE_URL: testDatabaseUrl(), HOSTED_MARKETS: TEST_MARKETS.join(',') },
      override: (builder) =>
        builder
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue({
            // Only the module's own subject limit, not the request limits of the guard.
            consume: (limitClass: string) =>
              Promise.resolve({
                count: throttled && limitClass === 'communications-message' ? 100_000 : 1,
                msBeforeNext: 60_000,
              }),
          })
          .overrideProvider(MASKED_VOICE)
          .useValue(voice)
          .overrideProvider(WEBHOOK_VERIFIER)
          .useValue(new TwilioWebhookVerifier(TOKEN, BASE))
          .overrideProvider(COMMUNICATIONS_SETTINGS)
          .useFactory({
            inject: [MarketRegistry],
            factory: (markets: MarketRegistry): CommunicationsSettingsProvider => {
              const real = new ConfigCommunicationsSettings(markets);
              return {
                get: (marketId: MarketId) => {
                  const settings = real.get(marketId);
                  const poolNumbers = pools.get(marketId) ?? settings.masking.poolNumbers;
                  const wrongCodesPerMinute =
                    budgets.get(marketId) ?? settings.masking.wrongCodesPerMinute;
                  return {
                    ...settings,
                    masking: { ...settings.masking, poolNumbers, wrongCodesPerMinute },
                  };
                },
              };
            },
          }),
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
    const phone = `${PREFIX[code]}${randomInt(10_000_000, 99_999_999)}`;
    let admin: AdminActor;
    let dispatcher: AdminActor;
    let merchant: MerchantActor;
    let courier: CourierActor;
    let other: CourierActor;
    let deliveryId: string;
    let token: string;
    let pool: string;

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

    /** A signed provider webhook, as Twilio posts it. */
    const webhook = (path: string, params: Record<string, string>, signature?: string) =>
      http()
        .post(`/communications/${code}/twilio/${path}`)
        .set(
          'x-twilio-signature',
          signature ??
            twilioSignature(TOKEN, `${BASE}/communications/${code}/twilio/${path}`, params),
        )
        .type('form')
        .send(params);

    async function deliver(
      name: string,
      type: string,
      payload: Record<string, unknown>,
      id: string = deliveryId,
    ) {
      const subscriber = app.get(SubscriptionRegistry).get(name)!;
      const system = testCallContext(market, 'system', `communications-${randomUUID()}`);
      const eventId = randomUUID();
      await subscriber.handle(
        {
          eventId: eventId as Id,
          type,
          occurredAt: clock.now(),
          market,
          aggregateType: 'delivery',
          aggregateId: id as Id,
          aggregateVersion: 1,
          correlationId: system.correlationId,
          causationId: null,
          payload,
        },
        issueDelivery(
          { eventId: eventId as Id<'event'>, subscriber: name, attempt: 1 },
          market,
          () => clock.now(),
        ),
        system as Parameters<typeof subscriber.handle>[2],
      );
    }

    const changed = (name: string, status: string, id: string = deliveryId) =>
      deliver(
        name,
        'delivery.status-changed.v1',
        {
          deliveryId: id,
          status,
          previousStatus: 'dispatching',
          courierId: courier.accountId,
          reason: null,
        },
        id,
      );

    const courierChat = () =>
      get(`/communications/courier/deliveries/${deliveryId}`, courier.headers);

    beforeAll(async () => {
      const actors = new TestActors(app, code);
      await actors.seedRoles();
      admin = await actors.admin(panelHeaders(code).origin);
      dispatcher = await actors.admin(panelHeaders(code).origin, 'dispatcher');
      merchant = await actors.merchant(admin, `Merchant ${randomUUID()}`);
      courier = await actors.courier();
      other = await actors.courier();
      ({ deliveryId, token } = await bookAssigned(phone));
    });

    /** A delivery booked, assigned to the courier and tracked, with a recipient link. */
    async function bookAssigned(number: string): Promise<{ deliveryId: string; token: string }> {
      const stop = (lat: number, contactPhone: string) => ({
        address: '12 Example St',
        postcode: POSTCODE[code]!,
        point: { lat, lng: 153.02 },
        contactName: 'Some Person',
        contactPhone,
      });
      const created = await post('/delivery/deliveries', merchant.headers, {
        externalReference: `COM-${randomUUID().slice(0, 8)}`,
        pickup: stop(-27.47, `${PREFIX[code]}00000000`),
        dropoff: stop(-27.49, number),
        parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
        mode: 'on_demand',
      });
      expect(created.status).toBe(201);
      const id = (created.body as { id: string }).id;
      await deliver(
        'tracking.delivery-booked',
        'delivery.booked.v1',
        {
          deliveryId: id,
          merchantId: merchant.merchantId,
          status: 'dispatching',
          vehicle: 'car',
          temperature: 'ambient',
          windowStart: null,
          windowEnd: null,
        },
        id,
      );
      const assigned = await post(`/delivery/admin/deliveries/${id}/dispatch`, admin.headers, {
        type: 'courier_assigned',
        courierId: courier.accountId,
        vehicle: 'car',
      });
      expect(assigned.status).toBe(200);
      await changed('tracking.delivery-status-changed', 'assigned', id);
      const issued = await app
        .get(IssueTrackingLink, { strict: false })
        .execute(testCallContext(market, 'system', `link-${randomUUID()}`), {
          deliveryId: id as Id<'Delivery'>,
        });
      if (!issued.ok) throw new Error(issued.error.code);
      return { deliveryId: id, token: issued.value.token };
    }

    it('never gives a courier the contacts’ numbers', async () => {
      const job = await get(`/delivery/courier/deliveries/${deliveryId}`, courier.headers);
      expect(job.status).toBe(200);
      expect(JSON.stringify(job.body)).not.toContain('contactPhone');
      expect(JSON.stringify(job.body)).not.toContain(phone);
    });

    it('relays a call while there is no pool number, and lets the dispatcher close it', async () => {
      pools.set(code, []);
      const call = await post(
        `/communications/courier/deliveries/${deliveryId}/calls`,
        courier.headers,
      );
      expect(call.status).toBe(201);
      expect(call.body).toMatchObject({ mode: 'relay' });
      const relays = await get('/communications/admin/relays?status=open', dispatcher.headers);
      expect(relays.status).toBe(200);
      const relayId = (call.body as { relayId: string }).relayId;
      expect(JSON.stringify(relays.body)).toContain(relayId);
      const closed = await post(
        `/communications/admin/relays/${relayId}/close`,
        dispatcher.headers,
        { note: 'Rang them' },
      );
      expect(closed.status).toBe(200);
      expect(closed.body).toMatchObject({ status: 'closed', note: 'Rang them' });
      pools.set(
        code,
        code === 'AU'
          ? AU_POOL
          : app.get(MarketRegistry).get(market.marketId).communications.masking.poolNumbers,
      );
    });

    it('opens a session at assignment with a pool number and a hash, never the number', async () => {
      await changed('communications.delivery-status-changed', 'assigned');
      const { rows } = await sql.query<{ pool_number: string; recipient_hash: string }>(
        `SELECT * FROM communications.sessions WHERE market_id = $1 AND delivery_id = $2`,
        [code, deliveryId],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.pool_number).toMatch(/^\+/);
      pool = rows[0]!.pool_number;
      expect(JSON.stringify(rows)).not.toContain(phone);
    });

    it('carries the chat both ways, filtered, with the SMS from the pool number', async () => {
      const sentBefore = voice.sent.length;
      const fromCourier = await post(
        `/communications/courier/deliveries/${deliveryId}/messages`,
        courier.headers,
        { channel: 'recipient', body: 'Ring me on 0400 123 456, you shit' },
      );
      expect(fromCourier.status).toBe(201);
      expect(fromCourier.body).toMatchObject({
        body: 'Ring me on [hidden], you ****',
        filtered: true,
        mine: true,
      });
      expect(voice.sent.slice(sentBefore)).toEqual([
        { from: pool, to: phone, body: 'Ring me on [hidden], you ****' },
      ]);

      const quick = await post(`/communications/links/${token}/chat`, {}, { quickReply: 0 });
      expect(quick.status).toBe(201);
      expect(quick.body).toMatchObject({ author: 'recipient', via: 'web', quickReply: true });

      const page = await get(`/communications/links/${token}/chat`, {});
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({ enabled: true, open: true });
      expect((page.body as { messages: unknown[] }).messages).toHaveLength(2);
      expect(JSON.stringify(page.body)).not.toContain(phone);

      const mine = await courierChat();
      expect(mine.status).toBe(200);
      expect(mine.body).toMatchObject({ calling: 'masked', open: true });
      expect(JSON.stringify(mine.body)).not.toContain(phone);

      const stranger = await get(`/communications/courier/deliveries/${deliveryId}`, other.headers);
      expect(stranger.status).toBe(404);
      const unknown = await get(`/communications/links/${'x'.repeat(32)}/chat`, {});
      expect(unknown.status).toBe(404);
      expect(unknown.body).toMatchObject({ code: 'communications.link-unavailable' });
    });

    it('connects a call once by its code, only on a signed webhook', async () => {
      const call = await post(
        `/communications/courier/deliveries/${deliveryId}/calls`,
        courier.headers,
      );
      expect(call.status).toBe(201);
      const { code: digits, dial } = call.body as { code: string; dial: string };
      expect(call.body).toMatchObject({ mode: 'masked', dial: pool });
      expect(digits).toMatch(/^\d{6}$/);
      const from = '+15550001111';

      const forged = await webhook('voice', { From: from, To: dial }, 'forged');
      expect(forged.status).toBe(403);
      const answered = await webhook('voice', { From: from, To: dial });
      expect(answered.status).toBe(200);
      expect(answered.text).toContain('<Gather numDigits="6"');

      const wrong = digits === '000000' ? '000001' : '000000';
      const again = await webhook('voice/code?try=1', { From: from, To: dial, Digits: wrong });
      expect(again.text).toContain('try=2');
      const last = await webhook('voice/code?try=3', { From: from, To: dial, Digits: wrong });
      expect(last.text).not.toContain('<Gather');

      const callSid = sid();
      const typed = { From: from, To: dial, Digits: digits, CallSid: callSid };
      const connected = await webhook('voice/code?try=2', typed);
      expect(connected.text).toContain(`<Dial callerId="${pool}"`);
      expect(connected.text).toContain(`<Number>${phone}</Number>`);
      // The same webhook again, and the same code from another phone call.
      expect((await webhook('voice/code?try=2', typed)).text).toContain('<Hangup/>');
      const reused = await webhook('voice/code?try=1', { ...typed, CallSid: sid() });
      expect(reused.text).not.toContain('<Dial');

      const callId = /status\?call=([0-9a-f-]{36})/.exec(connected.text)![1]!;
      const outcome = { CallSid: callSid, DialCallStatus: 'completed', DialCallDuration: '42' };
      const done = await webhook(`voice/status?call=${callId}`, outcome);
      expect(done.status).toBe(200);
      await webhook(`voice/status?call=${callId}`, { ...outcome, DialCallDuration: '7' });
      const { rows } = await sql.query(
        `SELECT status, duration_seconds, code_hash FROM communications.calls WHERE id = $1`,
        [callId],
      );
      expect(rows[0]).toMatchObject({ status: 'completed', duration_seconds: 42 });
      expect((rows[0] as { code_hash: string }).code_hash).not.toContain(digits);
    });

    it('takes the recipient’s SMS once, ignores strangers and forwards a callback', async () => {
      const sms = {
        From: phone,
        To: pool,
        Body: 'Leave it at the door',
        MessageSid: `SM${randomUUID().replaceAll('-', '')}`,
      };
      expect((await webhook('sms', sms)).status).toBe(200);
      expect((await webhook('sms', sms)).status).toBe(200);
      const stranger = await webhook('sms', { ...sms, From: '+15550002222', MessageSid: 'SMx' });
      expect(stranger.text).toContain('<Response></Response>');
      const { rows } = await sql.query(
        `SELECT via FROM communications.messages WHERE delivery_id = $1 AND via = 'sms'`,
        [deliveryId],
      );
      expect(rows).toHaveLength(1);

      const ring = { From: phone, To: pool, CallSid: sid() };
      const back = await webhook('voice', ring);
      expect((await webhook('voice', ring)).text).toBe(back.text);
      throttled = true;
      const flood = await webhook('voice', { ...ring, CallSid: sid() });
      throttled = false;
      expect(flood.text).not.toContain('<Dial');
      expect(flood.text).toContain('<Say>');
      const callbacks = await sql.query(
        `SELECT 1 FROM communications.calls
          WHERE delivery_id = $1 AND direction = 'recipient-callback'`,
        [deliveryId],
      );
      expect(callbacks.rows).toHaveLength(1);
      expect(back.status).toBe(200);
      const support = app.get(MarketRegistry).get(market.marketId).tracking.recipientSupportPhone;
      expect(back.text).toContain(`<Number>${support}</Number>`);
      const relays = await sql.query(
        `SELECT reason FROM communications.relays WHERE delivery_id = $1 AND status = 'open'`,
        [deliveryId],
      );
      expect(relays.rows).toEqual([{ reason: 'callback-forwarded' }]);
    });

    it('shows the dispatcher an audited transcript, and handles a report', async () => {
      const said = await post(
        `/communications/admin/deliveries/${deliveryId}/messages`,
        dispatcher.headers,
        { body: 'Use gate 2' },
      );
      expect(said.status).toBe(201);
      const transcript = await get(
        `/communications/admin/deliveries/${deliveryId}/transcript`,
        dispatcher.headers,
      );
      expect(transcript.status).toBe(200);
      expect(transcript.body).toMatchObject({ poolNumber: pool, sessionOpen: true });
      expect((transcript.body as { calls: unknown[] }).calls.length).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(transcript.body)).not.toContain(phone);
      const audit = await sql.query(
        `SELECT 1 FROM platform.audit_log
          WHERE action = 'communications.transcript.viewed' AND target_id = $1`,
        [deliveryId],
      );
      expect(audit.rows.length).toBeGreaterThan(0);

      const messageId = (
        transcript.body as { messages: { id: string; channel: string }[] }
      ).messages.find((message) => message.channel === 'recipient')!.id;
      const reported = await post(
        `/communications/links/${token}/chat/${messageId}/reports`,
        {},
        { reason: 'Rude' },
      );
      expect(reported.status).toBe(201);
      const { reportId } = reported.body as { reportId: string };
      const open = await get('/communications/admin/reports', dispatcher.headers);
      expect(JSON.stringify(open.body)).toContain(reportId);
      const read = await sql.query<{ n: string }>(
        `SELECT count(*) AS n FROM platform.audit_log
          WHERE action = 'communications.reports.viewed' AND market_id = $1`,
        [code],
      );
      expect(Number(read.rows[0]!.n)).toBeGreaterThan(0);
      const resolved = await post(
        `/communications/admin/reports/${reportId}/resolve`,
        dispatcher.headers,
        {},
      );
      expect(resolved.body).toMatchObject({ status: 'resolved', reportedBy: 'recipient' });
    });

    it('refuses an expired code, and a signature made for another Market', async () => {
      const call = await post(
        `/communications/courier/deliveries/${deliveryId}/calls`,
        courier.headers,
      );
      const { code: digits } = call.body as { code: string };
      const typed = { From: '+15550001111', To: pool, Digits: digits, CallSid: sid() };
      const settings = app.get(MarketRegistry).get(market.marketId).communications;
      const before = clock.now();
      clock.advance(Temporal.Duration.from({ seconds: settings.masking.callCodeSeconds + 1 }));
      expect((await webhook('voice/code?try=1', typed)).text).not.toContain('<Dial');
      clock.set(before);

      const elsewhere = TEST_MARKETS.find((item) => item !== code)!;
      const params = { From: '+15550001111', To: pool };
      const replayed = await webhook(
        'voice',
        params,
        twilioSignature(TOKEN, `${BASE}/communications/${elsewhere}/twilio/voice`, params),
      );
      expect(replayed.status).toBe(403);
    });

    it('stops asking for codes once a pool number took its wrong ones', async () => {
      const guesser = { From: '+15550009999', To: pool };
      const { rows } = await sql.query<{ n: string }>(
        `SELECT count(*) AS n FROM communications.code_failures
          WHERE market_id = $1 AND pool_number = $2`,
        [code, pool],
      );
      budgets.set(code, Number(rows[0]!.n) + 2);
      clock.advance(Temporal.Duration.from({ seconds: 1 }));
      const first = await webhook('voice/code?try=1', { ...guesser, Digits: '1', CallSid: sid() });
      expect(first.text).toContain('<Gather');
      const second = await webhook('voice/code?try=1', { ...guesser, Digits: '1', CallSid: sid() });
      expect(second.text).not.toContain('<Gather');
      const call = await post(
        `/communications/courier/deliveries/${deliveryId}/calls`,
        courier.headers,
      );
      const { code: digits } = call.body as { code: string };
      const right = await webhook('voice/code?try=1', {
        ...guesser,
        Digits: digits,
        CallSid: sid(),
      });
      expect(right.text).not.toContain('<Dial');
      expect((await webhook('voice', { ...guesser, CallSid: sid() })).text).not.toContain(
        '<Gather',
      );
      // A minute on, the number asks again.
      const before = clock.now();
      clock.advance(Temporal.Duration.from({ seconds: 61 }));
      expect((await webhook('voice', { ...guesser, CallSid: sid() })).text).toContain('<Gather');
      clock.set(before);
      budgets.delete(code);
    });

    it('answers nothing of a delivery to another courier, link or delivery', async () => {
      const second = await bookAssigned(`${PREFIX[code]}${randomInt(10_000_000, 99_999_999)}`);
      const said = await post(
        `/communications/courier/deliveries/${second.deliveryId}/messages`,
        courier.headers,
        { channel: 'recipient', body: 'On my way' },
      );
      expect(said.status).toBe(201);
      const messageId = (said.body as { id: string }).id;
      const base = `/communications/courier/deliveries/${second.deliveryId}`;
      const attempts = async (who: CourierActor) => [
        (await post(`${base}/messages`, who.headers, { channel: 'recipient', body: 'x' })).status,
        (await post(`${base}/calls`, who.headers)).status,
        (
          await post(`/communications/courier/messages/${messageId}/reports`, who.headers, {
            reason: 'x',
          })
        ).status,
      ];
      expect(await attempts(other)).toEqual([404, 404, 404]);

      // Another delivery's message cannot be reported through this delivery's link.
      const crossed = await post(
        `/communications/links/${token}/chat/${messageId}/reports`,
        {},
        { reason: 'x' },
      );
      expect(crossed.status).toBe(404);

      for (const event of [
        { type: 'courier_unassigned' },
        { type: 'courier_assigned', courierId: other.accountId, vehicle: 'car' },
      ]) {
        const done = await post(
          `/delivery/admin/deliveries/${second.deliveryId}/dispatch`,
          admin.headers,
          event,
        );
        expect(done.status).toBe(200);
      }
      expect(await attempts(courier)).toEqual([404, 404, 404]);
      expect((await get(base, courier.headers)).status).toBe(404);

      const before = clock.now();
      const hours = app.get(MarketRegistry).get(market.marketId).tracking.trackingLinkTtlHours;
      clock.advance(Temporal.Duration.from({ hours, minutes: 1 }));
      const chat = `/communications/links/${second.token}/chat`;
      for (const answer of [await get(chat, {}), await post(chat, {}, { body: 'x' })]) {
        expect(answer.status).toBe(404);
        expect(answer.body).toMatchObject({ code: 'communications.link-unavailable' });
      }
      clock.set(before);
    });

    it('closes after the Market’s minutes, and purges after its retention', async () => {
      const settings = app.get(MarketRegistry).get(market.marketId).communications;
      const cancelled = await post(
        `/delivery/admin/deliveries/${deliveryId}/cancel`,
        admin.headers,
        { reason: 'No longer needed' },
      );
      expect(cancelled.status).toBe(200);
      await deliver('communications.delivery-cancelled', 'delivery.cancelled.v1', {
        deliveryId,
        previousStatus: 'assigned',
        reason: 'operator-cancelled',
      });
      expect((await courierChat()).body).toMatchObject({ open: true });
      clock.advance(
        Temporal.Duration.from({ minutes: settings.masking.sessionMinutesAfterEnd + 1 }),
      );
      // The courier's and the admin's sessions outlive the shortest window (15 minutes).
      const after = await courierChat();
      if (after.status === 200) {
        expect(after.body).toMatchObject({ open: false, calling: 'off' });
        const late = await post(
          `/communications/courier/deliveries/${deliveryId}/messages`,
          courier.headers,
          { channel: 'dispatch', body: 'Late' },
        );
        expect(late.status).toBe(409);
      }

      clock.advance(Temporal.Duration.from({ hours: (settings.transcriptRetentionDays + 1) * 24 }));
      const purged = await app
        .get(PurgeCommunications, { strict: false })
        .execute(testCallContext(market, 'system', `purge-${randomUUID()}`), {});
      expect(purged.ok).toBe(true);
      const left = await sql.query(
        `SELECT 1 FROM communications.messages WHERE delivery_id = $1
          UNION ALL SELECT 1 FROM communications.calls WHERE delivery_id = $1
          UNION ALL SELECT 1 FROM communications.sessions WHERE delivery_id = $1`,
        [deliveryId],
      );
      expect(left.rows).toHaveLength(0);
    });
  });
});
