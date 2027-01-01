import { describe, expect, it } from 'vitest';
import type { SellerScore } from '../sellers/scorecard.ts';
import { summaryDaysOf, withPickupRatings } from './pickup-rating.ts';
import { feedbackApiPath, feedbackHref, parseFeedbackQuery } from './query.ts';

describe('feedback URL (package 95)', () => {
  it('opens the review list of open low scores by default', () => {
    const query = parseFeedbackQuery({});
    expect(query.tab).toBe('review');
    expect(feedbackApiPath(query)).toBe('feedback/admin/ratings?review=open&take=25');
  });

  it('keeps known filters only', () => {
    const query = parseFeedbackQuery({
      tab: 'ratings',
      target: 'pickup',
      maxScore: '9',
      courier: 'a&b',
      days: '30',
      skip: '25',
    });
    expect(feedbackApiPath(query)).toBe(
      'feedback/admin/ratings?target=pickup&days=30&skip=25&take=25',
    );
    expect(feedbackHref(query)).toBe('/feedback?tab=ratings&target=pickup&days=30&skip=25');
  });

  it('lists open problems and waiting requests first, or every one', () => {
    expect(feedbackApiPath(parseFeedbackQuery({ tab: 'problems' }))).toBe(
      'feedback/admin/problems?status=open&take=25',
    );
    expect(feedbackApiPath(parseFeedbackQuery({ tab: 'requests', status: 'all' }))).toBe(
      'feedback/admin/requests?take=25',
    );
    expect(feedbackApiPath(parseFeedbackQuery({ tab: 'summary', days: '365' }))).toBe(
      'feedback/admin/summary?days=30',
    );
  });
});

describe('scorecard pickup rating', () => {
  it('merges by seller key and leaves a seller without ratings empty', () => {
    const scores = [
      { sellerKey: 'grill house', pickupRating: null },
      { sellerKey: 'bakery', pickupRating: null },
    ] as unknown as SellerScore[];
    const merged = withPickupRatings(scores, [
      {
        sellerKey: 'grill house',
        sellerName: 'Grill House',
        count: 3,
        average: 3.7,
        distribution: [0, 0, 1, 2, 0],
      },
    ]);
    expect(merged.map((score) => score.pickupRating)).toEqual([3.7, null]);
  });

  it('has no summary period for last week', () => {
    expect(['week', '30', '90', 'last-week'].map((p) => summaryDaysOf(p as 'week'))).toEqual([
      7,
      30,
      90,
      null,
    ]);
  });
});
