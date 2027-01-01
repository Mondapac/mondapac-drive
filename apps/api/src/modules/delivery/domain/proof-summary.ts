import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { DeliveryState } from './delivery';

/**
 * How a delivered delivery was proved, as the merchant may know it (package 109): the method
 * (the recipient's PIN or a photo; null when neither was asked), when, at which attempt, and the
 * temperature read at the door for cold goods. Never the PIN, the photo or its reference.
 */
export interface ProofSummary {
  readonly method: 'pin' | 'photo' | null;
  readonly deliveredAt: Temporal.Instant;
  readonly attempt: number;
  readonly temperatureCelsius: number | null;
}

/** The proof of the delivery's last `delivered` step; null while it has none. */
export function proofSummaryOf(
  delivery: Pick<DeliveryState, 'history' | 'attempt'>,
): ProofSummary | null {
  for (let i = delivery.history.length - 1; i >= 0; i -= 1) {
    const entry = delivery.history[i]!;
    if (entry.type === 'delivered') {
      return {
        method: entry.proof?.kind ?? null,
        deliveredAt: entry.at,
        attempt: delivery.attempt,
        temperatureCelsius: entry.temperatureCelsius ?? null,
      };
    }
  }
  return null;
}

/** The summary on the wire: the instant as ISO 8601. */
export function proofSummaryBody(proof: ProofSummary) {
  return {
    method: proof.method,
    deliveredAt: proof.deliveredAt.toString(),
    attempt: proof.attempt,
    temperatureCelsius: proof.temperatureCelsius,
  };
}
