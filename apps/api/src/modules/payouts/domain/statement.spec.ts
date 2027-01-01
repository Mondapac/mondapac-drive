import { money, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, payoutMarkets, ZZ } from '../../../../test/support/payouts-markets';
import {
  adjustmentEntry,
  earningEntry,
  instantDebitEntries,
  payoutEntry,
  reversalOf,
  tipEntry,
} from './ledger';
import { statementPeriod, statementTotals, statementView } from './statement';

// Statements for tax returns (handoff 97): the period (ISO week, the Market's tax year) and the
// totals of a ledger, on AU (AUD, tax year from July) and ZZ (JPY, tax year from April).

describe.each([
  ['AU', AU, 7],
  ['ZZ', ZZ, 4],
] as const)('statements in %s', (_, id, startMonth) => {
  const settings = payoutMarkets.get(id);
  const { currency, timezone } = settings;
  const minor = (value: number) => money(BigInt(value), currency);
  const at = Temporal.Instant.from('2031-01-07T03:00:00Z');
  let n = 0;
  const entryId = () =>
    `018f0000-0000-7000-8000-${String((n += 1)).padStart(12, '0')}` as Id<'LedgerEntry'>;
  const base = () => ({ id: entryId(), courierId: 'c-1', occurredAt: at, recordedAt: at });

  it('reads the tax year start month from the Market', () => {
    expect(settings.statements.taxYearStartMonth).toBe(startMonth);
  });

  it('spans the ISO week from Monday, in local days', () => {
    const week = statementPeriod(
      'week',
      Temporal.PlainDate.from('2031-01-08'),
      timezone,
      startMonth,
    );
    expect(week.firstDay.toString()).toBe('2031-01-06');
    expect(week.endDay.toString()).toBe('2031-01-13');
    expect(week.from).toEqual(
      Temporal.PlainDate.from('2031-01-06').toZonedDateTime({ timeZone: timezone }).toInstant(),
    );
  });

  it('spans the tax year that holds the day', () => {
    const before = statementPeriod(
      'year',
      Temporal.PlainDate.from('2031-01-08'),
      timezone,
      startMonth,
    );
    expect(before.firstDay.toString()).toBe(`2030-${String(startMonth).padStart(2, '0')}-01`);
    expect(before.endDay.toString()).toBe(`2031-${String(startMonth).padStart(2, '0')}-01`);
    const on = statementPeriod(
      'year',
      Temporal.PlainDate.from({ year: 2031, month: startMonth, day: 1 }),
      timezone,
      startMonth,
    );
    expect(on.firstDay.year).toBe(2031);
    expect(() =>
      statementPeriod('year', Temporal.PlainDate.from('2031-01-08'), timezone, 13),
    ).toThrow();
  });

  it('totals pay, tax, fees and payouts apart, each in its own line', () => {
    const earning = earningEntry({
      ...base(),
      deliveryId: 'd-1',
      amount: minor(2000),
      tax: minor(200),
    });
    const second = earningEntry({
      ...base(),
      deliveryId: 'd-2',
      amount: minor(1000),
      tax: minor(100),
    });
    const tip = tipEntry({ ...base(), deliveryId: 'd-1', amount: minor(500), tax: minor(0) });
    const bonus = adjustmentEntry({
      ...base(),
      key: 'bonus-0001',
      amount: minor(300),
      tax: minor(30),
      reason: 'bonus',
    });
    const reversed = reversalOf(second, {
      id: entryId(),
      reference: 'reversal:d-2',
      reason: 'delivery-reversed',
      occurredAt: at,
      recordedAt: at,
    });
    const run = payoutEntry({
      ...base(),
      payoutLineId: 'line-1',
      paid: { amount: minor(1000), tax: minor(100), total: minor(1100) },
    });
    const instant = instantDebitEntries({
      ids: [entryId(), entryId()],
      courierId: 'c-1',
      instantPayoutId: 'cash-1',
      net: { amount: minor(900), tax: minor(90) },
      fee: minor(50),
      occurredAt: at,
      recordedAt: at,
    });
    const feeBack = reversalOf(instant[1]!, {
      id: entryId(),
      reference: `reversal:${instant[1]!.id}`,
      reason: 'instant-fee-refund',
      occurredAt: at,
      recordedAt: at,
    });

    const totals = statementTotals(
      [earning, second, tip, bonus, reversed, run, ...instant, feeBack],
      currency,
    );

    expect(totals).toEqual({
      deliveryPay: minor(3000),
      tips: minor(500),
      adjustments: minor(300),
      reversed: minor(-1000),
      gross: minor(2800),
      tax: minor(230),
      fees: minor(0),
      paidOut: minor(-2090),
    });
  });

  it('shows an employee deliveries and tips, never pay', () => {
    expect(statementView('employee')).toBe('employee');
    expect(statementView('contractor')).toBe('contractor');
  });
});
