import type { CallContext, GeoPoint } from '@mondapac-drive/shared-kernel';
import type { RankedCandidate } from '../domain/matching';
import type { ScoredCandidate } from '../domain/smart-dispatch';

// Courier safety in automatic dispatch (package 91): an unsafe zone over a job's stops holds the
// job for a dispatcher (no offers), and a courier who asked not to be sent to one of its stops is
// offered it last (or never; the Market's setting). It never changes a courier's score, ranking
// or pay, and a dispatcher's own assignment never asks it (a manual decision always wins).

export interface JobSafety {
  readonly held: boolean;
  readonly avoiders: readonly string[];
  readonly avoidMode: 'last' | 'exclude';
}

/** Safety's read of a job (safety's `ReadDispatchSafety`), read before the unit opens. */
export interface CourierSafetyRules {
  forJob(
    context: CallContext,
    input: { readonly serviceAreaCode: string; readonly points: readonly GeoPoint[] },
  ): Promise<JobSafety>;
}
export const COURIER_SAFETY_RULES = Symbol('CourierSafetyRules');

/** No rule: nothing held, nobody avoids (safety unread or unavailable). */
export const NO_SAFETY: JobSafety = Object.freeze({ held: false, avoiders: [], avoidMode: 'last' });

/** The candidates with the avoiders moved to the end (last) or left out (exclude), order kept. */
export function withAvoiders<C extends RankedCandidate | ScoredCandidate>(
  candidates: readonly C[],
  safety: JobSafety,
): C[] {
  if (safety.avoiders.length === 0) return [...candidates];
  const avoiding = new Set(safety.avoiders);
  const others = candidates.filter((candidate) => !avoiding.has(candidate.courierId));
  if (safety.avoidMode === 'exclude') return others;
  return [...others, ...candidates.filter((candidate) => avoiding.has(candidate.courierId))];
}
