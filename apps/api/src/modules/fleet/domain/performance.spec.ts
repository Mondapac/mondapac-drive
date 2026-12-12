import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  performanceOf,
  performanceWindow,
  rate,
  wholeSeconds,
  type PerformanceCounts,
} from './performance';

const NOW = Temporal.Instant.from('2026-12-12T06:00:00Z');

const counts = (overrides: Partial<PerformanceCounts> = {}): PerformanceCounts => ({
  offers: { sent: 10, accepted: 6, declined: 2, expired: 1 },
  delivered: 8,
  failed: 1,
  withPromise: 4,
  onTime: 3,
  avgPickupSeconds: 312.4,
  avgDropSeconds: 905.6,
  ...overrides,
});

describe('courier performance', () => {
  it('windows end now and start 7 or 30 days before', () => {
    expect(performanceWindow(7, NOW)).toEqual({
      days: 7,
      from: NOW.subtract({ hours: 168 }),
      to: NOW,
    });
    expect(performanceWindow(30, NOW).from).toEqual(NOW.subtract({ hours: 720 }));
  });

  it('rates acceptance over answered offers (withdrawn and unanswered ones do not count)', () => {
    const { from, to } = performanceWindow(7, NOW);
    const performance = performanceOf(7, from, to, counts());

    expect(performance.acceptanceRate).toBeCloseTo(6 / 9, 4);
    expect(performance.onTimeRate).toBe(0.75);
    expect(performance.avgPickupSeconds).toBe(312);
    expect(performance.avgDropSeconds).toBe(906);
    expect(performance).toMatchObject({ delivered: 8, failed: 1, days: 7 });
  });

  it('answers null where there is nothing to divide', () => {
    const { from, to } = performanceWindow(30, NOW);
    const performance = performanceOf(
      30,
      from,
      to,
      counts({
        offers: { sent: 0, accepted: 0, declined: 0, expired: 0 },
        delivered: 0,
        failed: 0,
        withPromise: 0,
        onTime: 0,
        avgPickupSeconds: null,
        avgDropSeconds: null,
      }),
    );

    expect(performance).toMatchObject({
      acceptanceRate: null,
      onTimeRate: null,
      avgPickupSeconds: null,
      avgDropSeconds: null,
    });
  });

  it('rounds rates to four decimals and means to whole seconds', () => {
    expect(rate(1, 3)).toBe(0.3333);
    expect(rate(0, 5)).toBe(0);
    expect(rate(1, 0)).toBeNull();
    expect(wholeSeconds(59.5)).toBe(60);
    expect(wholeSeconds(null)).toBeNull();
  });
});
