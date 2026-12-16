import { Temporal, type GeoPoint, type Id } from '@mondapac-drive/shared-kernel';
import type { BusyKind, SoonFreeSettings, StackingSettings } from './busy-couriers';
import type { Temperature, VehicleType } from './courier';

// Smart dispatch, phase 1 (handoff 80). Every rule here is a Market setting the admin turns on
// or off in the panel (owner rule 2026-12-16): automatic only as configured, manual possible at
// any moment, and a manual decision always wins.

/** How deliveries find couriers: offers in waves, a suggestion a dispatcher confirms, or none. */
export const DISPATCH_MODES = ['automatic', 'assisted', 'manual'] as const;
export type DispatchMode = (typeof DISPATCH_MODES)[number];

/** A feature's state: `shadow` computes and shows its choice but acts on nothing. */
export const FEATURE_STATES = ['off', 'shadow', 'on'] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];

export type EtaSource = 'straight' | 'osrm' | 'hybrid' | 'google';

/**
 * The reasons an employee may give to decline a direct assignment (owner decision 6). The Market
 * setting `dispatch.smart.declineReasons` picks which of them the courier app offers.
 */
export const DECLINE_REASONS = [
  'vehicle-problem',
  'safety-concern',
  'on-break',
  'cannot-carry',
  'other',
] as const;
export type DeclineReason = (typeof DECLINE_REASONS)[number];

/** A time window that overrides the mode (ISO weekdays, local `HH:MM`, optional areas). */
export interface ModeWindow {
  readonly days: readonly number[];
  readonly start: string;
  readonly end: string;
  readonly mode: DispatchMode;
  readonly areas?: readonly string[];
}

/** `dispatch.smart` of the Market configuration. */
export interface SmartSettings {
  readonly scoring: FeatureState;
  readonly employeeLeadMinutes: number;
  readonly idleMinutesPerHour: number;
  readonly idleMaxMinutes: number;
  readonly fairnessMinutesPerDelivery: number;
  readonly fairnessMaxMinutes: number;
  readonly reliabilityMaxMinutes: number;
  readonly eta: {
    readonly source: EtaSource;
    readonly topK: number;
    readonly googleTop: number;
    readonly googleMonthlyCap: number;
  };
  readonly employeeDirect: FeatureState;
  readonly declineReasons: readonly DeclineReason[];
  readonly coldChain: {
    readonly priority: boolean;
    readonly maxMinutes: { readonly chilled: number; readonly frozen: number };
  };
  readonly escalation: {
    readonly radius: {
      readonly enabled: boolean;
      readonly fromRound: number;
      readonly factor: number;
    };
    readonly wave: { readonly enabled: boolean; readonly fromRound: number; readonly size: number };
  };
  readonly areaModes: Readonly<Record<string, DispatchMode>>;
  readonly windows: readonly ModeWindow[];
  readonly payBoost: {
    readonly enabled: boolean;
    readonly fromRound: number;
    readonly percent: number;
    readonly capMinor: number;
  };
  /** Batch matching (handoff 82): all due jobs against all couriers every `intervalSeconds`. */
  readonly batch: {
    readonly state: FeatureState;
    readonly intervalSeconds: number;
    readonly maxJobs: number;
  };
  /** Couriers whose only job ends within `withinMinutes` are candidates (handoff 82). */
  readonly soonFree: SoonFreeSettings;
  /** A second on-demand job from the same or a nearby pickup (handoff 82). */
  readonly stacking: StackingSettings;
}

// ---------------------------------------------------------------------------------------------
// Mode: Market default, per area, per time window; a pause or a "manual only" delivery wins.

/** A dispatcher's pause of automatic dispatch (owner decision 5), for the Market or one area. */
export interface DispatchPause {
  readonly id: Id<'DispatchPause'>;
  /** null: the whole Market. */
  readonly serviceAreaCode: string | null;
  readonly reason: string;
  readonly pausedBy: string;
  readonly pausedAt: Temporal.Instant;
  /** When it ends by itself; null: until a dispatcher resumes. */
  readonly resumeAt: Temporal.Instant | null;
  /** When a dispatcher resumed; null while it holds or ends by `resumeAt`. */
  readonly endedAt: Temporal.Instant | null;
}

/** Whether a pause holds at `now`. */
export function pauseHolds(pause: DispatchPause, now: Temporal.Instant): boolean {
  if (pause.endedAt !== null) return false;
  return pause.resumeAt === null || Temporal.Instant.compare(now, pause.resumeAt) < 0;
}

/** Why a job runs in its mode: shown on the board. */
export type ModeCause = 'market' | 'area' | 'window' | 'pause' | 'delivery';

export interface EffectiveMode {
  readonly mode: DispatchMode;
  readonly cause: ModeCause;
}

/**
 * The mode a job of `area` runs in at `now`. In order: a pause of the Market or the area holds
 * the job for a dispatcher; a delivery marked "manual only" stays manual; the first time window
 * naming the area, then the first Market-wide window; the area's own mode; the Market's mode.
 */
export function effectiveMode(input: {
  readonly marketMode: DispatchMode;
  readonly smart: Pick<SmartSettings, 'areaModes' | 'windows'>;
  readonly serviceAreaCode: string;
  readonly now: Temporal.Instant;
  readonly timeZone: string;
  readonly pauses: readonly DispatchPause[];
  readonly manualOnly?: boolean;
}): EffectiveMode {
  const { serviceAreaCode, now } = input;
  const paused = input.pauses.some(
    (pause) =>
      pauseHolds(pause, now) &&
      (pause.serviceAreaCode === null || pause.serviceAreaCode === serviceAreaCode),
  );
  if (paused) return { mode: 'manual', cause: 'pause' };
  if (input.manualOnly === true) return { mode: 'manual', cause: 'delivery' };
  const local = now.toZonedDateTimeISO(input.timeZone);
  const clock = `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
  const matches = (window: ModeWindow) =>
    window.days.includes(local.dayOfWeek) && window.start <= clock && clock < window.end;
  const window =
    input.smart.windows.find((w) => w.areas?.includes(serviceAreaCode) === true && matches(w)) ??
    input.smart.windows.find((w) => w.areas === undefined && matches(w));
  if (window !== undefined) return { mode: window.mode, cause: 'window' };
  const area = Object.hasOwn(input.smart.areaModes, serviceAreaCode)
    ? input.smart.areaModes[serviceAreaCode]
    : undefined;
  if (area !== undefined) return { mode: area, cause: 'area' };
  return { mode: input.marketMode, cause: 'market' };
}

// ---------------------------------------------------------------------------------------------
// Escalation and pay boost.

/** What a wave of `round` may use: a wider radius and more couriers as rounds go unanswered. */
export function escalationFor(
  round: number,
  base: { readonly searchRadiusMetres: number; readonly waveSize: number },
  smart: Pick<SmartSettings, 'escalation'>,
): { readonly searchRadiusMetres: number; readonly waveSize: number; readonly step: number } {
  const { radius, wave } = smart.escalation;
  const wider = radius.enabled && round >= radius.fromRound;
  const bigger = wave.enabled && round >= wave.fromRound;
  return {
    searchRadiusMetres: wider
      ? Math.round(base.searchRadiusMetres * radius.factor)
      : base.searchRadiusMetres,
    waveSize: bigger ? Math.max(base.waveSize, wave.size) : base.waveSize,
    step: (wider ? 1 : 0) + (bigger ? 1 : 0),
  };
}

/** The pay boost of an offer in `round`, as a percent of the earning with a cap; or none. */
export function payBoostFor(
  round: number,
  smart: Pick<SmartSettings, 'payBoost'>,
): { readonly percent: number; readonly capMinor: number } | null {
  const boost = smart.payBoost;
  if (!boost.enabled || round < boost.fromRound) return null;
  return { percent: boost.percent, capMinor: boost.capMinor };
}

/** A boost on an earning: `percent` of it, at most `capMinor` (integer minor units). */
export function boostAmount(
  earningMinor: number,
  boost: { readonly percent: number; readonly capMinor: number },
): number {
  return Math.min(boost.capMinor, Math.floor((earningMinor * boost.percent) / 100));
}

// ---------------------------------------------------------------------------------------------
// Scoring: the cost of giving a courier the job, in minutes; lower is better.

/** What dispatch knows of a candidate courier when ranking. */
export interface CandidateFacts {
  readonly courierId: Id<'Courier'>;
  readonly vehicle: VehicleType;
  readonly employed: boolean;
  /** Straight-line distance from the last live position to the pickup. */
  readonly distanceMetres: number;
  readonly point?: GeoPoint;
  readonly idleSince: Temporal.Instant;
  /** Accepted / answered offers over the last 30 days; null with no history. */
  readonly acceptanceRate: number | null;
  /** On time / delivered with a promise over the last 30 days; null with no history. */
  readonly onTimeRate: number | null;
  /** Deliveries finished today (local day of the Market). */
  readonly deliveredToday: number;
}

/** Where a candidate's ETA came from. */
export type EtaKind = 'straight' | 'osrm' | 'google';

/** The terms of a candidate's cost, in minutes, shown on the board as "why this courier". */
export interface CostBreakdown {
  readonly etaMinutes: number;
  readonly etaKind: EtaKind;
  /** Added to a contractor when an eligible employee is a candidate too. */
  readonly contractorPenalty: number;
  readonly idleBonus: number;
  readonly fairnessBonus: number;
  readonly reliability: number;
  readonly total: number;
}

export interface ScoredCandidate {
  readonly courierId: Id<'Courier'>;
  readonly vehicle: VehicleType;
  readonly employed: boolean;
  readonly distanceMetres: number;
  readonly etaSeconds: number;
  readonly cost: CostBreakdown;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Ranks the candidates by cost (owner decisions 7 and 10):
 *
 *   ETA minutes + contractor penalty - idle bonus - fairness bonus + reliability
 *
 * - The contractor penalty (`employeeLeadMinutes`) applies only when `preferEmployed` is on and
 *   at least one employee is a candidate: an employee then wins unless a contractor is that many
 *   minutes closer.
 * - Idle bonus: `idleMinutesPerHour` per idle hour, at most `idleMaxMinutes`.
 * - Fairness bonus: per delivery a courier is below the candidates' average today, at most
 *   `fairnessMaxMinutes`.
 * - Reliability: up to `reliabilityMaxMinutes`, half from acceptance and half from on-time; no
 *   history counts as perfect. A light ordering term, never a restriction.
 *
 * Ties go to the nearer courier, then the longer idle, then the courier id: the order never
 * depends on the order of the inputs. `etaSeconds` gives each courier's ETA to the pickup.
 */
export function scoreCandidates(
  candidates: readonly CandidateFacts[],
  etaSeconds: ReadonlyMap<string, { readonly seconds: number; readonly kind: EtaKind }>,
  smart: Pick<
    SmartSettings,
    | 'employeeLeadMinutes'
    | 'idleMinutesPerHour'
    | 'idleMaxMinutes'
    | 'fairnessMinutesPerDelivery'
    | 'fairnessMaxMinutes'
    | 'reliabilityMaxMinutes'
  >,
  options: { readonly now: Temporal.Instant; readonly preferEmployed: boolean },
): ScoredCandidate[] {
  const employeeHere = candidates.some((c) => c.employed);
  const average =
    candidates.length === 0
      ? 0
      : candidates.reduce((sum, c) => sum + c.deliveredToday, 0) / candidates.length;
  const scored = candidates.map((candidate) => {
    const eta = etaSeconds.get(candidate.courierId) ?? { seconds: 0, kind: 'straight' as const };
    const etaMinutes = eta.seconds / 60;
    const contractorPenalty =
      options.preferEmployed && employeeHere && !candidate.employed ? smart.employeeLeadMinutes : 0;
    const idleHours = Math.max(
      0,
      options.now.since(candidate.idleSince).total({ unit: 'seconds' }) / 3600,
    );
    const idleBonus = Math.min(smart.idleMaxMinutes, idleHours * smart.idleMinutesPerHour);
    const fairnessBonus = Math.min(
      smart.fairnessMaxMinutes,
      Math.max(0, average - candidate.deliveredToday) * smart.fairnessMinutesPerDelivery,
    );
    const misses =
      (1 - (candidate.acceptanceRate ?? 1)) * 0.5 + (1 - (candidate.onTimeRate ?? 1)) * 0.5;
    const reliability = Math.max(0, Math.min(1, misses)) * smart.reliabilityMaxMinutes;
    const total = etaMinutes + contractorPenalty - idleBonus - fairnessBonus + reliability;
    const cost: CostBreakdown = {
      etaMinutes: round2(etaMinutes),
      etaKind: eta.kind,
      contractorPenalty: round2(contractorPenalty),
      idleBonus: round2(idleBonus),
      fairnessBonus: round2(fairnessBonus),
      reliability: round2(reliability),
      total: round2(total),
    };
    return { candidate, cost, etaSeconds: Math.round(eta.seconds), rawTotal: total };
  });
  scored.sort(
    (a, b) =>
      a.rawTotal - b.rawTotal ||
      a.candidate.distanceMetres - b.candidate.distanceMetres ||
      Temporal.Instant.compare(a.candidate.idleSince, b.candidate.idleSince) ||
      (a.candidate.courierId < b.candidate.courierId
        ? -1
        : a.candidate.courierId > b.candidate.courierId
          ? 1
          : 0),
  );
  return scored.map(({ candidate, cost, etaSeconds: seconds }) => ({
    courierId: candidate.courierId,
    vehicle: candidate.vehicle,
    employed: candidate.employed,
    distanceMetres: candidate.distanceMetres,
    etaSeconds: seconds,
    cost,
  }));
}

/**
 * The couriers whose road ETA is worth asking: the `topK` nearest by straight line (owner
 * decision 8, hybrid). The rest keep their straight-line estimate.
 */
export function nearestForEta<
  T extends { readonly courierId: string; readonly distanceMetres: number },
>(candidates: readonly T[], topK: number): T[] {
  return [...candidates]
    .sort(
      (a, b) =>
        a.distanceMetres - b.distanceMetres ||
        (a.courierId < b.courierId ? -1 : a.courierId > b.courierId ? 1 : 0),
    )
    .slice(0, topK);
}

// ---------------------------------------------------------------------------------------------
// Cold chain.

/**
 * Whether a courier reaches the pickup and the drop-off within the Market's cold-chain limit
 * for the parcel's temperature: ETA to pickup plus the trip. Ambient goods and a limit of 0 have
 * no limit.
 */
export function withinColdLimit(
  temperature: Temperature,
  etaSecondsToPickup: number,
  tripSeconds: number,
  smart: Pick<SmartSettings, 'coldChain'>,
): boolean {
  if (temperature === 'ambient') return true;
  const limit = smart.coldChain.maxMinutes[temperature];
  if (limit === 0) return true;
  return etaSecondsToPickup + tripSeconds <= limit * 60;
}

// ---------------------------------------------------------------------------------------------
// The choice, as the board shows it.

/**
 * A choice computed for a job: the courier the smart dispatcher picks (assisted: waiting for a
 * dispatcher's confirm; shadow: shown only), and how it would give them the job.
 */
export interface Suggestion {
  readonly kind: 'assisted' | 'shadow';
  readonly courierId: Id<'Courier'>;
  readonly vehicle: VehicleType;
  /** `direct`: an employee in shift is assigned without an offer; `offer`: an offer is sent. */
  readonly action: 'offer' | 'direct';
  /**
   * Whether the courier was an employee when suggested: a confirm refuses the suggestion when
   * fleet answers otherwise (Hassan L3, package 81). Absent on suggestions made before.
   */
  readonly employed?: boolean;
  readonly etaSeconds: number;
  readonly cost: CostBreakdown;
  /** The courier the classic distance ranking offered first (shadow), for the agreement metric. */
  readonly actualCourierId?: Id<'Courier'> | null;
  /**
   * The courier carries a job now (handoff 82): about to finish it (`soon-free`) or a second
   * job from the same pickup (`stacked`), with the delay to the first drop-off.
   */
  readonly busy?: {
    readonly kind: BusyKind;
    readonly detourSeconds?: number;
    /** Dispatch's assigned jobs of the courier when suggested (stale on any change). */
    readonly assigned?: number;
  };
  /** The courier batch matching chose for the job (handoff 82), shown in shadow and on. */
  readonly batchCourierId?: Id<'Courier'>;
  readonly at: Temporal.Instant;
}
