import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import type { Temperature } from './courier';
import type { FeatureState } from './smart-dispatch';

// The proactive delay watch (handoff 96). Every open delivery's predicted arrival at the drop-off
// is compared with the time it is due, and the delivery is on track, at risk or late. At risk
// and late show on the dispatch board; the recipient and the merchant may be told once, with the
// new time; and a delivery not yet picked up may be rescued: moved to a courier who gets it
// there sooner, by a dispatcher with one click or, when the Market turns it on, automatically.
// Every number below is a panel setting (`dispatch.etaWatch`, section `eta-watch`).

/** On track, at risk (little or no spare time) or late (predicted past the due time). */
export const WATCH_STATES = ['on-track', 'at-risk', 'late'] as const;
export type WatchState = (typeof WATCH_STATES)[number];

/**
 * Where the delivery is: no courier yet, a courier heading to the pickup (or at it), or the
 * parcel on its way to the drop-off (it can no longer be moved).
 */
export const WATCH_PHASES = ['awaiting-courier', 'to-pickup', 'to-dropoff'] as const;
export type WatchPhase = (typeof WATCH_PHASES)[number];

export const RESCUE_METHODS = ['manual', 'automatic'] as const;
export type RescueMethod = (typeof RESCUE_METHODS)[number];

/** `dispatch.etaWatch` of the Market file, as the domain reads it. */
export interface EtaWatchSettings {
  readonly state: 'off' | 'on';
  readonly intervalSeconds: number;
  readonly atRiskMinutes: number;
  readonly atRiskPercent: number;
  readonly coldAtRiskMinutes: number;
  readonly lateGraceMinutes: number;
  readonly unassignedAssumeMinutes: number;
  readonly maxDeliveries: number;
  readonly etaSource: 'straight' | 'osrm';
  readonly notify: {
    readonly recipient: 'off' | 'on';
    readonly merchant: 'off' | 'on';
    readonly minDelayMinutes: number;
  };
  readonly autoRescue: {
    readonly state: FeatureState;
    readonly minGainMinutes: number;
    readonly maxPerDelivery: number;
    /** Move automatically to employees on shift only (a contractor never got an offer). */
    readonly employeesOnly: boolean;
  };
  readonly aiExplanation: boolean;
}

/** Chilled and frozen goods: watched with the earlier threshold and rescued first. */
export function isCold(temperature: Temperature): boolean {
  return temperature !== 'ambient';
}

/**
 * When a delivery is due: a scheduled one at its window's end, an on-demand one the Market's
 * target after it was booked (as the dispatch board shows it, handoff 63).
 */
export function dueAt(
  delivery: {
    readonly createdAt: Temporal.Instant;
    readonly window?: { readonly end: Temporal.Instant };
  },
  onDemandTargetMinutes: number,
): Temporal.Instant {
  return delivery.window?.end ?? delivery.createdAt.add({ minutes: onDemandTargetMinutes });
}

/** The travel times one prediction needs, in seconds; absent when unknown. */
export interface Legs {
  /** From the courier's last position to the pickup (0 when at the pickup). */
  readonly toPickupSeconds?: number;
  /** From the pickup to the drop-off. */
  readonly pickupToDropoffSeconds?: number;
  /** From the courier's last position to the drop-off (after pickup). */
  readonly toDropoffSeconds?: number;
}

/**
 * The predicted arrival at the drop-off, or undefined when a leg it needs is unknown (no live
 * position). Without a courier: the assumed time to find one, then the trip. Before pickup: to
 * the pickup, a stop's time, then the trip. After pickup: to the drop-off.
 */
export function predictArrival(
  phase: WatchPhase,
  now: Temporal.Instant,
  legs: Legs,
  settings: {
    readonly serviceMinutesPerStop: number;
    readonly unassignedAssumeMinutes: number;
  },
): Temporal.Instant | undefined {
  const stopSeconds = settings.serviceMinutesPerStop * 60;
  let seconds: number | undefined;
  switch (phase) {
    case 'awaiting-courier':
      seconds =
        legs.pickupToDropoffSeconds === undefined
          ? undefined
          : settings.unassignedAssumeMinutes * 60 + stopSeconds + legs.pickupToDropoffSeconds;
      break;
    case 'to-pickup':
      seconds =
        legs.toPickupSeconds === undefined || legs.pickupToDropoffSeconds === undefined
          ? undefined
          : legs.toPickupSeconds + stopSeconds + legs.pickupToDropoffSeconds;
      break;
    case 'to-dropoff':
      seconds = legs.toDropoffSeconds;
      break;
  }
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return undefined;
  return now.add({ seconds: Math.round(seconds) });
}

/** Whole minutes from `due` to `predicted`, rounded up: negative is time to spare. */
export function lateMinutes(predicted: Temporal.Instant, due: Temporal.Instant): number {
  return Math.ceil(predicted.since(due).total('seconds') / 60);
}

export interface Classification {
  readonly state: WatchState;
  /** Predicted minus due in minutes; null without a prediction. */
  readonly lateMinutes: number | null;
}

/**
 * The delivery's state. Late: predicted past the due time by more than the grace, or, without a
 * prediction, the due time passed. At risk: the spare time is under the larger of the Market's
 * minutes (cold goods: their own, earlier, minutes) and its share of the time left.
 */
export function classify(
  input: {
    readonly now: Temporal.Instant;
    readonly due: Temporal.Instant;
    readonly predicted: Temporal.Instant | undefined;
    readonly temperature: Temperature;
  },
  settings: Pick<
    EtaWatchSettings,
    'atRiskMinutes' | 'atRiskPercent' | 'coldAtRiskMinutes' | 'lateGraceMinutes'
  >,
): Classification {
  const { now, due, predicted } = input;
  const graceSeconds = settings.lateGraceMinutes * 60;
  if (predicted === undefined) {
    const overdue = now.since(due).total('seconds');
    return { state: overdue > graceSeconds ? 'late' : 'on-track', lateMinutes: null };
  }
  const late = lateMinutes(predicted, due);
  const spareSeconds = due.since(predicted).total('seconds');
  if (-spareSeconds > graceSeconds) return { state: 'late', lateMinutes: late };
  const leftSeconds = Math.max(0, due.since(now).total('seconds'));
  const minutes = isCold(input.temperature) ? settings.coldAtRiskMinutes : settings.atRiskMinutes;
  const threshold = Math.max(minutes * 60, (leftSeconds * settings.atRiskPercent) / 100);
  return { state: spareSeconds < threshold ? 'at-risk' : 'on-track', lateMinutes: late };
}

/** What the watch suggests or did to move a delivery. */
export interface RescueRecord {
  readonly courierId: Id<'Courier'>;
  readonly at: Temporal.Instant;
}

/** One watched delivery, as the watch keeps it between checks. No place, address or contact. */
export interface WatchRecord {
  readonly deliveryId: Id<'Delivery'>;
  readonly state: WatchState;
  readonly phase: WatchPhase;
  readonly dueAt: Temporal.Instant;
  readonly predictedAt: Temporal.Instant | null;
  readonly courierId: Id<'Courier'> | null;
  readonly temperature: Temperature;
  /** The trip from pickup to drop-off in seconds, for the rescue options (the same for anyone). */
  readonly legSeconds: number | null;
  /** When it last went from on track to at risk or late; null while on track. */
  readonly since: Temporal.Instant | null;
  readonly checkedAt: Temporal.Instant;
  /** Told once per delivery, never again (a second SMS for the same delivery is noise). */
  readonly notifiedRecipient: boolean;
  readonly notifiedMerchant: boolean;
  /** Automatic rescue in shadow: who it would have moved the delivery to, and the minutes saved. */
  readonly shadowRescue: (RescueRecord & { readonly gainMinutes: number }) | null;
  readonly lastRescue: (RescueRecord & { readonly method: RescueMethod }) | null;
  /** Automatic moves of this delivery so far. */
  readonly autoRescues: number;
  /** The delivery ended, was cancelled or left the watch: not shown, not checked. */
  readonly closed: boolean;
}

/** One check's observation of a delivery. */
export interface Observation {
  readonly deliveryId: Id<'Delivery'>;
  readonly phase: WatchPhase;
  readonly due: Temporal.Instant;
  readonly predicted: Temporal.Instant | undefined;
  readonly courierId: Id<'Courier'> | null;
  readonly temperature: Temperature;
  readonly legSeconds: number | null;
}

/** Whom a check tells about a delay (the `dispatch.delivery-delayed` event). */
export interface DelayNotice {
  readonly recipient: boolean;
  readonly merchant: boolean;
  readonly predictedAt: Temporal.Instant;
  readonly lateMinutes: number;
}

/**
 * The record after one check, and whom to tell. The recipient and the merchant are each told at
 * most once per delivery, when the Market turns it on and the delivery is predicted at least the
 * Market's minutes late (at risk with time to spare tells nobody outside).
 */
export function observe(
  previous: WatchRecord | undefined,
  seen: Observation,
  now: Temporal.Instant,
  settings: EtaWatchSettings,
): { readonly record: WatchRecord; readonly notice?: DelayNotice } {
  const { state, lateMinutes: late } = classify(
    { now, due: seen.due, predicted: seen.predicted, temperature: seen.temperature },
    settings,
  );
  const wasOnTrack = previous === undefined || previous.closed || previous.state === 'on-track';
  const since = state === 'on-track' ? null : wasOnTrack ? now : (previous.since ?? now);
  const base: WatchRecord = {
    deliveryId: seen.deliveryId,
    state,
    phase: seen.phase,
    dueAt: seen.due,
    predictedAt: seen.predicted ?? null,
    courierId: seen.courierId,
    temperature: seen.temperature,
    legSeconds: seen.legSeconds,
    since,
    checkedAt: now,
    notifiedRecipient: previous?.notifiedRecipient ?? false,
    notifiedMerchant: previous?.notifiedMerchant ?? false,
    // A shadow choice is for the state it was made in: dropped once back on track.
    shadowRescue: state === 'on-track' ? null : (previous?.shadowRescue ?? null),
    lastRescue: previous?.lastRescue ?? null,
    autoRescues: previous?.autoRescues ?? 0,
    closed: false,
  };
  if (state === 'on-track' || late === null || seen.predicted === undefined) {
    return { record: base };
  }
  if (late < settings.notify.minDelayMinutes || late <= 0) return { record: base };
  const recipient = settings.notify.recipient === 'on' && !base.notifiedRecipient;
  const merchant = settings.notify.merchant === 'on' && !base.notifiedMerchant;
  if (!recipient && !merchant) return { record: base };
  return {
    record: {
      ...base,
      notifiedRecipient: base.notifiedRecipient || recipient,
      notifiedMerchant: base.notifiedMerchant || merchant,
    },
    notice: { recipient, merchant, predictedAt: seen.predicted, lateMinutes: late },
  };
}

/** The record of a delivery that left the watch: kept (its notices stay told), not shown. */
export function closeRecord(record: WatchRecord, now: Temporal.Instant): WatchRecord {
  return { ...record, closed: true, checkedAt: now, shadowRescue: null };
}

/** A courier who could take the delivery over, with the predicted arrival at the drop-off. */
export interface RescueCandidate {
  readonly courierId: Id<'Courier'>;
  readonly etaSeconds: number;
  readonly employed: boolean;
}

/** Whole minutes a candidate saves against the current prediction (rounded down). */
export function gainMinutes(currentEtaSeconds: number, candidateEtaSeconds: number): number {
  return Math.floor((currentEtaSeconds - candidateEtaSeconds) / 60);
}

/**
 * The courier the watch would move the delivery to: the soonest candidate (employees only, when
 * the Market says so) who saves at least the Market's minutes. Without a current prediction
 * (no courier, or no live position) the soonest candidate saves nothing measurable: none.
 */
export function chooseRescuer(
  currentEtaSeconds: number | null,
  candidates: readonly RescueCandidate[],
  settings: Pick<EtaWatchSettings['autoRescue'], 'minGainMinutes' | 'employeesOnly'>,
): { readonly courierId: Id<'Courier'>; readonly gainMinutes: number } | undefined {
  if (currentEtaSeconds === null) return undefined;
  const best = [...candidates]
    .filter((candidate) => !settings.employeesOnly || candidate.employed)
    .sort(
      (a, b) =>
        a.etaSeconds - b.etaSeconds ||
        (a.courierId < b.courierId ? -1 : a.courierId > b.courierId ? 1 : 0),
    )[0];
  if (best === undefined) return undefined;
  const gain = gainMinutes(currentEtaSeconds, best.etaSeconds);
  return gain >= settings.minGainMinutes
    ? { courierId: best.courierId, gainMinutes: gain }
    : undefined;
}

/**
 * Whether the watch may move this delivery by itself: at risk or late, a courier heading to the
 * pickup (or nobody took it after every round), not "manual only", fewer automatic moves than
 * the Market allows, and no dispatcher's choice in force (a manual decision always wins).
 */
export function mayRescueAutomatically(
  record: WatchRecord,
  job: {
    readonly status: string;
    readonly manualOnly: boolean;
    readonly assignmentMethod: 'offer' | 'manual' | 'direct' | null;
    readonly assignedCourierId: Id<'Courier'> | null;
  },
  settings: Pick<EtaWatchSettings['autoRescue'], 'maxPerDelivery'>,
): boolean {
  if (record.state === 'on-track' || record.closed) return false;
  if (job.manualOnly) return false;
  // An assignment by hand is a dispatcher's, unless it is the watch's own automatic move.
  const ownMove =
    record.lastRescue?.method === 'automatic' &&
    record.lastRescue.courierId === job.assignedCourierId;
  if (job.assignmentMethod === 'manual' && !ownMove) return false;
  if (record.autoRescues >= settings.maxPerDelivery) return false;
  return (job.status === 'ASSIGNED' && record.phase === 'to-pickup') || job.status === 'EXHAUSTED';
}

/**
 * The order the board lists and the watch rescues: cold goods first, then late before at risk,
 * then the most late first, then by id.
 */
export function compareUrgency(a: WatchRecord, b: WatchRecord): number {
  const cold = Number(isCold(b.temperature)) - Number(isCold(a.temperature));
  if (cold !== 0) return cold;
  const rank = (state: WatchState) => WATCH_STATES.indexOf(state);
  const state = rank(b.state) - rank(a.state);
  if (state !== 0) return state;
  const lateness = (record: WatchRecord) =>
    record.predictedAt === null
      ? Number.NEGATIVE_INFINITY
      : record.predictedAt.since(record.dueAt).total('seconds');
  const late = lateness(b) - lateness(a);
  if (late !== 0) return late;
  return a.deliveryId < b.deliveryId ? -1 : a.deliveryId > b.deliveryId ? 1 : 0;
}
