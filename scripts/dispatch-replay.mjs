// `pnpm dispatch:replay --market AU|ZZ [--day file.json] [--couriers 25] [--orders 150]
//  [--sellers 12] [--hours 4] [--radius-km 8] [--seed 1] [--centre lat,lng]`
//
// Replay simulator (handoff 82): runs one day of orders and couriers through four dispatch
// strategies with the Market's settings (config/markets/<CODE>.json, or the test fixture for ZZ)
// and prints, for each, pickup wait, delivery time, stacked and soon-free counts and empty
// kilometres. Use it before turning batch matching, stacking or soon-free couriers from shadow to
// on. Local only, never in Actions (zero-cost CI).
//
// `--day` reads a recorded day: `{ "couriers": [{ "id", "at": { "lat", "lng" } }], "orders":
// [{ "id", "atMs", "pickup": { "lat", "lng" }, "dropoff": { ... }, "onDemand" }] }`. Without it a
// day is generated around `--centre`, by default the middle of the OSRM operating region
// (deploy/scripts/osrm-region.env). Travel is the planner's straight-line estimate.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : args[index + 1];
};
const number = (name, fallback) => {
  const value = Number(flag(name, String(fallback)));
  if (!Number.isFinite(value) || value < 0) {
    process.stderr.write(`--${name} must be a number\n`);
    process.exit(1);
  }
  return value;
};

const market = flag('market');
if (market === undefined || !/^[A-Z]{2}$/.test(market)) {
  process.stderr.write('usage: dispatch-replay --market <id> [--day file.json] [options]\n');
  process.exit(1);
}
const configFile = [
  path.join(ROOT, 'config/markets', `${market}.json`),
  path.join(ROOT, 'test/fixtures/markets', `${market}.json`),
].find((file) => existsSync(file));
if (configFile === undefined) {
  process.stderr.write(`no Market file for ${market}\n`);
  process.exit(1);
}
const config = JSON.parse(readFileSync(configFile, 'utf8'));
const dispatch = config.dispatch;
const smart = dispatch.smart ?? {};

// The built domain code (the same functions the dispatcher runs).
const built = path.join(ROOT, 'apps/api/dist/modules/dispatch/domain/replay.js');
if (!existsSync(built)) {
  process.stdout.write('Building the API once (pnpm --filter @mondapac-drive/api build)...\n');
  for (const pkg of ['@mondapac-drive/shared-kernel', '@mondapac-drive/api']) {
    const run = spawnSync('pnpm', ['--filter', pkg, 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (run.status !== 0) process.exit(run.status ?? 1);
  }
}
const require = createRequire(import.meta.url);
const { generateDay, replay } = require(built);

function regionCentre() {
  const env = path.join(ROOT, 'deploy/scripts/osrm-region.env');
  const line = existsSync(env)
    ? readFileSync(env, 'utf8')
        .split('\n')
        .find((l) => l.startsWith('OSRM_CLIP_BBOX='))
    : undefined;
  const box = line?.slice('OSRM_CLIP_BBOX='.length).split(',').map(Number);
  if (box?.length !== 4 || box.some((v) => !Number.isFinite(v))) return undefined;
  return { lat: (box[1] + box[3]) / 2, lng: (box[0] + box[2]) / 2 };
}

let day;
const dayFile = flag('day');
if (dayFile !== undefined) {
  day = JSON.parse(readFileSync(path.resolve(dayFile), 'utf8'));
} else {
  const centreFlag = flag('centre');
  const centre = centreFlag
    ? (([lat, lng]) => ({ lat, lng }))(centreFlag.split(',').map(Number))
    : regionCentre();
  if (centre === undefined || !Number.isFinite(centre.lat) || !Number.isFinite(centre.lng)) {
    process.stderr.write('give --centre lat,lng (no operating region box found)\n');
    process.exit(1);
  }
  day = generateDay({
    centre,
    radiusKm: number('radius-km', 8),
    couriers: number('couriers', 25),
    orders: number('orders', 150),
    sellers: number('sellers', 12),
    hours: number('hours', 4),
    startMs: Date.UTC(2026, 0, 1),
    seed: number('seed', 1),
  });
}

const planner = dispatch.planner ?? {};
const base = {
  speedKmh: planner.averageSpeedKmh ?? 28,
  roadFactor: planner.roadFactor ?? 1.3,
  serviceMinutes: planner.serviceMinutesPerStop ?? 4,
  tickSeconds: 5,
  searchRadiusMetres: dispatch.searchRadiusMetres ?? 8000,
  batch: {
    enabled: false,
    intervalSeconds: smart.batch?.intervalSeconds ?? 15,
    maxJobs: smart.batch?.maxJobs ?? 50,
  },
  soonFree: { state: 'off', withinMinutes: smart.soonFree?.withinMinutes ?? 8 },
  stacking: {
    state: 'off',
    maxOrders: smart.stacking?.maxOrders ?? 2,
    pickupRadiusMetres: smart.stacking?.pickupRadiusMetres ?? 300,
    detourMaxMinutes: smart.stacking?.detourMaxMinutes ?? 10,
    pickupExtraMinutes: smart.stacking?.pickupExtraMinutes ?? 3,
  },
  drainMinutes: 180,
};
const busy = {
  soonFree: { ...base.soonFree, state: 'on' },
  stacking: { ...base.stacking, state: 'on' },
};
const strategies = [
  ['one by one (today)', base],
  ['batch', { ...base, batch: { ...base.batch, enabled: true } }],
  ['one by one + stacking + soon free', { ...base, ...busy }],
  ['batch + stacking + soon free', { ...base, ...busy, batch: { ...base.batch, enabled: true } }],
];
const rows = strategies.map(([name, options]) => ({ strategy: name, ...replay(day, options) }));
process.stdout.write(
  `Market ${market}: ${day.couriers.length} couriers, ${day.orders.length} orders\n`,
);
console.table(
  rows.map((row) => ({
    strategy: row.strategy,
    assigned: row.assigned,
    unassigned: row.unassigned,
    'wait avg (min)': row.pickupWaitAvg,
    'wait p90 (min)': row.pickupWaitP90,
    'delivery avg (min)': row.deliveryAvg,
    stacked: row.stacked,
    'soon free': row.soonFree,
    'empty km': row.emptyKm,
  })),
);
