import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, billingMarkets, ZZ } from '../../../../test/support/billing-markets';
import { BillingDomainError } from './errors';
import { periodBounds, periodEnded, periodEndInstant } from './periods';

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof BillingDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('statement periods in market %s', (marketId) => {
  const { timezone } = billingMarkets.get(marketId);
  const monday = Temporal.PlainDate.from('2026-11-02');
  const first = Temporal.PlainDate.from('2026-11-01');

  it('a week starts on a Monday and ends the next Monday', () => {
    const week = periodBounds('week', monday);
    expect(week.end.toString()).toBe('2026-11-09');
    expect(refusal(() => periodBounds('week', Temporal.PlainDate.from('2026-11-03')))).toBe(
      'statement.bad-period',
    );
  });

  it('a month starts on the 1st and ends on the 1st of the next month', () => {
    expect(periodBounds('month', first).end.toString()).toBe('2026-12-01');
    expect(periodBounds('month', Temporal.PlainDate.from('2026-12-01')).end.toString()).toBe(
      '2027-01-01',
    );
    expect(refusal(() => periodBounds('month', Temporal.PlainDate.from('2026-11-02')))).toBe(
      'statement.bad-period',
    );
  });

  it('ends at 00:00 of the next period in the Market zone', () => {
    const week = periodBounds('week', monday);
    const end = periodEndInstant(week, timezone);
    expect(end.toZonedDateTimeISO(timezone).toPlainDate().toString()).toBe('2026-11-09');
    expect(end.toZonedDateTimeISO(timezone).hour).toBe(0);
  });

  it('is over from its end instant, and open one instant before', () => {
    const week = periodBounds('week', monday);
    const end = periodEndInstant(week, timezone);
    expect(periodEnded(week, timezone, end.subtract({ nanoseconds: 1 }))).toBe(false);
    expect(periodEnded(week, timezone, end)).toBe(true);
  });
});
