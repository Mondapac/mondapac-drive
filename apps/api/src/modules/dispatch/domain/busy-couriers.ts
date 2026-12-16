import type { GeoPoint, Id } from '@mondapac-drive/shared-kernel';
import type { Temperature } from './courier';

// Smart dispatch, phase 2 (handoff 82): couriers who carry a job may still be the best choice.
// - Soon free: the courier's only job is picked up and its drop-off is a few minutes away; they
//   reach the new pickup after it.
// - Stacking: the courier's on-demand job is not picked up yet and the new pickup is at or near
//   the same place; they carry both (owner decision: at most 2, same or nearby pickup, a cap on
//   the delay to the first drop-off). Never for scheduled (route) jobs.
// Each is a panel setting (`dispatch.smart.soonFree`, `dispatch.smart.stacking`).

/** The open job a busy courier carries, as dispatch reads it (no address, no contact). */
export interface CarriedJob {
  readonly deliveryId: Id<'Delivery'>;
  /** Picked up: the parcel is on board. */
  readonly pickedUp: boolean;
  /** An on-demand job (no customer window); scheduled jobs never stack. */
  readonly onDemand: boolean;
  readonly pickup: GeoPoint;
  readonly dropoff: GeoPoint;
  readonly temperature: Temperature;
}

/** Why a busy courier is a candidate, and their ETA to the new pickup. */
export type BusyKind = 'soon-free' | 'stacked';

export interface BusyCandidate {
  readonly kind: BusyKind;
  /** Seconds from now to the new pickup, the job the courier carries included. */
  readonly etaSeconds: number;
  /** Stacked: how much later the first drop-off is reached because of the second pickup. */
  readonly detourSeconds?: number;
  /** The delivery the courier carries now (the first, when more). */
  readonly withDeliveryId: Id<'Delivery'>;
  /** How many deliveries the courier carried when ranked, picked up or not. */
  readonly carrying: number;
  /**
   * How many of them dispatch still held as assigned (not yet collected) when ranked: any
   * change since (a new assignment, a pickup, a drop-off) makes the choice stale (Hassan H1).
   */
  readonly assigned?: number;
}

export interface SoonFreeSettings {
  readonly state: 'off' | 'shadow' | 'on';
  readonly withinMinutes: number;
}

export interface StackingSettings {
  readonly state: 'off' | 'shadow' | 'on';
  readonly maxOrders: number;
  readonly pickupRadiusMetres: number;
  readonly detourMaxMinutes: number;
  /** Minutes a second pickup at the same place adds (find, scan, load). */
  readonly pickupExtraMinutes: number;
}

/** Seconds between two points by the Market's estimate (straight line or road). */
export type Seconds = (from: GeoPoint, to: GeoPoint) => number;
/** Metres between two points in a straight line. */
export type Metres = (from: GeoPoint, to: GeoPoint) => number;

/**
 * Whether, and how, a courier who carries `jobs` may take a new job picked up at `pickup`:
 *
 * - soon free: exactly one job, picked up, its drop-off at most `withinMinutes` away; ETA = to
 *   the drop-off, plus the stop, plus from there to the new pickup.
 * - stacked: fewer than `maxOrders` jobs, each on-demand and not picked up, the new job
 *   on-demand too, its pickup within `pickupRadiusMetres` of theirs (one pickup place), and the
 *   first drop-off delayed by at most `detourMaxMinutes`; ETA = to the first pickup plus the hop.
 *
 * Stacking is tried first (it uses the trip the courier makes anyway). A feature `off` is never
 * used; `shadow` and `on` both answer (the caller decides whether to act).
 */
export function busyCandidate(input: {
  readonly position: GeoPoint;
  readonly jobs: readonly CarriedJob[];
  readonly pickup: GeoPoint;
  readonly newOnDemand: boolean;
  readonly soonFree: SoonFreeSettings;
  readonly stacking: StackingSettings;
  readonly serviceSeconds: number;
  readonly seconds: Seconds;
  readonly metres: Metres;
}): BusyCandidate | undefined {
  const { jobs, pickup, stacking, soonFree, seconds } = input;
  const first = jobs[0];
  if (first === undefined) return undefined;
  if (
    stacking.state !== 'off' &&
    input.newOnDemand &&
    jobs.length < stacking.maxOrders &&
    jobs.every((job) => job.onDemand && !job.pickedUp) &&
    jobs.every((job) => input.metres(job.pickup, pickup) <= stacking.pickupRadiusMetres)
  ) {
    const hop = seconds(first.pickup, pickup);
    const extra = stacking.pickupExtraMinutes * 60;
    // The first drop-off, reached via the new pickup instead of straight from the first.
    const detour = Math.max(
      0,
      hop + seconds(pickup, first.dropoff) + extra - seconds(first.pickup, first.dropoff),
    );
    if (detour <= stacking.detourMaxMinutes * 60) {
      return {
        kind: 'stacked',
        etaSeconds: Math.round(seconds(input.position, first.pickup) + hop),
        detourSeconds: Math.round(detour),
        withDeliveryId: first.deliveryId,
        carrying: jobs.length,
      };
    }
  }
  if (soonFree.state !== 'off' && jobs.length === 1 && first.pickedUp) {
    const toDropoff = seconds(input.position, first.dropoff);
    if (toDropoff <= soonFree.withinMinutes * 60) {
      return {
        kind: 'soon-free',
        etaSeconds: Math.round(toDropoff + input.serviceSeconds + seconds(first.dropoff, pickup)),
        withDeliveryId: first.deliveryId,
        carrying: jobs.length,
      };
    }
  }
  return undefined;
}

/** Whether a busy candidate's feature acts (`on`), rather than only being shown (`shadow`). */
export function busyActs(
  kind: BusyKind,
  settings: { readonly soonFree: SoonFreeSettings; readonly stacking: StackingSettings },
): boolean {
  return (kind === 'stacked' ? settings.stacking.state : settings.soonFree.state) === 'on';
}
