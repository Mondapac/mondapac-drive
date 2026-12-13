import { AU, billingMarkets, ZZ } from '../../../../test/support/billing-markets';
import { cancellationFee, creditLine, proportionalTax, shareOf } from './fee-lines';

describe.each([AU, ZZ])('fee lines in market %s', (marketId) => {
  const settings = billingMarkets.get(marketId);
  // A fee of 11.50 with 1.05 tax inside, in the Market's own currency.
  const fee = { total: 1150n, tax: 105n, currency: settings.currency };

  describe('the tax split', () => {
    it('keeps the tax in proportion to the part, rounded half up', () => {
      expect(proportionalTax(105n, 1150n, 1150n)).toBe(105n);
      expect(proportionalTax(105n, 1150n, 575n)).toBe(53n); // 52.5
      expect(proportionalTax(105n, 1150n, 100n)).toBe(9n); // 9.13
      expect(proportionalTax(105n, 1150n, 1n)).toBe(0n);
    });

    it('is zero when there is no fee to take a part of', () => {
      expect(proportionalTax(105n, 0n, 100n)).toBe(0n);
      expect(proportionalTax(105n, 1150n, 0n)).toBe(0n);
    });

    it('takes a share of an amount in basis points, half up', () => {
      expect(shareOf(1150n, 2500)).toBe(288n); // 287.5
      expect(shareOf(1150n, 5000)).toBe(575n);
      expect(shareOf(1150n, 10_000)).toBe(1150n);
      expect(shareOf(1150n, 0)).toBe(0n);
    });
  });

  describe('a cancellation fee', () => {
    it('follows the Market`s share for the status the delivery was cancelled from', () => {
      for (const [status, bps] of Object.entries(settings.cancellationFeeBps)) {
        const found = cancellationFee(settings, status, fee);
        if (bps === undefined || bps === 0) {
          expect(found).toBeUndefined();
        } else {
          expect(found?.amount).toBe(shareOf(fee.total, bps));
          expect(found?.tax).toBe(proportionalTax(fee.tax, fee.total, found!.amount));
        }
      }
    });

    it('costs nothing for a status the Market does not list', () => {
      expect(cancellationFee(settings, 'picked-up', fee)).toBeUndefined();
      expect(cancellationFee(settings, 'no-such-status', fee)).toBeUndefined();
    });

    it('is the share of the assigned and at-pickup statuses in this Market', () => {
      const expected: Record<string, [bigint, bigint] | undefined> = {
        AU: [288n, 26n],
        ZZ: [345n, 32n],
      };
      const assigned = cancellationFee(settings, 'assigned', fee);
      expect([assigned?.amount, assigned?.tax]).toEqual(expected[marketId]);
    });

    it('costs the other Market`s share of at-pickup, not this one`s', () => {
      const atPickup = cancellationFee(settings, 'at-pickup', fee);
      expect(atPickup?.amount).toBe(marketId === AU ? 575n : 690n);
    });
  });

  describe('a credit', () => {
    it('takes the requested amount, negative, with its share of the tax', () => {
      expect(creditLine(575n, fee, 0n)).toEqual({ amount: -575n, tax: -53n, capped: false });
    });

    it('never credits more than the fee leaves after earlier credits', () => {
      expect(creditLine(900n, fee, 500n)).toEqual({ amount: -650n, tax: -59n, capped: true });
      expect(creditLine(2000n, fee, 0n)).toEqual({ amount: -1150n, tax: -105n, capped: true });
    });

    it('records nothing when the fee is already credited in full', () => {
      expect(creditLine(100n, fee, 1150n)).toBeUndefined();
      expect(creditLine(100n, fee, 2000n)).toBeUndefined();
    });
  });
});
