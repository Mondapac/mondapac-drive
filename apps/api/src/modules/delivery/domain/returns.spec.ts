import { money, Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AU, markets, ZZ } from '../../../../test/support/delivery-markets';
import type { DeliveryHistoryEntry } from './delivery';
import { DeliveryDomainError } from './errors';
import type { DeliveryQuote } from './pricing';
import { checkReturn, NO_RETURNS, withReturnFee, type ReturnsSettings } from './returns';

const NOW = Temporal.Instant.from('2027-01-10T00:00:00Z');
const ORIGINAL = '0193f2c4-7a1b-7c3d-9e8f-a1b2c3d4e5f6' as Id<'Delivery'>;

function codeOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof DeliveryDomainError) return error.code;
    throw error;
  }
  return undefined;
}

function delivered(daysAgo: number, merchantId = 'm1') {
  const history: DeliveryHistoryEntry[] = [
    { type: 'delivered', status: 'DELIVERED', at: NOW.subtract({ hours: daysAgo * 24 }) },
  ];
  return { merchantId, status: 'DELIVERED' as const, history, marketId: AU };
}

function quoteIn(currency: string): DeliveryQuote {
  const zero = money(0n, currency);
  return {
    vehicle: 'car',
    distanceMetres: 5000,
    distanceEstimated: false,
    breakdown: {
      base: money(1000n, currency),
      distance: zero,
      coldChain: zero,
      scheduledDiscount: zero,
      minimumFare: zero,
      peak: zero,
      weather: zero,
      holiday: zero,
    },
    total: money(1100n, currency),
    tax: money(100n, currency),
  };
}

describe.each([[AU], [ZZ]])('returns in %s', (marketId) => {
  const settings = markets.get(marketId);
  const returns = settings.returns as ReturnsSettings;

  it('takes a listed return type for a window, with its fee', () => {
    const terms = checkReturn(
      returns,
      { type: 'customer-return', rmaReference: 'RMA-1' },
      'scheduled',
      undefined,
      'm1',
      NOW,
    );
    expect(terms).toEqual({
      type: 'customer-return',
      rmaReference: 'RMA-1',
      fee: returns.types['customer-return']!.fee,
    });
    expect(terms.fee).toBeGreaterThan(0);
  });

  it('refuses a type that is off or unknown, an on-demand return, and returns when off', () => {
    expect(
      codeOf(() =>
        checkReturn(returns, { type: 'seller-recall' }, 'scheduled', undefined, 'm1', NOW),
      ),
    ).toBe('return.type-unknown');
    expect(
      codeOf(() => checkReturn(returns, { type: 'nope' }, 'scheduled', undefined, 'm1', NOW)),
    ).toBe('return.type-unknown');
    expect(
      codeOf(() => checkReturn(returns, { type: 'exchange' }, 'on_demand', undefined, 'm1', NOW)),
    ).toBe('return.window-required');
    expect(
      checkReturn(
        { ...returns, scheduledOnly: false },
        { type: 'exchange' },
        'on_demand',
        undefined,
        'm1',
        NOW,
      ).type,
    ).toBe('exchange');
    expect(
      codeOf(() =>
        checkReturn(NO_RETURNS, { type: 'exchange' }, 'scheduled', undefined, 'm1', NOW),
      ),
    ).toBe('return.off');
  });

  it("checks the original delivery: the merchant's own, delivered, not too long ago", () => {
    const request = { type: 'exchange', originalDeliveryId: ORIGINAL };
    const limit = returns.maxDaysAfterDelivery;
    expect(
      checkReturn(returns, request, 'scheduled', delivered(limit - 1), 'm1', NOW)
        .originalDeliveryId,
    ).toBe(ORIGINAL);
    expect(
      codeOf(() => checkReturn(returns, request, 'scheduled', delivered(limit + 1), 'm1', NOW)),
    ).toBe('return.too-late');
    // Another merchant's delivery answers like a missing one.
    expect(
      codeOf(() => checkReturn(returns, request, 'scheduled', delivered(1, 'm2'), 'm1', NOW)),
    ).toBe('return.original-not-found');
    expect(codeOf(() => checkReturn(returns, request, 'scheduled', null, 'm1', NOW))).toBe(
      'return.original-not-found',
    );
    expect(
      codeOf(() =>
        checkReturn(
          returns,
          request,
          'scheduled',
          { ...delivered(1), status: 'PICKED_UP' },
          'm1',
          NOW,
        ),
      ),
    ).toBe('return.original-not-delivered');
  });

  it('adds the fee to the quote the way the rate card states prices', () => {
    const quote = quoteIn(settings.currency);
    const fee = returns.types['customer-return']!.fee;
    const priced = withReturnFee(quote, fee, settings);
    const rate = BigInt(settings.taxRateBps);
    const feeTax = settings.pricesIncludeTax
      ? (BigInt(fee) * rate + (10_000n + rate) / 2n) / (10_000n + rate)
      : (BigInt(fee) * rate + 5_000n) / 10_000n;
    expect(priced.breakdown.returnFee).toEqual(money(BigInt(fee), settings.currency));
    expect(priced.tax.amount).toBe(quote.tax.amount + feeTax);
    expect(priced.total.amount).toBe(
      quote.total.amount + BigInt(fee) + (settings.pricesIncludeTax ? 0n : feeTax),
    );
    // Money stays integer minor units in the Market's currency.
    expect(priced.total.currency).toBe(settings.currency);
    expect(withReturnFee(quote, 0, settings)).toBe(quote);
  });
});
