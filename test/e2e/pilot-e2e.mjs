// `pnpm e2e:pilot --market AU|ZZ`: one pilot delivery from booking to the courier's payout line,
// through the real HTTP routes of a built API and worker running as two processes (handoff 59).
// It runs locally only (never per pull request): a local PostgreSQL and Redis, NODE_ENV
// development or test, a database whose name ends in _dev or _test. See test/e2e/README.md.
//
//   marketplace books (carrier API: quote, booking, webhook subscription)
//   -> dispatch offers it to the online courier nearest the pickup -> the courier accepts
//   -> recipient tracking link -> pickup with a cold-chain reading -> drop-off, a wrong PIN
//   refused, then the right one -> delivery events and the merchant's webhook calls
//   -> the tracking link ends -> the courier's payout line and the admin's view of it.
//
// Every step is timed; the report goes to .dev/e2e/report-<market>.json and to stdout.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DriveHttp, DriveRequestError, pause, waitFor } from './lib/http.mjs';
import { openOperator } from './lib/operator.mjs';
import { prepareLocalRun, requireApi, ROOT, startStack } from './lib/stack.mjs';
import { signInAdmin, signInCourier } from './lib/sessions.mjs';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : args[index + 1];
};
const market = flag('market');
if (market === undefined || !/^[A-Z]{2}$/.test(market)) {
  process.stderr.write('usage: pilot-e2e --market <id> [--port <n>] [--logs]\n');
  process.exit(1);
}
const refusal = prepareLocalRun();
if (refusal !== null) {
  process.stderr.write(`pilot-e2e refused: ${refusal}\n`);
  process.exit(1);
}

const steps = [];
async function step(name, fn) {
  const started = performance.now();
  try {
    const detail = await fn();
    steps.push({ name, ok: true, ms: Math.round(performance.now() - started), detail });
    process.stdout.write(`  ok  ${name} (${Math.round(performance.now() - started)} ms)\n`);
    return detail;
  } catch (error) {
    steps.push({
      name,
      ok: false,
      ms: Math.round(performance.now() - started),
      error: String(error),
    });
    process.stdout.write(`  FAIL ${name}: ${error}\n`);
    throw error;
  }
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

const outDir = path.join(ROOT, '.dev/e2e');
const seedFile = path.join(outDir, `${market}.json`);
const data = JSON.parse(
  readFileSync(path.join(ROOT, 'scripts/dev-seed/markets', `${market}.json`), 'utf8'),
);

// 0. A fresh seed (first admin, merchant + API key, approved cold-chain courier) for this run.
mkdirSync(outDir, { recursive: true, mode: 0o700 });
rmSync(seedFile, { force: true });
process.stdout.write(`pilot e2e, Market ${market}\n`);
const seeded = spawnSync(
  process.execPath,
  [
    path.join(ROOT, 'scripts/dev-seed.mjs'),
    '--market',
    market,
    '--samples',
    '0',
    '--out',
    seedFile,
  ],
  {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, DEV_SEED_SKIP_BUILD: '1' },
  },
);
if (seeded.status !== 0) {
  process.stderr.write(
    'pilot-e2e: the dev seed failed (exit 2 = this database was seeded already: use a fresh one)\n',
  );
  process.exit(1);
}
const seed = JSON.parse(readFileSync(seedFile, 'utf8'));

const stack = await startStack({
  port: Number(flag('port') ?? 3190),
  logs: args.includes('--logs'),
});
const operator = await openOperator();
const base = new DriveHttp(stack.baseUrl, market, { retryThrottled: true });
// Three different client addresses behind the edge: the marketplace, the courier's phone and
// the recipient's phone. The panel's admin is a fourth.
const marketplace = base.as('203.0.113.10');
const phone = base.as('203.0.113.20');
const recipient = base.as('203.0.113.30');
const adminHttp = base.as('203.0.113.40');
const merchantAuth = { authorization: `Bearer ${seed.merchant.apiKey}` };
let failed = false;

try {
  const admin = await step('admin signs in with password and authenticator code', () =>
    signInAdmin(adminHttp, seed),
  );

  await step('the seed delivery is cancelled, so the courier is free', async () => {
    await adminHttp.send(
      'POST',
      `/delivery/admin/deliveries/${seed.assignedDelivery.deliveryId}/cancel`,
      admin,
      { reason: 'pilot e2e: free the courier' },
    );
  });

  const subscription = await step(
    'marketplace subscribes a webhook for delivery events',
    async () => {
      const created = await marketplace.send(
        'POST',
        '/notifications/webhook-subscriptions',
        merchantAuth,
        {
          url: 'https://hooks.example.com/mondapac-drive/pilot-e2e',
          eventTypes: ['delivery.booked', 'delivery.status-changed', 'delivery.cancelled'],
        },
        { accept: [201, 200, 400] },
      );
      if (created.status === 400) {
        // The Market's event type names come from the API's own error; take every one offered.
        throw new Error(`subscription refused: ${JSON.stringify(created.body)}`);
      }
      expect(typeof created.body.secret === 'string', 'the signing secret is shown once');
      return { id: created.body.id };
    },
  );

  const courier = await step(
    'courier signs in, reads settings, goes online at the pickup',
    async () => {
      const auth = await signInCourier(phone, seed.courier);
      const settings = (await phone.send('GET', '/fleet/courier/me/settings', auth)).body;
      await phone.send('PUT', '/fleet/courier/me/shift', auth, { state: 'online' });
      await phone.send('POST', '/tracking/courier/pings', auth, {
        pings: [{ ...data.pickup.point, accuracyM: 8, recordedAt: new Date().toISOString() }],
      });
      return { auth, settings };
    },
  );

  await step('marketplace asks for a quote', async () => {
    const answer = await marketplace.send('POST', '/delivery/quotes', merchantAuth, {
      pickup: { postcode: data.pickup.postcode, point: data.pickup.point },
      dropoff: { postcode: data.dropoffs[0].postcode, point: data.dropoffs[0].point },
      parcel: { weightGrams: 3000, volumeLitres: 12, temperature: 'chilled' },
      mode: 'on_demand',
    });
    return { ms: Math.round(answer.ms), quote: answer.body };
  });

  const booked = await step('marketplace books a chilled delivery', async () => {
    const answer = await marketplace.send('POST', '/delivery/deliveries', merchantAuth, {
      externalReference: `pilot-e2e-${market}-${Date.now()}`,
      pickup: data.pickup,
      dropoff: data.dropoffs[0],
      parcel: { weightGrams: 3000, volumeLitres: 12, temperature: 'chilled' },
      mode: 'on_demand',
    });
    expect(answer.body.status !== undefined, 'the booking answers its status');
    return {
      id: answer.body.id,
      status: answer.body.status,
      quote: answer.body.quote,
      ms: Math.round(answer.ms),
      at: performance.now(),
    };
  });

  const offer = await step('dispatch offers the delivery to the courier', async () => {
    const found = await waitFor(
      'an offer',
      async () => {
        const current = await phone.send(
          'GET',
          '/dispatch/courier/offers/current',
          courier.auth,
          undefined,
          {
            accept: [200, 204, 404],
          },
        );
        return current.body?.offer ?? undefined;
      },
      { timeoutMs: 45_000, everyMs: 500 },
    );
    expect(
      found.deliveryId === undefined || found.deliveryId === booked.id,
      'the offer is for the booking',
    );
    return { offer: found, bookingToOfferMs: Math.round(performance.now() - booked.at) };
  });

  await step('courier accepts the offer', async () => {
    const accepted = await phone.send(
      'POST',
      `/dispatch/courier/offers/${offer.offer.id}/accept`,
      courier.auth,
      {},
    );
    expect(accepted.body.deliveryId === booked.id, 'the accepted offer is the booking');
    await waitFor('the job on the courier route', async () => {
      const job = await phone.send(
        'GET',
        `/delivery/courier/deliveries/${booked.id}`,
        courier.auth,
        undefined,
        {
          accept: [200, 404],
        },
      );
      return job.status === 200 ? job.body : undefined;
    });
  });

  const token = await step('recipient gets a tracking link (SMS in production)', async () => {
    const issued = await waitFor(
      'a tracking link',
      async () => {
        try {
          return await operator.trackingToken(market, booked.id);
        } catch {
          return undefined;
        }
      },
      { timeoutMs: 20_000, everyMs: 500 },
    );
    const view = await recipient.send('GET', `/tracking/links/${issued}`);
    const text = JSON.stringify(view.body);
    for (const secret of [
      data.dropoffs[0].contactPhone,
      data.dropoffs[0].contactName,
      seed.courier.email,
    ]) {
      expect(!text.includes(secret), 'the tracking view shows no contact details');
    }
    const unknown = await recipient.send(
      'GET',
      `/tracking/links/${'A'.repeat(43)}`,
      {},
      undefined,
      {
        accept: [404, 410, 400],
      },
    );
    return { token: issued, view: view.body, unknownStatus: unknown.status };
  });

  const reading = await step('courier arrives and picks up with a cold-chain reading', async () => {
    const max = courier.settings.coldChain?.chilled?.maxCelsius;
    expect(typeof max === 'number', 'the Market has a chilled limit');
    const events = `/delivery/courier/deliveries/${booked.id}/events`;
    await phone.send('POST', events, courier.auth, { type: 'arrived_at_pickup' });
    const picked = await phone.send('POST', events, courier.auth, {
      type: 'picked_up',
      temperatureCelsius: max - 1,
    });
    // The Market's ping interval and speed checks would refuse a jump to the drop-off seconds
    // later, so the run sends no second position (the load script covers pings).
    await phone.send('POST', events, courier.auth, { type: 'arrived_at_dropoff' });
    return { celsius: max - 1, status: picked.body.status };
  });

  await step('recipient sees the parcel on its way', async () => {
    const view = await waitFor(
      'the tracking phase to move on',
      async () => {
        const answer = await recipient.send('GET', `/tracking/links/${token.token}`);
        return answer.body.phase !== token.view.phase ? answer.body : undefined;
      },
      { timeoutMs: 15_000 },
    );
    return { view };
  });

  await step('a wrong PIN is refused, the right PIN delivers', async () => {
    const events = `/delivery/courier/deliveries/${booked.id}/events`;
    const pin = await operator.pin(market, booked.id);
    const wrong = String((Number(pin[0]) + 1) % 10) + pin.slice(1);
    const refused = await phone.send(
      'POST',
      events,
      courier.auth,
      {
        type: 'delivered',
        proof: { kind: 'pin', pin: wrong },
        temperatureCelsius: reading.celsius,
      },
      { accept: [400, 409, 422] },
    );
    const delivered = await phone.send('POST', events, courier.auth, {
      type: 'delivered',
      proof: { kind: 'pin', pin },
      temperatureCelsius: reading.celsius,
    });
    expect(delivered.body.status === 'DELIVERED', 'the job is delivered');
    return { wrongPin: { status: refused.status, code: refused.body?.code } };
  });

  await step('merchant reads the delivered booking and its events', async () => {
    const view = await marketplace.send('GET', `/delivery/deliveries/${booked.id}`, merchantAuth);
    expect(view.body.status === 'DELIVERED', `the merchant sees ${view.body.status}`);
    return { status: view.body.status, keys: Object.keys(view.body) };
  });

  await step('the worker queued signed webhook calls for the merchant', async () => {
    const { Client } = requireApi('pg');
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const calls = await waitFor('webhook calls', async () => {
        const result = await db.query(
          'SELECT event_type, status, attempts, last_error_code FROM notifications.webhook_calls WHERE market_id = $1 AND subscription_id = $2 ORDER BY created_at',
          [market, subscription.id],
        );
        return result.rows.length >= 3 ? result.rows : undefined;
      });
      return { calls };
    } finally {
      await db.end();
    }
  });

  await step('the tracking link ends after delivery', async () => {
    const after = await waitFor('the link to end', async () => {
      const view = await recipient.send('GET', `/tracking/links/${token.token}`, {}, undefined, {
        accept: [200, 404, 410],
      });
      return view.status !== 200 || /deliver/i.test(JSON.stringify(view.body)) ? view : undefined;
    });
    return { status: after.status, body: after.body };
  });

  await step("the courier's earning is recorded; the admin sees the balance", async () => {
    const summary = await waitFor('the earning', async () => {
      const answer = await phone.send('GET', '/payouts/courier/me/summary', courier.auth);
      return answer.body.deliveriesToday >= 1 ? answer.body : undefined;
    });
    const balance = await adminHttp.send(
      'GET',
      `/payouts/admin/couriers/${seed.courier.accountId}/balance`,
      admin,
    );
    expect(
      summary.today.currency === courier.settings.currency,
      'the earning is in the Market currency',
    );
    return { summary, balance: balance.body };
  });

  await step('courier goes offline and signs out; the token is refused', async () => {
    await waitFor('the shift to end', async () => {
      try {
        await phone.send('PUT', '/fleet/courier/me/shift', courier.auth, { state: 'offline' });
        return true;
      } catch (error) {
        if (error instanceof DriveRequestError && error.code === 'fleet.shift.active-delivery')
          return undefined;
        throw error;
      }
    });
    await phone.send('POST', '/identity/courier/sign-out', courier.auth, {});
    const after = await phone.send('GET', '/fleet/courier/me', courier.auth, undefined, {
      accept: [401],
    });
    return { afterSignOut: after.status };
  });
} catch {
  failed = true;
} finally {
  await operator.close().catch(() => undefined);
  await pause(200);
  await stack.stop();
}

const report = { market, at: new Date().toISOString(), ok: !failed, steps };
writeFileSync(path.join(outDir, `report-${market}.json`), `${JSON.stringify(report, null, 2)}\n`, {
  mode: 0o600,
});
process.stdout.write(
  `${failed ? 'FAILED' : 'passed'}: ${steps.filter((s) => s.ok).length}/${steps.length} steps; report in .dev/e2e/report-${market}.json\n`,
);
process.exit(failed ? 1 : 0);
