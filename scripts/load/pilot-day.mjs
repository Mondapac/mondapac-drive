// `pnpm load:pilot --market AU|ZZ [--couriers 200] [--minutes 3] [--bookings-per-minute 12]`:
// a Brisbane pilot day at three times its expected peak, against the built API and worker running
// as separate processes on this machine (handoff 59). Local only, never in Actions.
//
// Setup: a fresh dev seed (first admin, merchant), then `--couriers` couriers onboarded through the
// real routes, each on its own client address behind the edge header. Run: every courier is online
// and sends a position every 5 s (or the Market's minimum interval), polls its offer every 5 s,
// accepts, walks the job to delivered with a proof photo; the marketplace asks for quotes and
// books chilled and ambient deliveries at the given rate. Report: p50/p95/p99 per route, errors,
// dispatch latency (booking to offer sent, from the offer's expiry), API and worker CPU and memory.
// Written to .dev/load/report-<market>.json and printed as a table.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DriveHttp, DriveRequestError, pause } from '../../test/e2e/lib/http.mjs';
import { marketConfig, onboardCourier, startMailCatcher } from '../../test/e2e/lib/onboarding.mjs';
import { signInAdmin } from '../../test/e2e/lib/sessions.mjs';
import { prepareLocalRun, ROOT, startStack } from '../../test/e2e/lib/stack.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const market = flag('market');
if (market === undefined || !/^[A-Z]{2}$/.test(market)) {
  process.stderr.write(
    'usage: pilot-day --market <id> [--couriers n] [--minutes n] [--bookings-per-minute n]\n',
  );
  process.exit(1);
}
const COURIERS = Number(flag('couriers', '200'));
const MINUTES = Number(flag('minutes', '3'));
const BOOKINGS_PER_MINUTE = Number(flag('bookings-per-minute', '12'));
const QUOTES_PER_BOOKING = 3;
const refusal = prepareLocalRun();
if (refusal !== null) {
  process.stderr.write(`pilot-day refused: ${refusal}\n`);
  process.exit(1);
}

const settings = marketConfig(market);
const PING_MS = Math.max(5, settings.tracking.ping.minIntervalSeconds + 0.5) * 1000;
const POLL_MS = 5000;
const OFFER_TIMEOUT_MS = settings.dispatch.offerTimeoutSeconds * 1000;
const data = JSON.parse(
  readFileSync(path.join(ROOT, 'scripts/dev-seed/markets', `${market}.json`), 'utf8'),
);

// --- measurements -------------------------------------------------------------------------
const samples = new Map(); // route -> durations (ms)
const errors = new Map(); // `${route} ${status} ${code}` -> count
const dispatchLatency = []; // booking answered -> offer sent (ms)
const counters = { booked: 0, offersSeen: 0, accepted: 0, delivered: 0, lost: 0 };
const route = (method, path) =>
  `${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').split('?')[0]}`;

/** Sends, timing the request under its route; a refusal is counted and rethrown. */
async function timed(http, method, path, headers, body, options) {
  const name = route(method, path);
  const started = performance.now();
  try {
    const answer = await http.send(method, path, headers, body, options);
    if (!samples.has(name)) samples.set(name, []);
    samples.get(name).push(answer.ms);
    return answer;
  } catch (error) {
    const key =
      error instanceof DriveRequestError
        ? `${name} ${error.status} ${error.code ?? ''}`.trim()
        : `${name} ${error.cause?.code ?? error.name}`;
    errors.set(key, (errors.get(key) ?? 0) + 1);
    if (!samples.has(name)) samples.set(name, []);
    samples.get(name).push(performance.now() - started);
    throw error;
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const round = (v) => (v === null ? null : Math.round(v));
  return {
    count: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted.at(-1) ?? null),
  };
}

/** CPU seconds and resident memory of a process, from /proc (Linux); null elsewhere. */
function processStat(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
    const ticks = Number(stat[11]) + Number(stat[12]);
    const rssPages = Number(stat[21]);
    return { cpuSeconds: ticks / 100, rssMb: Math.round((rssPages * 4096) / 1048576) };
  } catch {
    return null;
  }
}

// --- setup ----------------------------------------------------------------------------------
const outDir = path.join(ROOT, '.dev/load');
mkdirSync(outDir, { recursive: true, mode: 0o700 });
const seedFile = path.join(outDir, `seed-${market}.json`);
rmSync(seedFile, { force: true });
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
    'pilot-day: the dev seed failed (exit 2 = seeded already: use a fresh database)\n',
  );
  process.exit(1);
}
const seed = JSON.parse(readFileSync(seedFile, 'utf8'));
const mail = await startMailCatcher();
const stack = await startStack({
  port: Number(flag('port', '3191')),
  env: { MAIL_CATCHER_URL: mail.url },
  logs: args.includes('--logs'),
});
const base = new DriveHttp(stack.baseUrl, market, { userAgent: 'mondapac-drive-load' });
const setupBase = new DriveHttp(stack.baseUrl, market, {
  userAgent: 'mondapac-drive-load',
  retryThrottled: true,
});
const adminHttp = setupBase.as('198.18.255.1');
const marketplace = base.as('198.18.255.2');
const merchantAuth = { authorization: `Bearer ${seed.merchant.apiKey}` };
const addressOf = (index) => `198.18.${Math.floor(index / 250)}.${(index % 250) + 1}`;

let exitCode = 0;
try {
  const admin = await signInAdmin(adminHttp, seed);
  process.stdout.write(`onboarding ${COURIERS} couriers...\n`);
  const setupStarted = performance.now();
  const couriers = [];
  const setupNotes = [];
  for (let start = 0; start < COURIERS; start += 10) {
    const batch = [];
    for (let index = start; index < Math.min(COURIERS, start + 10); index += 1) {
      batch.push(
        onboardCourier({
          admin,
          // The Market's invitation mail budget is 10 an hour per client address (finding in
          // docs/pilot/load-and-e2e.md): the setup spreads the admin over addresses.
          adminHttp: setupBase.as(`198.18.254.${Math.floor(index / 10) + 1}`),
          http: setupBase.as(addressOf(index)),
          mail,
          data,
          email: `load.${market.toLowerCase()}.${index}@${data.emailDomain}`,
          password: seed.courier.password,
          plate: `LD${String(index).padStart(4, '0')}`,
          onRetry: (note) => setupNotes.push(note),
        }).then((courier) => ({ ...courier, index, http: base.as(addressOf(index)) })),
      );
    }
    couriers.push(...(await Promise.all(batch)));
  }
  const setupSeconds = Math.round((performance.now() - setupStarted) / 1000);
  process.stdout.write(`onboarded in ${setupSeconds} s; running ${MINUTES} min of load...\n`);

  // --- run ------------------------------------------------------------------------------------
  const endAt = performance.now() + MINUTES * 60_000;
  const bookedAt = new Map(); // deliveryId -> epoch ms when the booking answered
  const startStats = {
    api: processStat(stack.api.proc.pid),
    worker: processStat(stack.workers[0].proc.pid),
  };
  const peaks = { apiRssMb: 0, workerRssMb: 0 };
  const photo = new Uint8Array(
    Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)]),
  );

  async function courierLoop(courier) {
    const { http, auth } = courier;
    // Spread over 4 km around the pickup; each moves about 10 m between pings.
    let lat = data.pickup.point.lat + (Math.random() - 0.5) * 0.06;
    let lng = data.pickup.point.lng + (Math.random() - 0.5) * 0.06;
    await timed(http, 'PUT', '/fleet/courier/me/shift', auth, { state: 'online' });
    let nextPing = performance.now() + Math.random() * PING_MS;
    let nextPoll = performance.now() + Math.random() * POLL_MS;
    let busy = false;
    while (performance.now() < endAt) {
      const now = performance.now();
      if (now >= nextPing) {
        nextPing = now + PING_MS;
        lat += (Math.random() - 0.5) * 0.0002;
        lng += (Math.random() - 0.5) * 0.0002;
        timed(http, 'POST', '/tracking/courier/pings', auth, {
          pings: [{ lat, lng, accuracyM: 10, recordedAt: new Date().toISOString() }],
        }).catch(() => undefined);
      }
      if (!busy && now >= nextPoll) {
        nextPoll = now + POLL_MS;
        try {
          const current = await timed(http, 'GET', '/dispatch/courier/offers/current', auth);
          const offer = current.body.offer;
          if (offer) {
            counters.offersSeen += 1;
            const booked = bookedAt.get(offer.deliveryId);
            if (booked !== undefined) {
              dispatchLatency.push(Date.parse(offer.expiresAt) - OFFER_TIMEOUT_MS - booked);
              bookedAt.delete(offer.deliveryId);
            }
            busy = true;
            runJob(courier, offer).finally(() => {
              busy = false;
            });
          }
        } catch {
          // counted
        }
      }
      await pause(200);
    }
  }

  async function runJob(courier, offer) {
    const { http, auth } = courier;
    try {
      await pause(1000 + Math.random() * 2000);
      const accepted = await timed(
        http,
        'POST',
        `/dispatch/courier/offers/${offer.id}/accept`,
        auth,
        {},
      );
      counters.accepted += 1;
      const id = accepted.body.deliveryId;
      const events = `/delivery/courier/deliveries/${id}/events`;
      const temperatureCelsius =
        offer.temperature === 'chilled'
          ? settings.delivery.coldChain.chilled.maxCelsius - 1
          : undefined;
      for (const type of ['arrived_at_pickup', 'picked_up', 'arrived_at_dropoff']) {
        await pause(2000);
        await timed(http, 'POST', events, auth, {
          type,
          ...(type === 'picked_up' && temperatureCelsius !== undefined
            ? { temperatureCelsius }
            : {}),
        });
      }
      const form = new FormData();
      form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'proof.jpg');
      const uploaded = await timed(
        http,
        'POST',
        `/delivery/courier/deliveries/${id}/proof-photos`,
        auth,
        form,
      );
      await timed(http, 'POST', events, auth, {
        type: 'delivered',
        proof: { kind: 'photo', photoRef: uploaded.body.photoRef },
        ...(temperatureCelsius === undefined ? {} : { temperatureCelsius }),
      });
      counters.delivered += 1;
    } catch {
      counters.lost += 1;
    }
  }

  async function marketplaceLoop() {
    const every = 60_000 / BOOKINGS_PER_MINUTE;
    let n = 0;
    while (performance.now() < endAt - 30_000) {
      const dropoff = data.dropoffs[n % data.dropoffs.length];
      const parcel = {
        weightGrams: 2000 + (n % 5) * 500,
        volumeLitres: 10,
        temperature: n % 2 === 0 ? 'chilled' : 'ambient',
      };
      for (let q = 0; q < QUOTES_PER_BOOKING; q += 1) {
        timed(marketplace, 'POST', '/delivery/quotes', merchantAuth, {
          pickup: { postcode: data.pickup.postcode, point: data.pickup.point },
          dropoff: { postcode: dropoff.postcode, point: dropoff.point },
          parcel,
          mode: 'on_demand',
        }).catch(() => undefined);
      }
      try {
        const booked = await timed(marketplace, 'POST', '/delivery/deliveries', merchantAuth, {
          externalReference: `load-${market}-${Date.now()}-${n}`,
          pickup: data.pickup,
          dropoff,
          parcel,
          mode: 'on_demand',
        });
        bookedAt.set(booked.body.id, Date.now());
        counters.booked += 1;
      } catch {
        // counted
      }
      n += 1;
      await pause(every);
    }
  }

  const sampler = setInterval(() => {
    const api = processStat(stack.api.proc.pid);
    const worker = processStat(stack.workers[0].proc.pid);
    if (api) peaks.apiRssMb = Math.max(peaks.apiRssMb, api.rssMb);
    if (worker) peaks.workerRssMb = Math.max(peaks.workerRssMb, worker.rssMb);
  }, 2000);
  const runStarted = performance.now();
  await Promise.all([...couriers.map((courier) => courierLoop(courier)), marketplaceLoop()]);
  await pause(15_000); // let running jobs finish
  clearInterval(sampler);
  const runSeconds = (performance.now() - runStarted) / 1000;
  const endStats = {
    api: processStat(stack.api.proc.pid),
    worker: processStat(stack.workers[0].proc.pid),
  };
  const cpu = (role) =>
    startStats[role] && endStats[role]
      ? Math.round(((endStats[role].cpuSeconds - startStats[role].cpuSeconds) / runSeconds) * 100)
      : null;

  const routes = Object.fromEntries(
    [...samples.entries()].sort().map(([name, values]) => [name, summary(values)]),
  );
  const totalRequests = [...samples.values()].reduce((sum, values) => sum + values.length, 0);
  const report = {
    market,
    at: new Date().toISOString(),
    shape: {
      couriers: COURIERS,
      minutes: MINUTES,
      bookingsPerMinute: BOOKINGS_PER_MINUTE,
      quotesPerBooking: QUOTES_PER_BOOKING,
      pingSeconds: PING_MS / 1000,
      pollSeconds: POLL_MS / 1000,
    },
    setupSeconds,
    setupNotes,
    requestsPerSecond: Math.round(totalRequests / runSeconds),
    counters,
    unansweredBookings: bookedAt.size,
    dispatchLatencyMs: summary(dispatchLatency),
    process: {
      apiCpuPercent: cpu('api'),
      workerCpuPercent: cpu('worker'),
      apiPeakRssMb: peaks.apiRssMb,
      workerPeakRssMb: peaks.workerRssMb,
    },
    routes,
    errors: Object.fromEntries([...errors.entries()].sort((a, b) => b[1] - a[1])),
  };
  writeFileSync(
    path.join(outDir, `report-${market}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
    {
      mode: 0o600,
    },
  );
  process.stdout.write(
    `\n${JSON.stringify({ ...report, routes: undefined }, null, 2)}\n\nroute p50/p95/p99/max ms (count)\n`,
  );
  for (const [name, s] of Object.entries(routes)) {
    process.stdout.write(`  ${name.padEnd(58)} ${s.p50}/${s.p95}/${s.p99}/${s.max} (${s.count})\n`);
  }
} catch (error) {
  process.stderr.write(`pilot-day failed: ${error}\n`);
  exitCode = 1;
} finally {
  await stack.stop();
  await mail.close();
}
process.exit(exitCode);
