// The dispatch board's data (handoff 63): the pure rules that join delivery's list with
// dispatch's open jobs into five queues, each sorted by urgency (due time minus now). Ids,
// statuses, times and rounded points only; never an address, a recipient name or a phone.

import type { DeliveryStatus, DeliverySummary, GeoPoint, Vehicle } from '../ops/types.ts';
import type { JobStatus } from '../deliveries/dispatch-job.ts';

export const QUEUES = ['unassigned', 'offering', 'assigned', 'picked-up', 'exceptions'] as const;
export type Queue = (typeof QUEUES)[number];

/** The delivery statuses the board reads: everything not yet delivered, returned or cancelled. */
export const BOARD_DELIVERY_STATUSES = [
  'SCHEDULED',
  'DISPATCHING',
  'ASSIGNED',
  'AT_PICKUP',
  'PICKED_UP',
  'AT_DROPOFF',
  'DELIVERY_FAILED',
  'RETURNING',
] as const satisfies readonly DeliveryStatus[];

export type DispatchMode = 'automatic' | 'assisted' | 'manual';
/** Why a job runs in its mode: the Market's setting, an area rule, a time rule, a pause or the delivery. */
export type ModeCause = 'market' | 'area' | 'window' | 'pause' | 'delivery';
export type FeatureState = 'off' | 'shadow' | 'on';
export type EtaKind = 'straight' | 'osrm' | 'google';

/** The terms of a candidate's cost in minutes (lower wins); bonuses are taken off. */
export interface SuggestionCost {
  readonly etaMinutes: number;
  readonly etaKind: EtaKind;
  readonly contractorPenalty: number;
  readonly idleBonus: number;
  readonly fairnessBonus: number;
  readonly reliability: number;
  readonly total: number;
}

/** The smart dispatcher's pick for a job: in assisted mode a suggestion to confirm, in shadow a comparison. */
export interface JobSuggestion {
  readonly kind: 'assisted' | 'shadow';
  readonly courierId: string;
  readonly vehicle: Vehicle;
  readonly action: 'offer' | 'direct';
  readonly etaSeconds: number;
  readonly cost: SuggestionCost;
  /** Shadow only: who the current rules offered first (null: nobody yet). */
  readonly actualCourierId: string | null;
  /**
   * The courier carries a delivery now (handoff 82): about to finish it, or a second order from
   * the same pickup with the delay it adds to the first. Older servers leave it out.
   */
  readonly busy?: {
    readonly kind: 'soon-free' | 'stacked';
    readonly detourSeconds?: number;
  } | null;
  /** The courier batch matching chose for the job (handoff 82). */
  readonly batchCourierId?: string | null;
  readonly at: string;
}

/** One open job as `GET dispatch/admin/board` answers it. */
export interface BoardJob {
  readonly deliveryId: string;
  readonly status: JobStatus;
  readonly round: number;
  readonly opensAt: string;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly pickup: GeoPoint;
  readonly pendingOffers: readonly { readonly courierId: string; readonly expiresAt: string }[];
  readonly assignment: {
    readonly courierId: string;
    readonly vehicle: Vehicle;
    readonly method: 'offer' | 'manual';
    readonly at: string;
  } | null;
  /** The fields below are absent from an API older than package 80. */
  readonly serviceAreaCode?: string;
  readonly manualOnly?: boolean;
  /** Waiting for a dispatcher: automatic dispatch is paused, manual or switched off for it. */
  readonly parked?: boolean;
  readonly mode?: DispatchMode;
  readonly modeCause?: ModeCause;
  readonly suggestion?: JobSuggestion | null;
}

/** A pause of automatic dispatch in force. */
export interface BoardPause {
  readonly id: string;
  /** Null: the whole Market. */
  readonly serviceAreaCode: string | null;
  readonly reason: string;
  readonly pausedAt: string;
  readonly resumeAt: string | null;
}

export interface BoardSettings {
  readonly offerTimeoutSeconds: number;
  readonly maxRounds: number;
  readonly onDemandTargetMinutes: number;
  /** Manual: no offers go out, every delivery waits for a dispatcher (absent from an older API). */
  readonly mode?: DispatchMode;
  readonly scoring?: FeatureState;
  readonly employeeDirect?: FeatureState;
}

export interface BoardAnswer {
  readonly settings: BoardSettings;
  readonly jobs: readonly BoardJob[];
  readonly truncated: boolean;
  readonly pauses?: readonly BoardPause[];
  /** Couriers kept out of automatic dispatch (account ids). */
  readonly heldCouriers?: readonly { readonly courierId: string; readonly setAt: string }[];
}

/** A courier suggested for one delivery (`GET dispatch/admin/deliveries/:id/couriers`). */
export interface CourierSuggestion {
  readonly courierId: string;
  readonly vehicle: Vehicle;
  readonly coldBox: boolean;
  readonly distanceMetres: number;
  readonly idleSince: string;
  readonly declined: boolean;
  readonly offeredNow: boolean;
}

/** Why a delivery is in Exceptions; the most urgent kind wins. */
export type ExceptionKind = 'cold-chain-breach' | 'dispatch-exhausted' | 'failed' | 'late';

/** One row of the board, as the page server hands it to the browser. */
export interface BoardRow {
  readonly id: string;
  readonly reference: string;
  readonly merchantId: string;
  readonly serviceAreaCode: string;
  readonly status: DeliveryStatus;
  readonly scheduled: boolean;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly vehicle: Vehicle;
  readonly pickupPostcode: string;
  readonly dropoffPostcode: string;
  readonly courierId: string | null;
  /** When the delivery is due: the window's end, or booking plus the Market's on-demand target. */
  readonly dueAt: string;
  readonly job: BoardJob | null;
  /** Rounded to 4 decimals; null when the page server could not read them. */
  readonly pickup: GeoPoint | null;
  readonly dropoff: GeoPoint | null;
  /** The delivery's own exception flag (delivery API), before the board adds its own kinds. */
  readonly flag: 'dispatch-exhausted' | 'cold-chain-breach' | null;
}

const PICKED_UP: ReadonlySet<DeliveryStatus> = new Set(['PICKED_UP', 'AT_DROPOFF', 'RETURNING']);
const ASSIGNED: ReadonlySet<DeliveryStatus> = new Set(['ASSIGNED', 'AT_PICKUP']);

/** When a delivery is due: a scheduled one at its window's end, on-demand after the target. */
export function dueAtOf(
  delivery: Pick<DeliverySummary, 'mode' | 'window' | 'createdAt'>,
  onDemandTargetMinutes: number,
): string {
  if (delivery.mode === 'scheduled' && delivery.window !== undefined) return delivery.window.end;
  return new Date(Date.parse(delivery.createdAt) + onDemandTargetMinutes * 60_000).toISOString();
}

/** The offers still out and not yet lapsed at `nowMs`, soonest to expire first. */
export function liveOffers(row: Pick<BoardRow, 'job'>, nowMs: number): BoardJob['pendingOffers'] {
  return (row.job?.pendingOffers ?? []).filter((offer) => Date.parse(offer.expiresAt) > nowMs);
}

/** The exception of a row at `nowMs`, or null. Late counts only before the parcel is delivered. */
export function exceptionOf(row: BoardRow, nowMs: number): ExceptionKind | null {
  if (row.flag === 'cold-chain-breach') return 'cold-chain-breach';
  if (row.flag === 'dispatch-exhausted' || row.job?.status === 'EXHAUSTED') {
    return 'dispatch-exhausted';
  }
  if (row.status === 'DELIVERY_FAILED') return 'failed';
  if (Date.parse(row.dueAt) < nowMs && row.status !== 'RETURNING') return 'late';
  return null;
}

/**
 * What each courier on the board is doing at `nowMs`, for the map's colours: holding a live
 * offer, or busy with a delivery assigned or picked up. Couriers the board does not name are idle.
 */
export function courierStates(
  rows: readonly BoardRow[],
  nowMs: number,
): ReadonlyMap<string, 'busy' | 'offered'> {
  const states = new Map<string, 'busy' | 'offered'>();
  for (const row of rows) {
    if (row.courierId !== null && (ASSIGNED.has(row.status) || PICKED_UP.has(row.status))) {
      states.set(row.courierId, 'busy');
    }
  }
  for (const row of rows) {
    for (const offer of liveOffers(row, nowMs)) {
      if (!states.has(offer.courierId)) states.set(offer.courierId, 'offered');
    }
  }
  return states;
}

/** The queue a row stands in at `nowMs`. */
export function queueOf(row: BoardRow, nowMs: number): Queue {
  if (exceptionOf(row, nowMs) !== null) return 'exceptions';
  if (PICKED_UP.has(row.status)) return 'picked-up';
  if (ASSIGNED.has(row.status) || row.job?.status === 'ASSIGNED') return 'assigned';
  if (row.job?.status === 'OFFERING' && liveOffers(row, nowMs).length > 0) return 'offering';
  return 'unassigned';
}

/** Whole minutes until the row is due; negative once it is late. */
export function minutesLeft(row: Pick<BoardRow, 'dueAt'>, nowMs: number): number {
  return Math.floor((Date.parse(row.dueAt) - nowMs) / 60_000);
}

/** The rows of one queue, most urgent first (due soonest), then by reference. */
export function queueRows(rows: readonly BoardRow[], queue: Queue, nowMs: number): BoardRow[] {
  return rows
    .filter((row) => queueOf(row, nowMs) === queue)
    .sort(
      (a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt) || a.reference.localeCompare(b.reference),
    );
}

/** How many rows each queue holds at `nowMs`. */
export function queueCounts(rows: readonly BoardRow[], nowMs: number): Record<Queue, number> {
  const counts = Object.fromEntries(QUEUES.map((queue) => [queue, 0])) as Record<Queue, number>;
  for (const row of rows) counts[queueOf(row, nowMs)] += 1;
  return counts;
}

/** Rows in Exceptions now that were not among `known`: what the alert sounds for. */
export function newExceptions(
  rows: readonly BoardRow[],
  known: ReadonlySet<string>,
  nowMs: number,
): BoardRow[] {
  return rows.filter((row) => queueOf(row, nowMs) === 'exceptions' && !known.has(row.id));
}

/** The id `step` rows away from `current` in a list (j/k), clamped to its ends. */
export function stepSelection(
  ids: readonly string[],
  current: string | null,
  step: number,
): string | null {
  if (ids.length === 0) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at === -1) return ids[0] ?? null;
  return ids[Math.min(ids.length - 1, Math.max(0, at + step))] ?? null;
}

/** The courier `a` assigns: the nearest suggestion who did not decline the delivery. */
export function bestSuggestion(
  suggestions: readonly CourierSuggestion[],
): CourierSuggestion | null {
  return suggestions.find((s) => !s.declined) ?? suggestions[0] ?? null;
}

/** Deliveries a redispatch may restart: only a job every round of which lapsed. */
export function canRedispatch(row: Pick<BoardRow, 'job'>): boolean {
  return row.job?.status === 'EXHAUSTED';
}

/** Deliveries a dispatcher may (re)assign: a job that is not collected or cancelled. */
export function canAssign(row: Pick<BoardRow, 'job' | 'status'>): boolean {
  return row.job !== null && !PICKED_UP.has(row.status);
}

/** The delivery list joined with the open jobs into board rows. */
export function boardRows(
  deliveries: readonly DeliverySummary[],
  answer: BoardAnswer,
  points: ReadonlyMap<string, GeoPoint>,
): BoardRow[] {
  const jobs = new Map(answer.jobs.map((job) => [job.deliveryId, job]));
  const target = answer.settings.onDemandTargetMinutes;
  return deliveries.map((delivery) => {
    const job = jobs.get(delivery.id) ?? null;
    return {
      id: delivery.id,
      reference: delivery.externalReference,
      merchantId: delivery.merchantId,
      serviceAreaCode: delivery.serviceAreaCode,
      status: delivery.status,
      scheduled: delivery.mode === 'scheduled',
      temperature: delivery.temperature,
      vehicle: delivery.vehicle,
      pickupPostcode: delivery.pickupPostcode,
      dropoffPostcode: delivery.dropoffPostcode,
      courierId: delivery.courierId ?? job?.assignment?.courierId ?? null,
      dueAt: dueAtOf(delivery, target),
      job,
      pickup: job?.pickup ?? delivery.pickupPoint ?? null,
      dropoff: points.get(delivery.id) ?? delivery.dropoffPoint ?? null,
      flag: delivery.exception ?? null,
    };
  });
}

/** The mode a job runs in and why; null for a row without a job or from an older API. */
export function modeOf(
  row: Pick<BoardRow, 'job'>,
): { mode: DispatchMode; cause: ModeCause } | null {
  const job = row.job;
  if (job?.mode === undefined || job.modeCause === undefined) return null;
  return { mode: job.mode, cause: job.modeCause };
}

/** The chip shows unless the job simply follows an automatic Market (nothing to explain). */
export function showsModeChip(row: Pick<BoardRow, 'job'>): boolean {
  const mode = modeOf(row);
  return mode !== null && !(mode.mode === 'automatic' && mode.cause === 'market');
}

/** An assisted suggestion a dispatcher can confirm: no courier holds the delivery yet. */
export function confirmableSuggestion(
  row: Pick<BoardRow, 'job' | 'courierId'>,
): JobSuggestion | null {
  const suggestion = row.job?.suggestion ?? null;
  if (suggestion === null || suggestion.kind !== 'assisted' || row.courierId !== null) return null;
  return suggestion;
}

/** A shadow pick, shown beside what the current rules did. */
export function shadowSuggestion(row: Pick<BoardRow, 'job'>): JobSuggestion | null {
  const suggestion = row.job?.suggestion ?? null;
  return suggestion !== null && suggestion.kind === 'shadow' ? suggestion : null;
}

/** The terms of a cost as signed minutes, in reading order (bonuses are taken off the total). */
export function costLines(cost: SuggestionCost): readonly {
  readonly term: 'eta' | 'contractor' | 'idle' | 'fairness' | 'reliability' | 'total';
  readonly minutes: number;
}[] {
  return [
    { term: 'eta', minutes: cost.etaMinutes },
    { term: 'contractor', minutes: cost.contractorPenalty },
    { term: 'idle', minutes: -cost.idleBonus },
    { term: 'fairness', minutes: -cost.fairnessBonus },
    { term: 'reliability', minutes: cost.reliability },
    { term: 'total', minutes: cost.total },
  ];
}

/** The instant an automatic resume is set for, `minutes` after `nowMs`; null for no auto-resume. */
export function resumeAtOf(nowMs: number, minutes: number | null): string | null {
  return minutes === null ? null : new Date(nowMs + minutes * 60_000).toISOString();
}

/** The service areas a pause may name: those the Market lists, else those the board's rows show. */
export function pauseAreas(
  listed: readonly string[],
  rows: readonly Pick<BoardRow, 'serviceAreaCode'>[],
  pauses: readonly Pick<BoardPause, 'serviceAreaCode'>[],
): readonly string[] {
  const codes = [
    ...listed,
    ...rows.map((row) => row.serviceAreaCode),
    ...pauses.flatMap((pause) => (pause.serviceAreaCode === null ? [] : [pause.serviceAreaCode])),
  ];
  return [...new Set(codes)].sort();
}
