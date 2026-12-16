import type { GeoPoint } from '@mondapac-drive/shared-kernel';
import { assignMinCost } from './batch-matching';
import {
  busyCandidate,
  type CarriedJob,
  type SoonFreeSettings,
  type StackingSettings,
} from './busy-couriers';
import { straightLineMetres } from './route-planning';

// Replay simulator (handoff 82): runs a recorded (or generated) day of orders and couriers
// through the dispatch strategies with the same settings, so ops can compare them before turning
// a feature from shadow to on. Pure and deterministic: the same day and options give the same
// report. Travel is the straight line times a road factor at an average speed (the planner's
// estimate); the real dispatcher uses road ETAs, so compare strategies with each other, not with
// the clock on the wall.

export interface ReplayCourier {
  readonly id: string;
  readonly at: GeoPoint;
}

export interface ReplayOrder {
  readonly id: string;
  /** When the order was booked (epoch ms). */
  readonly atMs: number;
  readonly pickup: GeoPoint;
  readonly dropoff: GeoPoint;
  /** On-demand; a scheduled order never stacks. */
  readonly onDemand: boolean;
}

export interface ReplayDay {
  readonly couriers: readonly ReplayCourier[];
  readonly orders: readonly ReplayOrder[];
}

export interface ReplayOptions {
  readonly speedKmh: number;
  readonly roadFactor: number;
  readonly serviceMinutes: number;
  /** How often the dispatcher looks at waiting orders. */
  readonly tickSeconds: number;
  /** Couriers farther than this from the pickup are not asked. */
  readonly searchRadiusMetres: number;
  readonly batch: {
    readonly enabled: boolean;
    readonly intervalSeconds: number;
    readonly maxJobs: number;
  };
  readonly soonFree: SoonFreeSettings;
  readonly stacking: StackingSettings;
  /** The simulation stops this long after the last order; what is left counts as unassigned. */
  readonly drainMinutes: number;
}

export interface ReplayReport {
  readonly orders: number;
  readonly assigned: number;
  readonly unassigned: number;
  /** Average and 90th percentile minutes from booking to pickup. */
  readonly pickupWaitAvg: number;
  readonly pickupWaitP90: number;
  /** Average minutes from booking to drop-off. */
  readonly deliveryAvg: number;
  readonly stacked: number;
  readonly soonFree: number;
  /** Kilometres couriers drove to pickups (empty running). */
  readonly emptyKm: number;
}

interface Leg {
  readonly order: ReplayOrder;
  pickupAtMs: number;
  dropAtMs: number;
}

interface CourierState {
  readonly id: string;
  /** Where the courier was when their current plan started. */
  from: GeoPoint;
  fromMs: number;
  legs: Leg[];
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/** Runs one day with one set of options. */
export function replay(day: ReplayDay, options: ReplayOptions): ReplayReport {
  const metresPerSecond = (options.speedKmh * 1000) / 3600;
  const seconds = (from: GeoPoint, to: GeoPoint) =>
    (straightLineMetres(from, to) * options.roadFactor) / metresPerSecond;
  const service = options.serviceMinutes * 60;
  const orders = [...day.orders].sort((a, b) => a.atMs - b.atMs || (a.id < b.id ? -1 : 1));
  if (orders.length === 0) {
    return {
      orders: 0,
      assigned: 0,
      unassigned: 0,
      pickupWaitAvg: 0,
      pickupWaitP90: 0,
      deliveryAvg: 0,
      stacked: 0,
      soonFree: 0,
      emptyKm: 0,
    };
  }
  const firstMs = orders[0]!.atMs;
  const endMs = orders[orders.length - 1]!.atMs + options.drainMinutes * 60_000;
  const couriers: CourierState[] = day.couriers.map((c) => ({
    id: c.id,
    from: c.at,
    fromMs: firstMs,
    legs: [],
  }));
  const done: Leg[] = [];
  let stacked = 0;
  let soonFree = 0;
  let emptyMetres = 0;
  let next = 0;
  const waiting: ReplayOrder[] = [];
  let lastBatchMs = Number.NEGATIVE_INFINITY;

  /** Where a courier is at `now`, along their current leg. */
  const positionOf = (courier: CourierState, now: number): GeoPoint => {
    const leg = courier.legs[0];
    if (leg === undefined) return courier.from;
    const toPickup = now < leg.pickupAtMs;
    const [a, b, start, end] = toPickup
      ? [courier.from, leg.order.pickup, courier.fromMs, leg.pickupAtMs]
      : [leg.order.pickup, leg.order.dropoff, leg.pickupAtMs, leg.dropAtMs];
    const share = end <= start ? 1 : Math.min(1, Math.max(0, (now - start) / (end - start)));
    return {
      lat: a.lat + (b.lat - a.lat) * share,
      lng: a.lng + (b.lng - a.lng) * share,
    };
  };

  /** A courier's ETA to the order's pickup and how they would take it; undefined: not a candidate. */
  const option = (courier: CourierState, order: ReplayOrder, now: number) => {
    const position = positionOf(courier, now);
    if (courier.legs.length === 0) {
      if (straightLineMetres(position, order.pickup) > options.searchRadiusMetres) return undefined;
      return { kind: 'free' as const, eta: seconds(position, order.pickup) };
    }
    const jobs: CarriedJob[] = courier.legs.map((leg) => ({
      deliveryId: leg.order.id as never,
      pickedUp: now >= leg.pickupAtMs,
      onDemand: leg.order.onDemand,
      pickup: leg.order.pickup,
      dropoff: leg.order.dropoff,
      temperature: 'ambient',
    }));
    const why = busyCandidate({
      position,
      jobs,
      pickup: order.pickup,
      newOnDemand: order.onDemand,
      soonFree: options.soonFree,
      stacking: options.stacking,
      serviceSeconds: service,
      seconds,
      metres: straightLineMetres,
    });
    if (why === undefined) return undefined;
    return { kind: why.kind, eta: why.etaSeconds };
  };

  const give = (courier: CourierState, order: ReplayOrder, now: number) => {
    const position = positionOf(courier, now);
    const last = courier.legs[courier.legs.length - 1];
    const first = courier.legs[0];
    if (first !== undefined && now < first.pickupAtMs && order.onDemand && first.order.onDemand) {
      // Stacked: both picked up at the first pickup's time (plus the hop and the extra minutes),
      // then the first drop-off, then the second.
      stacked += 1;
      const hop = seconds(first.order.pickup, order.pickup);
      const pickupAt = first.pickupAtMs + (hop + options.stacking.pickupExtraMinutes * 60) * 1000;
      emptyMetres += straightLineMetres(first.order.pickup, order.pickup) * options.roadFactor;
      const firstDrop = pickupAt + (service + seconds(order.pickup, first.order.dropoff)) * 1000;
      first.dropAtMs = Math.max(first.dropAtMs, firstDrop);
      const secondDrop =
        first.dropAtMs + (service + seconds(first.order.dropoff, order.dropoff)) * 1000;
      courier.legs.push({ order, pickupAtMs: pickupAt, dropAtMs: secondDrop });
      return;
    }
    // Free, or after the current drop-off (soon free).
    if (last !== undefined) soonFree += 1;
    const startPoint = last === undefined ? position : last.order.dropoff;
    const startMs = last === undefined ? now : last.dropAtMs + service * 1000;
    if (last === undefined) {
      courier.from = startPoint;
      courier.fromMs = startMs;
    }
    emptyMetres += straightLineMetres(startPoint, order.pickup) * options.roadFactor;
    const pickupAt = startMs + seconds(startPoint, order.pickup) * 1000;
    const dropAt = pickupAt + (service + seconds(order.pickup, order.dropoff)) * 1000;
    courier.legs.push({ order, pickupAtMs: pickupAt, dropAtMs: dropAt });
  };

  for (let now = firstMs; now <= endMs; now += options.tickSeconds * 1000) {
    while (next < orders.length && orders[next]!.atMs <= now) waiting.push(orders[next++]!);
    // Finished legs free the courier; the next leg starts from the drop-off.
    for (const courier of couriers) {
      while (courier.legs.length > 0 && courier.legs[0]!.dropAtMs <= now) {
        const leg = courier.legs.shift()!;
        done.push(leg);
        if (courier.legs.length === 0) {
          courier.from = leg.order.dropoff;
          courier.fromMs = leg.dropAtMs;
        } else {
          courier.from = leg.order.dropoff;
          courier.fromMs = leg.dropAtMs;
        }
      }
    }
    if (waiting.length === 0) continue;
    if (options.batch.enabled) {
      if (now - lastBatchMs < options.batch.intervalSeconds * 1000) continue;
      lastBatchMs = now;
      const batch = waiting.slice(0, options.batch.maxJobs);
      const matrix = batch.map((order) =>
        couriers.map((courier) => option(courier, order, now)?.eta ?? Number.POSITIVE_INFINITY),
      );
      const picks = assignMinCost(matrix);
      const given = new Set<string>();
      batch.forEach((order, row) => {
        const col = picks[row] ?? -1;
        const courier = col >= 0 ? couriers[col] : undefined;
        if (courier === undefined) return;
        give(courier, order, now);
        given.add(order.id);
      });
      for (let i = waiting.length - 1; i >= 0; i -= 1) {
        if (given.has(waiting[i]!.id)) waiting.splice(i, 1);
      }
      continue;
    }
    // One order after the other, each to its best courier.
    for (let i = 0; i < waiting.length;) {
      const order = waiting[i]!;
      let best: { courier: CourierState; eta: number } | undefined;
      for (const courier of couriers) {
        const choice = option(courier, order, now);
        if (choice !== undefined && (best === undefined || choice.eta < best.eta)) {
          best = { courier, eta: choice.eta };
        }
      }
      if (best === undefined) {
        i += 1;
        continue;
      }
      give(best.courier, order, now);
      waiting.splice(i, 1);
    }
  }
  const all = [...done, ...couriers.flatMap((courier) => courier.legs)];
  const waits = all.map((leg) => (leg.pickupAtMs - leg.order.atMs) / 60_000).sort((a, b) => a - b);
  const deliveries = all.map((leg) => (leg.dropAtMs - leg.order.atMs) / 60_000);
  const avg = (values: readonly number[]) =>
    values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
  return {
    orders: orders.length,
    assigned: all.length,
    unassigned: orders.length - all.length,
    pickupWaitAvg: round1(avg(waits)),
    pickupWaitP90: round1(waits[Math.min(waits.length - 1, Math.floor(waits.length * 0.9))] ?? 0),
    deliveryAvg: round1(avg(deliveries)),
    stacked,
    soonFree,
    emptyKm: round1(emptyMetres / 1000),
  };
}

/** A small deterministic random source (mulberry32), for generated days. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * A generated day around `centre`: `couriers` couriers spread over `radiusKm`, `orders` on-demand
 * orders over `hours` from a handful of pickup places (sellers), drop-offs within `radiusKm`.
 */
export function generateDay(input: {
  readonly centre: GeoPoint;
  readonly radiusKm: number;
  readonly couriers: number;
  readonly orders: number;
  readonly sellers: number;
  readonly hours: number;
  readonly startMs: number;
  readonly seed: number;
}): ReplayDay {
  const random = seededRandom(input.seed);
  const around = (km: number): GeoPoint => {
    const angle = random() * 2 * Math.PI;
    const distance = Math.sqrt(random()) * km * 1000;
    const lat = input.centre.lat + (distance * Math.cos(angle)) / 111_000;
    const lng =
      input.centre.lng +
      (distance * Math.sin(angle)) / (111_000 * Math.cos((input.centre.lat * Math.PI) / 180));
    return { lat, lng };
  };
  const sellers = Array.from({ length: Math.max(1, input.sellers) }, () =>
    around(input.radiusKm * 0.6),
  );
  return {
    couriers: Array.from({ length: input.couriers }, (_, i) => ({
      id: `c${i + 1}`,
      at: around(input.radiusKm),
    })),
    orders: Array.from({ length: input.orders }, (_, i) => ({
      id: `o${i + 1}`,
      atMs: input.startMs + Math.floor(random() * input.hours * 3_600_000),
      pickup: sellers[Math.floor(random() * sellers.length)]!,
      dropoff: around(input.radiusKm),
      onDemand: true,
    })),
  };
}
