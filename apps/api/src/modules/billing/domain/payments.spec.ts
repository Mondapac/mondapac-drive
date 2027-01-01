import { Temporal } from '@mondapac-drive/shared-kernel';
import { AU, ZZ } from '../../../../test/support/billing-markets';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { decided, withdrawn, type PaymentApproval } from './approval';
import {
  afterReport,
  afterTry,
  attemptKey,
  cancelled,
  paidByEarlierTry,
  refundable,
  reportsCurrentTry,
  sending,
  type Charge,
} from './charge';
import { BillingDomainError } from './errors';
import {
  effectiveHold,
  holdReasonOf,
  openAccount,
  reviewed,
  withTerms,
  type CreditPosition,
} from './payment-account';

const at = Temporal.Instant.from('2026-11-02T00:00:00Z');
const later = Temporal.Instant.from('2026-11-03T00:00:00Z');
const plus = (milliseconds: number) => at.add({ milliseconds });
const DAY = 86_400_000;
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

function refusal(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof BillingDomainError) return error.code;
    throw error;
  }
  return undefined;
}

describe.each([AU, ZZ])('payments in market %s', (marketId) => {
  const { defaultCurrency: currency, payments } = markets.get(marketId);
  const creditLimit = BigInt(payments.creditLimit);
  const terms = {
    terms: payments.defaultTerms,
    termsDays: payments.termsDays,
    creditLimit,
    autoCharge: payments.autoCharge === 'on',
    gateway: payments.gateways[0]!,
  };
  const account = openAccount({
    id: 'a1',
    merchantId: 'm1',
    currency,
    now: at,
    ...terms,
  });

  describe('payment account', () => {
    it('opens with the Market terms, no customer, no method and no hold', () => {
      expect(account).toMatchObject({
        ...terms,
        currency,
        customerRef: null,
        defaultMethodId: null,
        manualHold: 'none',
        ruleHold: null,
        held: false,
        heldSince: null,
        version: 1,
      });
    });

    it('refuses terms out of range', () => {
      for (const over of [{ termsDays: -1 }, { termsDays: 91 }, { creditLimit: -1n }]) {
        expect(refusal(() => withTerms(account, { ...terms, ...over }, later))).toBe(
          'payments.bad-terms',
        );
      }
    });

    it('drops the customer and default method only when the gateway changes', () => {
      const saved = { ...account, customerRef: 'cus_1', defaultMethodId: 'pm1' };

      expect(withTerms(saved, { ...terms, termsDays: 30 }, later)).toMatchObject({
        customerRef: 'cus_1',
        defaultMethodId: 'pm1',
        termsDays: 30,
        version: 2,
        updatedAt: later,
      });
      const other = terms.gateway === 'square' ? 'stripe' : 'square';
      expect(withTerms(saved, { ...terms, gateway: other }, later)).toMatchObject({
        gateway: other,
        customerRef: null,
        defaultMethodId: null,
      });
    });

    it.each([
      ['hold', null, 'off', true],
      ['release', 'overdue', 'on', false],
      ['none', 'overdue', 'on', true],
      ['none', 'overdue', 'shadow', false],
      ['none', 'overdue', 'off', false],
      ['none', null, 'on', false],
    ] as const)('effective hold: manual %s, rule %s, mode %s -> %s', (manual, rule, mode, held) => {
      expect(effectiveHold(manual, rule, mode)).toBe(held);
    });

    it('keeps when a hold started until it ends', () => {
      const first = reviewed(account, { rule: 'overdue' }, 'on', at);
      const second = reviewed(first, { rule: 'credit-limit' }, 'on', later);
      const released = reviewed(second, { manual: 'release', rule: 'credit-limit' }, 'on', later);

      expect(first).toMatchObject({ held: true, heldSince: at });
      expect(second).toMatchObject({ held: true, heldSince: at, ruleHold: 'credit-limit' });
      expect(released).toMatchObject({ held: false, heldSince: null, ruleHold: 'credit-limit' });
    });

    const position = (over: Partial<CreditPosition> = {}): CreditPosition => ({
      walletBalance: 0n,
      openFees: 0n,
      unpaid: 0n,
      oldestDue: null,
      failedCharge: false,
      ...over,
    });
    const reason = (kind: 'prepaid' | 'postpaid', over: Partial<CreditPosition>, now = at) =>
      holdReasonOf({ terms: kind, creditLimit }, position(over), payments.overdueGraceDays, now);

    it('holds postpaid after a charge failed for good', () => {
      expect(reason('postpaid', { failedCharge: true })).toBe('payment-failed');
    });

    it('holds postpaid overdue only past the Market grace', () => {
      const end = payments.overdueGraceDays * DAY;
      expect(reason('postpaid', { oldestDue: at }, plus(end))).toBeNull();
      expect(reason('postpaid', { oldestDue: at }, plus(end + 1))).toBe('overdue');
    });

    it('holds postpaid when unpaid plus open fees pass the limit', () => {
      expect(reason('postpaid', { unpaid: creditLimit })).toBeNull();
      expect(reason('postpaid', { unpaid: creditLimit, openFees: 1n })).toBe('credit-limit');
    });

    it('holds prepaid when wallet less open fees goes below minus the limit', () => {
      expect(reason('prepaid', { walletBalance: 100n, openFees: 100n + creditLimit })).toBeNull();
      expect(reason('prepaid', { walletBalance: 100n, openFees: 101n + creditLimit })).toBe(
        'credit-limit',
      );
      expect(reason('prepaid', { walletBalance: -creditLimit - 1n })).toBe('credit-limit');
    });
  });

  describe('charge', () => {
    const retryDays = payments.retryDays;
    const scheduled: Charge = {
      id: 'c1',
      accountId: 'a1',
      merchantId: 'm1',
      purpose: 'statement',
      statementId: 's1',
      amount: 1000n,
      currency,
      via: 'gateway',
      gateway: terms.gateway,
      methodId: 'pm1',
      status: 'scheduled',
      attempts: 0,
      nextAttemptAt: at,
      chargeRef: null,
      extraChargeRef: null,
      failureCode: null,
      refunded: 0n,
      requestedBy: 'system',
      reference: null,
      createdAt: at,
      updatedAt: at,
      settledAt: null,
      version: 1,
    };
    const claimed = sending(scheduled, at);
    const declined = {
      ok: true,
      value: { chargeRef: 'p1', status: 'failed', failureCode: 'x.declined' },
    } as const;

    it('keeps the attempt key until the gateway answers for good', () => {
      const open = afterTry(
        claimed,
        { ok: false, error: { code: 'x.down', transient: true } },
        retryDays,
        at,
      );

      expect(attemptKey(scheduled)).toBe('c1:1');
      expect(attemptKey(open)).toBe('c1:1');
      expect(attemptKey(afterTry(claimed, declined, retryDays, at))).toBe('c1:2');
    });

    it('is sent only while open and only through a gateway', () => {
      expect(claimed).toMatchObject({ status: 'sending', version: 2 });
      expect(sending(claimed, at).status).toBe('sending');
      expect(refusal(() => sending({ ...scheduled, status: 'succeeded' }, at))).toBe(
        'charge.not-open',
      );
      expect(refusal(() => sending({ ...scheduled, via: 'wallet' }, at))).toBe('charge.not-open');
    });

    it.each(['succeeded', 'processing'] as const)('records a %s answer', (status) => {
      const done = afterTry(
        claimed,
        { ok: true, value: { chargeRef: 'p1', status } },
        retryDays,
        later,
      );

      expect(done).toMatchObject({
        status,
        attempts: 1,
        chargeRef: 'p1',
        failureCode: null,
        nextAttemptAt: null,
        settledAt: status === 'succeeded' ? later : null,
      });
    });

    it('keeps a transient refusal in flight (never cancellable), same key, without counting it', () => {
      const open = afterTry(
        claimed,
        { ok: false, error: { code: 'x.down', transient: true } },
        retryDays,
        at,
      );

      expect(open).toMatchObject({ status: 'sending', attempts: 0, failureCode: 'x.down' });
      expect(open.nextAttemptAt).toEqual(plus(15 * 60_000));
      expect(attemptKey(open)).toBe(attemptKey(claimed));
      expect(refusal(() => cancelled(open, at))).toBe('charge.not-cancellable');
      // The stuck try is claimed again with the same key.
      expect(attemptKey(sending(open, later))).toBe(attemptKey(claimed));
    });

    it('applies a report only to the current try (Hassan H2)', () => {
      // In flight: try 1.
      expect(reportsCurrentTry(claimed, { attempt: 1, chargeRef: 'pi_1' })).toBe(true);
      expect(reportsCurrentTry(claimed, { attempt: 2, chargeRef: 'pi_1' })).toBe(false);
      expect(reportsCurrentTry(claimed, { chargeRef: 'pi_1' })).toBe(false);
      // Try 1 declined, try 2 processing as pi_2: a late report of try 1 is stale.
      const retried = afterTry(claimed, declined, retryDays, at);
      const second = afterTry(
        sending(retried, later),
        { ok: true, value: { chargeRef: 'pi_2', status: 'processing' } },
        retryDays,
        later,
      );
      expect(second).toMatchObject({ status: 'processing', attempts: 2, chargeRef: 'pi_2' });
      expect(reportsCurrentTry(second, { attempt: 1, chargeRef: 'pi_1' })).toBe(false);
      expect(reportsCurrentTry(second, { attempt: 2, chargeRef: 'pi_2' })).toBe(true);
      expect(reportsCurrentTry(second, { attempt: 2, chargeRef: 'pi_other' })).toBe(false);
      expect(reportsCurrentTry(second, { chargeRef: 'pi_2' })).toBe(true);
      expect(reportsCurrentTry(second, { chargeRef: 'pi_1' })).toBe(false);
    });

    it('never drops a success of an earlier try (Hassan H1)', () => {
      const retried = afterTry(claimed, declined, retryDays, at);
      // Waiting for its next try: the late success pays it.
      expect(paidByEarlierTry(retried, 'pi_1', false, later)).toMatchObject({
        status: 'succeeded',
        chargeRef: 'pi_1',
        nextAttemptAt: null,
        settledAt: later,
      });
      // Replaced by another payment, or cancelled: flagged for a refund, state kept.
      expect(paidByEarlierTry(retried, 'pi_1', true, later)).toMatchObject({
        status: 'scheduled',
        failureCode: 'payments.paid-after-end',
        extraChargeRef: 'pi_1',
      });
      expect(paidByEarlierTry(cancelled(retried, at), 'pi_1', false, later)).toMatchObject({
        status: 'cancelled',
        failureCode: 'payments.paid-after-end',
      });
      // Already paid by another try: flagged; its own success again: nothing.
      const paid = afterTry(
        sending(retried, later),
        { ok: true, value: { chargeRef: 'pi_2', status: 'succeeded' } },
        retryDays,
        later,
      );
      expect(paidByEarlierTry(paid, 'pi_1', false, later)).toMatchObject({
        status: 'succeeded',
        chargeRef: 'pi_2',
        failureCode: 'payments.paid-twice',
        extraChargeRef: 'pi_1',
      });
      expect(paidByEarlierTry(paid, 'pi_2', false, later)).toBeUndefined();
      // The same extra payment reported again changes nothing.
      const flagged = paidByEarlierTry(paid, 'pi_1', false, later)!;
      expect(paidByEarlierTry(flagged, 'pi_1', false, later)).toBeUndefined();
    });

    it('follows the Market retry days, then fails for good', () => {
      let charge = scheduled;
      for (const [index, days] of retryDays.entries()) {
        charge = afterTry(sending(charge, at), declined, retryDays, at);
        expect(charge).toMatchObject({
          status: 'scheduled',
          attempts: index + 1,
          failureCode: 'x.declined',
        });
        expect(charge.nextAttemptAt).toEqual(plus(days * DAY));
      }

      const last = afterTry(sending(charge, at), declined, retryDays, at);

      expect(last).toMatchObject({
        status: 'failed',
        attempts: retryDays.length + 1,
        nextAttemptAt: null,
      });
    });

    it('counts a final refusal as a failed try with its code', () => {
      const next = afterTry(
        claimed,
        { ok: false, error: { code: 'x.bad-method', transient: false } },
        retryDays,
        at,
      );

      expect(next).toMatchObject({ attempts: 1, failureCode: 'x.bad-method' });
    });

    it('applies a webhook report to a processing or sending charge only', () => {
      const processing: Charge = { ...claimed, status: 'processing', attempts: 1, chargeRef: 'p1' };
      const success = { status: 'succeeded', chargeRef: 'p1' } as const;

      expect(afterReport(processing, success, retryDays, later)).toMatchObject({
        status: 'succeeded',
        attempts: 1,
        settledAt: later,
      });
      expect(afterReport(claimed, success, retryDays, later)).toMatchObject({ attempts: 1 });
      expect(
        afterReport(processing, { status: 'failed', chargeRef: 'p1' }, retryDays, later),
      ).toMatchObject({ status: 'scheduled', attempts: 1, failureCode: 'gateway.failed' });
      for (const status of ['scheduled', 'succeeded', 'failed', 'cancelled'] as const) {
        expect(afterReport({ ...claimed, status }, success, retryDays, later)).toBeUndefined();
      }
    });

    it('is refundable for what is left of a succeeded gateway charge', () => {
      const paid: Charge = { ...claimed, status: 'succeeded', refunded: 300n };

      expect(refundable(paid, 200n)).toBe(500n);
      expect(refundable(paid, 800n)).toBe(0n);
      expect(refundable({ ...paid, via: 'offline' }, 0n)).toBe(0n);
      expect(refundable({ ...paid, status: 'processing' }, 0n)).toBe(0n);
    });
  });

  describe('two-admin approval', () => {
    const pending: PaymentApproval = {
      id: 'p1',
      kind: 'refund',
      merchantId: 'm1',
      targetId: 'c1',
      payload: { amount: '100' },
      reason: 'goodwill',
      status: 'pending',
      requestedBy: 'admin-1',
      requestedAt: at,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      version: 1,
    };

    it.each(['approved', 'rejected'] as const)('lets another admin decide %s', (decision) => {
      expect(decided(pending, decision, 'admin-2', 'ok', later)).toMatchObject({
        status: decision,
        decidedBy: 'admin-2',
        decidedAt: later,
        decisionNote: 'ok',
        version: 2,
      });
    });

    it.each(['approved', 'rejected'] as const)('refuses the asker deciding %s', (decision) => {
      expect(refusal(() => decided(pending, decision, 'admin-1', null, later))).toBe(
        'approval.same-admin',
      );
    });

    it('is withdrawn only by the asker, and decided only once', () => {
      expect(refusal(() => withdrawn(pending, 'admin-2', later))).toBe('approval.not-yours');
      const gone = withdrawn(pending, 'admin-1', later);
      expect(gone).toMatchObject({ status: 'withdrawn', version: 2 });
      expect(refusal(() => decided(gone, 'approved', 'admin-2', null, later))).toBe(
        'approval.not-pending',
      );
    });
  });
});
