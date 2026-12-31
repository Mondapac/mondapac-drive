// What the delay watch and the rescue tool answer (package 96), and how the panel words it.

import type { Vehicle } from '../../ops/types.ts';

export type DelayState = 'at-risk' | 'late';
export type DelayPhase = 'awaiting-courier' | 'to-pickup' | 'to-dropoff';

export interface DelayItem {
  readonly deliveryId: string;
  readonly state: DelayState;
  readonly phase: DelayPhase;
  readonly dueAt: string;
  readonly predictedAt: string | null;
  /** Predicted minus due, rounded; negative is minutes to spare. */
  readonly lateMinutes: number | null;
  readonly courierId: string | null;
  readonly temperature: 'ambient' | 'chilled' | 'frozen';
  readonly coldPriority: boolean;
  readonly since: string;
  readonly notified: { readonly recipient: boolean; readonly merchant: boolean };
  /** False after pickup: the parcel is with the courier. */
  readonly rescuable: boolean;
  readonly shadowRescue: {
    readonly courierId: string;
    readonly gainMinutes: number;
    readonly at: string;
  } | null;
  readonly lastRescue: {
    readonly courierId: string;
    readonly at: string;
    readonly method: 'manual' | 'automatic';
  } | null;
}

export interface EtaWatch {
  readonly settings: {
    readonly state: 'on' | 'off';
    readonly autoRescue: 'off' | 'shadow' | 'on';
    readonly intervalSeconds: number;
    /** `dispatch.etaWatch.aiExplanation`. */
    readonly aiExplanation: boolean;
  };
  readonly checkedAt: string | null;
  readonly counts: { readonly atRisk: number; readonly late: number };
  /** The API's order: cold priority first, then late, then most late. */
  readonly items: readonly DelayItem[];
}

export interface RescueCandidate {
  readonly courierId: string;
  readonly vehicle: Vehicle;
  readonly coldBox: boolean;
  /** To the drop-off by way of the pickup. */
  readonly etaSeconds: number;
  /** To the pickup. */
  readonly distanceMetres: number;
  /** Against the current courier; null without one. */
  readonly gainMinutes: number | null;
}

export interface RescueOptions {
  readonly deliveryId: string;
  readonly rescuable: boolean;
  readonly reason: 'collected' | 'not-open' | null;
  readonly current: { readonly courierId: string | null; readonly etaSeconds: number | null };
  /** Best first, at most five. */
  readonly candidates: readonly RescueCandidate[];
  readonly suggestedCourierId: string | null;
}

export type Lateness =
  | { readonly key: 'late' | 'spare'; readonly minutes: number }
  | { readonly key: 'on-time' | 'no-estimate' };

export function latenessOf(lateMinutes: number | null): Lateness {
  if (lateMinutes === null) return { key: 'no-estimate' };
  if (lateMinutes > 0) return { key: 'late', minutes: lateMinutes };
  if (lateMinutes < 0) return { key: 'spare', minutes: -lateMinutes };
  return { key: 'on-time' };
}

/** A travel time in whole minutes, never "0 min" for a courier who still has to travel. */
export function etaMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}

/** The choice a freshly read list starts on: the API's suggestion, if it is in the list. */
export function preselected(options: RescueOptions): string | null {
  const id = options.suggestedCourierId;
  return options.candidates.some((candidate) => candidate.courierId === id) ? id : null;
}
