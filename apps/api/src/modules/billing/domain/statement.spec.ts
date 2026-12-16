import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, billingMarkets, ZZ } from '../../../../test/support/billing-markets';
import { BillingDomainError } from './errors';
import type { FeeLine } from './fee-lines';
import { periodBounds } from './periods';
import {
  assertDraft,
  assertPeriodEnded,
  assertVersion,
  issued,
  lineDifference,
  newDraft,
  reconcile,
  refreshed,
  statementTotals,
} from './statement';

const at = Temporal.Instant.from('2026-11-02T00:00:00Z');

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof BillingDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('statements in market %s', (marketId) => {
  const settings = billingMarkets.get(marketId);
  const line = (n: number, over: Partial<FeeLine> = {}): FeeLine => ({
    id: `line-${n}`,
    merchantId: 'm1',
    deliveryId: `d-${n}`,
    kind: 'delivery-fee',
    sourceId: `e-${n}`,
    amount: 1150n,
    tax: 105n,
    currency: settings.currency,
    checkoutFee: null,
    deliveryNumber: n,
    externalReference: `ref-${n}`,
    sellerName: 'Halal Butcher',
    occurredAt: at,
    statementId: null,
    capped: false,
    createdAt: at,
    ...over,
  });

  describe('totals', () => {
    it('lists every kind, gross as the sum of amounts and net as gross less tax', () => {
      const totals = statementTotals([
        { kind: 'delivery-fee', count: 3, gross: 3450n, tax: 315n, capped: 0 },
        { kind: 'credit', count: 2, gross: -700n, tax: -64n, capped: 1 },
      ]);
      expect(totals.gstLines.map((l) => l.kind)).toEqual([
        'delivery-fee',
        'cancellation-fee',
        'credit',
        'waiting-fee',
      ]);
      expect(totals.gstLines[0]).toEqual({
        kind: 'delivery-fee',
        count: 3,
        net: 3135n,
        tax: 315n,
        gross: 3450n,
      });
      expect(totals.gstLines[1]).toEqual({
        kind: 'cancellation-fee',
        count: 0,
        net: 0n,
        tax: 0n,
        gross: 0n,
      });
      expect(totals).toMatchObject({ lineCount: 5, gross: 2750n, tax: 251n, net: 2499n });
      expect(totals.credits).toEqual({ count: 2, total: -700n, capped: 1 });
    });

    it('is zero for no line', () => {
      expect(statementTotals([])).toMatchObject({ lineCount: 0, gross: 0n, tax: 0n, net: 0n });
    });

    it('labels the tax by the Market', () => {
      expect(settings.taxLabel).toBe(marketId === AU ? 'GST' : 'VAT');
    });
  });

  describe('reconciliation', () => {
    it('sums the reported checkout fees and compares them with the fees', () => {
      const reported = [
        line(1, { checkoutFee: 1150n }),
        line(2, { checkoutFee: 1000n }),
        line(3, { checkoutFee: 1300n }),
      ];
      const result = reconcile(reported, 5);
      expect(result).toMatchObject({
        checkoutTotal: 3450n,
        reportedCount: 3,
        unreportedCount: 2,
        difference: 0n,
        mismatchCount: 2,
      });
      expect(result.mismatches.map((l) => l.id)).toEqual(['line-2', 'line-3']);
      expect(lineDifference(reported[1]!)).toBe(-150n);
      expect(lineDifference(reported[2]!)).toBe(150n);
    });

    it('cuts the mismatches at the limit but counts them all', () => {
      const reported = [1, 2, 3, 4].map((n) => line(n, { checkoutFee: 0n }));
      const result = reconcile(reported, 4, 2);
      expect(result.mismatches).toHaveLength(2);
      expect(result.mismatchCount).toBe(4);
      expect(result.difference).toBe(-4600n);
    });

    it('has no difference line for an unreported fee', () => {
      expect(lineDifference(line(1))).toBeNull();
      expect(reconcile([], 3)).toMatchObject({
        reportedCount: 0,
        unreportedCount: 3,
        difference: 0n,
      });
    });
  });

  describe('the life of a statement', () => {
    const bounds = periodBounds('week', Temporal.PlainDate.from('2026-11-02'));
    const totals = statementTotals([
      { kind: 'delivery-fee', count: 1, gross: 1150n, tax: 105n, capped: 0 },
    ]);
    const draft = newDraft({
      id: 's1',
      merchantId: 'm1',
      bounds,
      currency: settings.currency,
      totals,
      checkout: { checkoutTotal: 0n, reportedCount: 0 },
      preparedBy: 'a1',
      preparedAt: at,
    });

    it('starts as a draft of the period, in the Market currency', () => {
      expect(draft).toMatchObject({
        status: 'draft',
        version: 1,
        currency: settings.currency,
        periodStart: bounds.start,
        periodEnd: bounds.end,
        gross: 1150n,
        net: 1045n,
      });
    });

    it('a refresh takes a new version and the new totals', () => {
      const again = refreshed(
        draft,
        statementTotals([]),
        { checkoutTotal: 0n, reportedCount: 0 },
        'a2',
        at,
      );
      expect(again).toMatchObject({ version: 2, gross: 0n, preparedBy: 'a2' });
    });

    it('an issue fixes it: status, who, when, a new version', () => {
      const done = issued(draft, totals, { checkoutTotal: 0n, reportedCount: 0 }, 'a3', at);
      expect(done).toMatchObject({
        status: 'issued',
        issuedBy: 'a3',
        version: 2,
        preparedBy: 'a1',
      });
      expect(done.issuedAt).toEqual(at);
    });

    it('refuses to change or issue an issued statement', () => {
      const done = issued(draft, totals, { checkoutTotal: 0n, reportedCount: 0 }, 'a3', at);
      expect(refusal(() => assertDraft(done))).toBe('statement.already-issued');
      expect(
        refusal(() => refreshed(done, totals, { checkoutTotal: 0n, reportedCount: 0 }, 'a', at)),
      ).toBe('statement.already-issued');
    });

    it('refuses a stale version and an open period', () => {
      expect(refusal(() => assertVersion(draft, 1))).toBeUndefined();
      expect(refusal(() => assertVersion(draft, 2))).toBe('statement.version-conflict');
      expect(refusal(() => assertPeriodEnded(false))).toBe('statement.period-open');
      expect(refusal(() => assertPeriodEnded(true))).toBeUndefined();
    });
  });
});
