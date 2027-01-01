import type { Temporal } from '@mondapac-drive/shared-kernel';
import type { QuoteTerms } from './market-settings';
import type { DeliveryMode } from './schedule';

/**
 * What a quote tells the merchant beside its price (package 109): until when to book on it, and
 * for an on-demand delivery how many minutes to the pickup and to the drop-off. The ETAs are the
 * Market's estimate from its settings and the quoted distance, not a promise; a scheduled
 * delivery has none (its window is the promise).
 */
export interface QuoteOutlook {
  /** Quote again after this. Drive holds no price: `expectedTotal` guards the booking. */
  readonly expiresAt: Temporal.Instant;
  readonly pickupEtaMinutes: number | null;
  readonly dropoffEtaMinutes: number | null;
}

/** The outlook of a quote made at `now` over `distanceMetres`, by the Market's terms. */
export function quoteOutlook(
  terms: QuoteTerms,
  mode: DeliveryMode,
  distanceMetres: number,
  now: Temporal.Instant,
): QuoteOutlook {
  const expiresAt = now.add({ minutes: terms.validMinutes });
  if (mode !== 'on_demand') {
    return { expiresAt, pickupEtaMinutes: null, dropoffEtaMinutes: null };
  }
  const metresPerMinute = (terms.averageSpeedKmh * 1000) / 60;
  const driveMinutes = Math.ceil(Math.max(0, distanceMetres) / metresPerMinute);
  return {
    expiresAt,
    pickupEtaMinutes: terms.pickupEtaMinutes,
    dropoffEtaMinutes: terms.pickupEtaMinutes + driveMinutes + terms.dropoffStopMinutes,
  };
}
