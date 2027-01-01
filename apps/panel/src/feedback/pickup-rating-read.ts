import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import type { Scorecard, ScorePeriod } from '../sellers/scorecard.ts';
import { summaryDaysOf, withPickupRatings } from './pickup-rating.ts';
import { FEEDBACK_KEYS, type RatingSummary } from './types.ts';

/**
 * The scorecard with the couriers' pickup ratings. Without `feedback.feedback.view`, for last
 * week, or when the read fails, the column stays empty and the scorecard still shows.
 */
export async function scorecardWithRatings(
  card: Scorecard,
  period: ScorePeriod,
  keys: ReadonlySet<string>,
): Promise<Scorecard> {
  const days = summaryDaysOf(period);
  if (days === null || !keys.has(FEEDBACK_KEYS.view)) return card;
  const read = await serverGet<RatingSummary>(`feedback/admin/summary?days=${days}`, {
    timeoutMs: 2500,
  });
  if (read.kind !== 'ok') return card;
  return { ...card, scores: withPickupRatings(card.scores, read.body.sellers) };
}
