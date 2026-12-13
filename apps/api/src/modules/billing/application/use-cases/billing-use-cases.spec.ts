import { Temporal } from '@mondapac-drive/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac-drive/shared-kernel/testing';
import { billingMarkets } from '../../../../../test/support/billing-markets';
import { fakeRunOnce } from '../../../../../test/support/fake-run-once';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS, testMarketId } from '../../../../../test/support/test-config';
import type { DeliveryForBilling } from '../../../delivery';
import { cancellationFee, type FeeLine } from '../../domain/fee-lines';
import type { BillingDependencies } from '../dependencies';
import {
  FeeNotBilledYet,
  RecordCancellationFee,
  RecordCredit,
  RecordDeliveryFee,
} from './record-fee-lines.use-case';

// The gate in front of the billing use cases that only the system actor runs (the delivery
// subscribers): every other caller is refused before any port is touched. The rest of the flow,
// behind the gate, runs on the database (test/db/billing-flow.db-spec.ts).

/** Ports that fail the test if a refused call reaches them. */
const untouchable = new Proxy({} as BillingDependencies, {
  get(_target, port) {
    throw new Error(`port ${String(port)} reached by a refused caller`);
  },
});

describe.each(TEST_MARKETS)('billing system use cases in %s', (code) => {
  const gate = openGate();

  it('refuse every caller but the system actor', async () => {
    const fee = new RecordDeliveryFee(gate, untouchable);
    const cancellation = new RecordCancellationFee(gate, untouchable);
    const credit = new RecordCredit(gate, untouchable);
    const base = {
      event: {} as never,
      eventId: 'e-1',
      occurredAt: Temporal.Instant.from('2026-11-02T00:00:00Z'),
      deliveryId: 'd-1',
    };

    await expectSystemOnly(code, (context) =>
      fee.execute(context, { ...base, status: 'delivered' }),
    );
    await expectSystemOnly(code, (context) =>
      cancellation.execute(context, { ...base, previousStatus: 'assigned' }),
    );
    await expectSystemOnly(code, (context) =>
      credit.execute(context, { ...base, requestId: 'r-1', amount: 100n }),
    );
  });
});

// A credit is capped at what the delivery was billed, and waits (retried) for a fee line that
// has not been recorded yet.
describe.each(TEST_MARKETS)('billing credit in %s', (code) => {
  const settings = billingMarkets.get(testMarketId(code));
  const gate = openGate();
  const quote = { total: 1150n, tax: 105n };
  const delivery: DeliveryForBilling = {
    merchantId: 'm1',
    externalReference: 'order-1',
    number: 7,
    sellerName: 'Shop',
    status: 'CANCELLED',
    total: { amount: quote.total, currency: settings.currency },
    tax: { amount: quote.tax, currency: settings.currency },
    checkoutFee: null,
    createdAt: Temporal.Instant.from('2026-11-02T00:00:00Z'),
  };

  function setup(billed: { lines: number; amount: bigint; tax: bigint }, credited = 0n) {
    const inserted: FeeLine[] = [];
    let n = 0;
    const deps = {
      lines: {
        billedFor: () => Promise.resolve(billed),
        creditedFor: () => Promise.resolve(credited),
        insert: (_market: unknown, line: FeeLine) => {
          inserted.push(line);
          return Promise.resolve(true);
        },
      },
      deliveries: { feeOf: () => Promise.resolve(delivery) },
      unitOfWork: { runOnce: fakeRunOnce() },
      clock: { now: () => Temporal.Instant.from('2026-11-03T00:00:00Z') },
      ids: { next: () => `00000000-0000-7000-8000-${String((n += 1)).padStart(12, '0')}` },
    } as unknown as BillingDependencies;
    const context = testCallContext(testMarketContext(code, 'default'), 'system', 'credit-0001');
    const input = {
      event: { eventId: 'e-1', subscriber: 'billing.credit' } as never,
      eventId: 'e-1',
      occurredAt: Temporal.Instant.from('2026-11-03T00:00:00Z'),
      deliveryId: 'd-1',
      requestId: 'r-1',
      amount: quote.total,
    };
    return { use: new RecordCredit(gate, deps), context, input, inserted };
  }

  it('is retried, recording nothing, while the delivery has no fee line yet', async () => {
    const { use, context, input, inserted } = setup({ lines: 0, amount: 0n, tax: 0n });
    await expect(use.execute(context, input)).rejects.toBeInstanceOf(FeeNotBilledYet);
    expect(inserted).toEqual([]);
  });

  it('is booked once the fee line exists', async () => {
    const { use, context, input, inserted } = setup({
      lines: 1,
      amount: quote.total,
      tax: quote.tax,
    });
    const done = await use.execute(context, { ...input, amount: 575n });
    expect(done).toMatchObject({ ok: true, value: { recorded: true } });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ kind: 'credit', amount: -575n, capped: false });
  });

  it('is capped at the cancellation fee, not at the quote', async () => {
    const fee = cancellationFee(settings, 'assigned', { ...quote, currency: settings.currency })!;
    const { use, context, input, inserted } = setup({ lines: 1, ...fee });
    await use.execute(context, input);
    expect(inserted[0]).toMatchObject({
      kind: 'credit',
      amount: -fee.amount,
      tax: -fee.tax,
      capped: true,
    });
    expect(fee.amount).toBeLessThan(quote.total);
  });

  it('records nothing once earlier credits used the billed fee up', async () => {
    const fee = cancellationFee(settings, 'assigned', { ...quote, currency: settings.currency })!;
    const { use, context, input, inserted } = setup({ lines: 1, ...fee }, fee.amount);
    const done = await use.execute(context, input);
    expect(done).toMatchObject({ ok: true, value: { recorded: false } });
    expect(inserted).toEqual([]);
  });
});
