import { money, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, payoutMarkets, ZZ } from '../../../../test/support/payouts-markets';
import {
  debitsGivenBack,
  instantFeeOf,
  instantPaidOut,
  instantRefused,
  instantReturned,
  instantTransferred,
  MAX_INSTANT_ATTEMPTS,
  quoteInstant,
  refusalOfRequest,
  requestedInstantPayout,
  splitNet,
  withinHours,
  type InstantContext,
} from './instant-payout';

// Cash out now (handoff 97): the fee, the limits, the hours and a cash-out's life, on the real
// AU file (AUD, 06:00-22:00 Brisbane, off by default) and the synthetic ZZ market (JPY, no minor
// unit, hours across midnight, on).

const markets = [
  { code: 'AU', id: AU },
  // ZZ's hours run 22:00 to 06:00, across midnight.
  { code: 'ZZ', id: ZZ },
] as const;

describe.each(markets)('cash out now in $code', ({ id }) => {
  const settings = payoutMarkets.get(id);
  const { currency, timezone } = settings;
  const on = { ...settings.instant, state: 'on' as const };
  const minor = (value: number | bigint) => money(BigInt(value), currency);
  // A local instant inside the hours (whatever they are) and one outside.
  const localAt = (hhmm: string) =>
    Temporal.PlainDate.from('2031-01-07')
      .toZonedDateTime({ timeZone: timezone, plainTime: Temporal.PlainTime.from(hhmm) })
      .toInstant();
  const inside = localAt(on.hours.from);
  const outside = localAt(
    Temporal.PlainTime.from(on.hours.from).subtract({ minutes: 1 }).toString().slice(0, 5),
  );
  const context = (change: Partial<InstantContext> = {}): InstantContext => ({
    settings: on,
    timezone,
    currency,
    now: inside,
    settled: minor(on.maximum * 2),
    usage: { count: 0, gross: minor(0) },
    runPending: false,
    ...change,
  });

  it('charges the fixed part plus basis points, rounded half up, at least the minimum fee', () => {
    const gross = minor(on.minimum * 3);
    const share = (BigInt(on.minimum * 3) * BigInt(on.feeBps) + 5000n) / 10000n;
    const expected = BigInt(on.feeFixed) + share;
    expect(instantFeeOf(on, gross)).toEqual(
      minor(expected > BigInt(on.feeMinimum) ? expected : BigInt(on.feeMinimum)),
    );
    expect(instantFeeOf({ ...on, feeFixed: 0, feeBps: 0, feeMinimum: 7 }, gross)).toEqual(minor(7));
  });

  it('is open only in its local hours, across midnight too, and all day for equal times', () => {
    expect(withinHours(on.hours, timezone, inside)).toBe(true);
    expect(withinHours(on.hours, timezone, outside)).toBe(false);
    expect(withinHours({ from: '00:00', to: '00:00' }, timezone, outside)).toBe(true);
    expect(withinHours({ from: '22:00', to: '06:00' }, timezone, localAt('23:30'))).toBe(true);
    expect(withinHours({ from: '22:00', to: '06:00' }, timezone, localAt('05:59'))).toBe(true);
    expect(withinHours({ from: '22:00', to: '06:00' }, timezone, localAt('06:00'))).toBe(false);
  });

  it('quotes the most that can go now: settled money, the per-cash-out maximum and today’s room', () => {
    const full = quoteInstant(context());
    expect(full.refusal).toBeUndefined();
    expect(full.available).toEqual(minor(on.maximum));
    expect(full.fee).toEqual(instantFeeOf(on, minor(on.maximum)));
    expect(full.net.amount).toBe(BigInt(on.maximum) - full.fee.amount);

    const little = quoteInstant(context({ settled: minor(on.minimum + 1) }));
    expect(little.available).toEqual(minor(on.minimum + 1));

    const used = quoteInstant(
      context({ usage: { count: 1, gross: minor(on.dailyCap - on.minimum) } }),
    );
    expect(used.available).toEqual(minor(on.minimum));
    expect(used.remainingCount).toBe(on.perDay - 1);
  });

  it.each([
    ['off', { settings: { ...on, state: 'off' as const } }, 'off'],
    ['shadow', { settings: { ...on, state: 'shadow' as const } }, 'shadow'],
    ['an employee', { holdReason: 'paid-by-payroll' as const }, 'not-eligible'],
    ['no account', { holdReason: 'no-payout-account' as const }, 'not-eligible'],
    ['outside the hours', { now: outside }, 'closed-hours'],
    ['a run between its cutoff and its opening', { runPending: true }, 'run-in-progress'],
    ['too little settled', { settled: minor(on.minimum - 1) }, 'below-minimum'],
    ['nothing settled', { settled: minor(-500) }, 'below-minimum'],
  ])('refuses %s', (_, change, refusal) => {
    expect(quoteInstant(context(change)).refusal).toBe(refusal);
  });

  it('refuses past the daily count and the daily cap', () => {
    expect(quoteInstant(context({ usage: { count: on.perDay, gross: minor(0) } })).refusal).toBe(
      'daily-count',
    );
    expect(quoteInstant(context({ usage: { count: 1, gross: minor(on.dailyCap) } })).refusal).toBe(
      'daily-cap',
    );
  });

  it('checks the amount asked against every limit', () => {
    const ctx = context({ settled: minor(on.maximum) });
    expect(refusalOfRequest(ctx, minor(on.minimum))).toBeUndefined();
    expect(refusalOfRequest(ctx, minor(on.minimum - 1))).toBe('below-minimum');
    expect(refusalOfRequest(ctx, minor(0))).toBe('below-minimum');
    expect(refusalOfRequest(context(), minor(on.maximum + 1))).toBe('above-maximum');
    expect(refusalOfRequest(context({ settled: minor(on.minimum) }), minor(on.minimum + 1))).toBe(
      'over-available',
    );
    expect(
      refusalOfRequest(
        context({ usage: { count: 1, gross: minor(on.dailyCap - on.minimum) } }),
        minor(on.minimum + 1),
      ),
    ).toBe('daily-cap');
    expect(
      refusalOfRequest(context({ settings: { ...on, feeMinimum: on.minimum } }), minor(on.minimum)),
    ).toBe('fee-too-high');
    expect(() => refusalOfRequest(ctx, money(1000n, currency === 'AUD' ? 'JPY' : 'AUD'))).toThrow(
      'Market currency',
    );
  });

  it('splits what reaches the card into pay and tax in the balance’s shares', () => {
    const balance = { amount: minor(10000), tax: minor(1000), total: minor(11000) };
    expect(splitNet(minor(5500), balance)).toEqual({ amount: minor(5000), tax: minor(500) });
    const untaxed = { amount: minor(10000), tax: minor(0), total: minor(10000) };
    expect(splitNet(minor(5500), untaxed)).toEqual({ amount: minor(5500), tax: minor(0) });
  });

  describe('a cash-out’s life', () => {
    const at = Temporal.Instant.from('2031-01-07T00:00:00Z');
    const requested = requestedInstantPayout({
      id: '018f0000-0000-7000-8000-000000000001' as Id<'InstantPayout'>,
      courierId: 'c-1',
      key: 'tap-0001',
      sequence: 1,
      gross: minor(5000),
      fee: minor(100),
      netTax: minor(0),
      destination: 'acct_1',
      at,
    });

    it('is debited for the gross: the fee and the net', () => {
      expect(requested.net).toEqual(minor(4900));
      expect(requested.status).toBe('requested');
      expect(() => requestedInstantPayout({ ...requested, at, fee: minor(5000) })).toThrow();
    });

    it('is transferred, then paid out to the card', () => {
      const transferred = instantTransferred(requested, 'tr_1', at);
      const paid = instantPaidOut(transferred, 'po_1', at);
      expect(paid).toMatchObject({ status: 'paid', transferId: 'tr_1', providerPayoutId: 'po_1' });
      expect(debitsGivenBack(paid.status)).toBe('none');
      expect(() => instantPaidOut(requested, 'po_1', at)).toThrow('cannot change');
    });

    it('fails on a transfer refused for good, giving both debits back', () => {
      const failed = instantRefused(requested, { code: 'x', transient: false }, at);
      expect(failed.status).toBe('failed');
      expect(debitsGivenBack(failed.status)).toBe('both');
    });

    it('goes by the normal schedule when the card refuses, giving the fee back', () => {
      const transferred = instantTransferred(requested, 'tr_1', at);
      const standard = instantRefused(transferred, { code: 'x', transient: false }, at);
      expect(standard.status).toBe('standard');
      expect(debitsGivenBack(standard.status)).toBe('fee');
      const paid = instantPaidOut(transferred, 'po_1', at);
      expect(instantReturned(paid, 'po_other', at)).toBeUndefined();
      expect(instantReturned(paid, 'po_1', at)?.status).toBe('standard');
      expect(instantReturned(requested, 'po_1', at)).toBeUndefined();
    });

    it('retries transient refusals, then leaves it unresolved with its debits', () => {
      let current = requested;
      for (let attempt = 1; attempt < MAX_INSTANT_ATTEMPTS; attempt += 1) {
        current = instantRefused(current, { code: 'stripe.unreachable', transient: true }, at);
        expect(current.status).toBe('requested');
      }
      current = instantRefused(current, { code: 'stripe.unreachable', transient: true }, at);
      expect(current.status).toBe('unresolved');
      expect(debitsGivenBack(current.status)).toBe('none');
    });
  });
});
