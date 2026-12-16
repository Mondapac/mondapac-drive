import {
  geoPoint,
  Temporal,
  type GeoPoint,
  type Id,
  type MarketId,
} from '@mondapac-drive/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac-drive/shared-kernel/testing';
import {
  FakeCourierAccounts,
  FakeUnitOfWork,
  InMemoryDispatchJobs,
  InMemoryRoutes,
  RecordingAudit,
  RecordingOutbox,
} from '../../../../../test/support/dispatch-fakes';
import {
  AU,
  plannerSettings,
  requirements,
  stops,
  ZZ,
} from '../../../../../test/support/dispatch-markets';
import { openGate } from '../../../../../test/support/system-only-denial';
import { VEHICLE_TYPES } from '../../domain/courier';
import { openDispatchJob } from '../../domain/dispatch-job';
import { windowsOn, type PlannerSettings } from '../../domain/route-planning';
import type {
  PlannerMatrices,
  PlannerMatrixAnswer,
  PlannerMetrics,
  PlannerSettingsProvider,
} from '../planner-ports';
import { roadTables, type PlannerDependencies } from '../route-planning';
import { AutoPlanWindow, CreateRoute, MoveStop, ViewPlannerDay } from './planner.use-case';

// Handoff 83: the planner orders and times routes on a road matrix (self-hosted OSRM) when the
// Market turns it on, shows the road estimate beside the straight one in shadow, and keeps the
// straight line whenever the matrix is off or unavailable.

const deliveryId = (n: number): Id<'Delivery'> =>
  `0190a000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Delivery'>;

/**
 * Road ranks of the test's places: the shared pickup, then the drop-offs 3, 1, 2 (each n hundred
 * metres east). On roads drop-off 3 is next to the pickup, though it is the farthest in a line.
 */
const RANK: Readonly<Record<string, number>> = {
  '153.020': 0,
  '153.023': 1,
  '153.021': 2,
  '153.022': 3,
};
const rankOf = (point: GeoPoint): number => {
  const rank = RANK[point.lng.toFixed(3)];
  if (rank === undefined) throw new Error(`unexpected point ${point.lng}`);
  return rank;
};

/** A road matrix where one rank apart is one minute and 500 metres. */
class FakeMatrices implements PlannerMatrices {
  readonly calls: { points: readonly GeoPoint[]; vehicle: string }[] = [];
  answer: 'road' | 'failed' = 'road';

  matrixOf(
    _market: unknown,
    points: readonly GeoPoint[],
    vehicle: string,
  ): Promise<PlannerMatrixAnswer> {
    this.calls.push({ points, vehicle });
    if (this.answer === 'failed') return Promise.resolve({ kind: 'fallback', reason: 'failed' });
    const apart = (a: GeoPoint, b: GeoPoint) => Math.abs(rankOf(a) - rankOf(b));
    return Promise.resolve({
      kind: 'road',
      cached: false,
      matrix: {
        seconds: points.map((a) => points.map((b) => apart(a, b) * 60)),
        metres: points.map((a) => points.map((b) => apart(a, b) * 500)),
      },
    });
  }
}

class RecordingMetrics implements PlannerMetrics {
  readonly outcomes: string[] = [];
  readonly saved: number[] = [];
  matrix(_marketId: MarketId, outcome: string): void {
    this.outcomes.push(outcome);
  }
  shadowSaved(_marketId: MarketId, minutes: number): void {
    this.saved.push(minutes);
  }
}

/** The test settings with the road matrix in `state`. */
function settingsIn(state: 'off' | 'shadow' | 'on'): PlannerSettingsProvider {
  return {
    get: (marketId) => {
      const base: PlannerSettings = plannerSettings.get(marketId);
      return { ...base, roadMatrix: { ...base.roadMatrix, state } };
    },
    serviceAreas: (marketId) => plannerSettings.serviceAreas(marketId),
  };
}

describe.each([
  ['AU', AU],
  ['ZZ', ZZ],
])('planner on a road matrix in %s (handoff 83)', (_code, marketId: MarketId) => {
  const base = plannerSettings.get(marketId);
  const vehicle = VEHICLE_TYPES.find((type) => type !== 'bicycle' && base.vehicles[type])!;
  const market = testMarketContext(marketId, 'mondapac');
  const dispatcher = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '0190c000-0000-7000-8000-0000000000ad' as never,
      sessionId: '0190c000-0000-7000-8000-000000000001' as never,
      merchantId: null,
    }),
    'planner-road-0001',
  );
  const date = Temporal.PlainDate.from('2026-12-15');
  const day = date.toString();
  const first = windowsOn(date, base)[0]!;

  async function setUp(state: 'off' | 'shadow' | 'on') {
    const clock = new FixedClock(first.start.subtract({ hours: 20 }));
    const jobs = new InMemoryDispatchJobs();
    const routes = new InMemoryRoutes(jobs);
    const outbox = new RecordingOutbox();
    const audit = new RecordingAudit();
    const matrices = new FakeMatrices();
    const metrics = new RecordingMetrics();
    const deps: PlannerDependencies = {
      routes,
      jobs,
      reads: routes,
      settings: settingsIn(state),
      couriers: new FakeCourierAccounts(),
      outbox,
      audit,
      unitOfWork: new FakeUnitOfWork(outbox, audit),
      ids: new SequenceIdGenerator(clock),
      clock,
      matrices,
      metrics,
    };
    for (const n of [1, 2, 3]) {
      const job = openDispatchJob(
        {
          id: `0190d000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'DispatchJob'>,
          marketId,
          deliveryId: deliveryId(n),
          requirements: requirements({
            serviceAreaCode: 'area-1',
            minimumVehicle: vehicle,
            temperature: 'ambient',
            weightGrams: 1000,
            volumeLitres: 5,
          }),
          stops: stops({ dropoff: geoPoint(-27.47, 153.02 + n * 0.001) }),
          windowStart: first.start,
          windowEnd: first.end,
          deliveryVersion: 1,
        },
        clock.now(),
        { scheduledLeadMinutes: 45 },
      );
      await jobs.insert(market, job);
    }
    const gate = openGate();
    return {
      matrices,
      metrics,
      routes,
      view: new ViewPlannerDay(gate, deps),
      autoPlan: new AutoPlanWindow(gate, deps),
      create: new CreateRoute(gate, deps),
      move: new MoveStop(gate, deps),
    };
  }

  const value = <T>(result: { ok: true; value: T } | { ok: false; error: { code: string } }): T => {
    if (!result.ok) throw new Error(`refused: ${result.error.code}`);
    return result.value;
  };
  const dropOrder = (visits: readonly { deliveryId: string; kind: string }[]) =>
    visits.filter((v) => v.kind === 'dropoff').map((v) => v.deliveryId);
  const plan = (t: Awaited<ReturnType<typeof setUp>>) =>
    t.autoPlan.execute(dispatcher, { date: day, windowIndex: 0, serviceArea: 'area-1' });

  it('off: never asks for a matrix and keeps the straight-line order', async () => {
    const t = await setUp('off');
    const made = value(await plan(t));
    expect(t.matrices.calls).toEqual([]);
    expect(made.routes).toHaveLength(1);
    expect(dropOrder(made.routes[0]!.route.visits)).toEqual([1, 2, 3].map(deliveryId));
    expect(made.routes[0]!.estimate.source).toBe('straight');
    expect(made.routes[0]!.shadow).toBeNull();
    const shown = value(await t.view.execute(dispatcher, { date: day }));
    expect(shown.rules.roadMatrix).toBe('off');
    expect(shown.windows[0]!.routes[0]!.estimate.source).toBe('straight');
  });

  it('on: orders the stops and times them on road seconds', async () => {
    const t = await setUp('on');
    const made = value(await plan(t));
    // One matrix for the whole window (it fits maxPoints), asked for the car profile.
    expect(t.matrices.calls).toHaveLength(1);
    expect(t.matrices.calls[0]!.vehicle).toBe('car');
    const route = made.routes[0]!;
    expect(dropOrder(route.route.visits)).toEqual([3, 1, 2].map(deliveryId));
    expect(route.estimate.source).toBe('road');
    // Three one-minute legs from the pickup, plus the Market's minutes at each of six visits.
    expect(route.estimate.minutes).toBe(3 + 6 * base.serviceMinutesPerStop);
    expect(route.estimate.distanceMetres).toBe(1500);
    // Stored in road order, and the day shows the road estimate.
    const stored = (await t.routes.findById(market, route.route.id))!;
    expect(dropOrder(stored.visits)).toEqual([3, 1, 2].map(deliveryId));
    const shown = value(await t.view.execute(dispatcher, { date: day }));
    expect(shown.rules.roadMatrix).toBe('on');
    expect(shown.windows[0]!.routes[0]!.estimate.source).toBe('road');
    expect(t.metrics.outcomes.every((o) => o === 'road')).toBe(true);
  });

  it('shadow: keeps the straight-line order, shows the road estimate and counts the saving', async () => {
    const t = await setUp('shadow');
    const made = value(await plan(t));
    const route = made.routes[0]!;
    expect(dropOrder(route.route.visits)).toEqual([1, 2, 3].map(deliveryId));
    expect(route.estimate.source).toBe('straight');
    // Straight order on roads: 2 + 1 + 2 minutes; road order: 1 + 1 + 1.
    expect(t.metrics.saved).toEqual([2]);
    expect(route.shadow).toEqual({
      minutes: 3 + 6 * base.serviceMinutesPerStop,
      distanceMetres: 1500,
      lateDeliveryIds: [],
      savedMinutes: 2,
    });
    const shown = value(await t.view.execute(dispatcher, { date: day }));
    expect(shown.windows[0]!.routes[0]!.shadow?.savedMinutes).toBe(2);
  });

  it('falls back to the straight line per route when OSRM fails', async () => {
    const t = await setUp('on');
    t.matrices.answer = 'failed';
    const made = value(await plan(t));
    expect(dropOrder(made.routes[0]!.route.visits)).toEqual([1, 2, 3].map(deliveryId));
    expect(made.routes[0]!.estimate.source).toBe('straight');
    expect(t.metrics.outcomes).toContain('failed');
  });

  it('on: a delivery moved by hand is placed by road order', async () => {
    const t = await setUp('on');
    const route = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle,
      }),
    );
    for (const n of [1, 2, 3]) {
      value(
        await t.move.execute(dispatcher, { deliveryId: deliveryId(n), routeId: route.route.id }),
      );
    }
    const stored = (await t.routes.findById(market, route.route.id))!;
    expect(dropOrder(stored.visits)).toEqual([3, 1, 2].map(deliveryId));
  });

  it('never re-orders a locked route: auto-plan leaves it as it is', async () => {
    const t = await setUp('on');
    const route = value(
      await t.create.execute(dispatcher, {
        date: day,
        windowIndex: 0,
        serviceArea: 'area-1',
        vehicle,
      }),
    );
    value(await t.move.execute(dispatcher, { deliveryId: deliveryId(1), routeId: route.route.id }));
    const before = (await t.routes.findById(market, route.route.id))!;
    expect(before.locked).toBe(true);
    const made = value(await plan(t));
    const after = (await t.routes.findById(market, route.route.id))!;
    expect(made.kept).toBe(1);
    expect(after.visits).toEqual(before.visits);
    expect(after.version).toBe(before.version);
  });
});

describe('road tables per request (Hassan M1)', () => {
  it('asks at most maxCallsPerRequest matrices; the rest stay straight', async () => {
    const settings = plannerSettings.get(AU);
    const asked: number[] = [];
    const metrics = new RecordingMetrics();
    const groups = Array.from({ length: 5 }, (_, i) => ({
      parcels: [{ pickup: geoPoint(-27.47, 153.02), dropoff: geoPoint(-27.47, 153.02 + i / 100) }],
      vehicle: 'car' as const,
    }));
    groups.shift();
    const tables = await roadTables(
      testCallContext(testMarketContext(AU, 'mondapac'), 'system'),
      groups,
      { roadMatrix: { ...settings.roadMatrix, state: 'on', maxCallsPerRequest: 2 } },
      {
        matrices: {
          matrixOf: (_market: unknown, points: readonly unknown[]) => {
            asked.push(points.length);
            return Promise.resolve({
              kind: 'road',
              cached: false,
              matrix: {
                seconds: [
                  [0, 1],
                  [1, 0],
                ],
                metres: [
                  [0, 1],
                  [1, 0],
                ],
              },
            });
          },
        },
        metrics,
      },
    );
    expect(asked).toHaveLength(2);
    expect(tables).toHaveLength(2);
    expect(metrics.outcomes.filter((o) => o === 'too-many-points')).toHaveLength(2);
  });
});
