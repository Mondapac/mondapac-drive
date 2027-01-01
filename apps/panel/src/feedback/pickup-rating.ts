import type { ScorePeriod, SellerScore } from '../sellers/scorecard.ts';
import type { RatingSummary } from './types.ts';

// The scorecard's pickup rating (package 101's column, filled by package 95): the couriers'
// average for each seller, merged by seller key.

/** The summary days that match a scorecard period; none for last week (the API counts back). */
export function summaryDaysOf(period: ScorePeriod): 7 | 30 | 90 | null {
  if (period === 'week') return 7;
  if (period === '30') return 30;
  if (period === '90') return 90;
  return null;
}

/** The scores with each seller's pickup rating; a seller without ratings keeps none. */
export function withPickupRatings(
  scores: readonly SellerScore[],
  sellers: RatingSummary['sellers'],
): readonly SellerScore[] {
  const average = new Map(sellers.map((seller) => [seller.sellerKey, seller.average]));
  return scores.map((score) => ({
    ...score,
    pickupRating: average.get(score.sellerKey) ?? score.pickupRating,
  }));
}
