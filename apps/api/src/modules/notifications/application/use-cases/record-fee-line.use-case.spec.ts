import { Temporal } from '@mondapac-drive/shared-kernel';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { RecordFeeLineDependencies } from './record-fee-line.use-case';
import { RecordFeeLineNotice } from './record-fee-line.use-case';

// The gate of package 109's fee-line notice: only the system actor (billing's event subscriber)
// queues a merchant's fee-line webhook; every other caller is refused before any port is read.
// The flow behind it runs on the database (test/db/marketplace-gaps.db-spec.ts).

const untouchable = new Proxy({} as RecordFeeLineDependencies, {
  get(_target, port) {
    throw new Error(`port ${String(port)} reached by a refused caller`);
  },
});

describe.each(TEST_MARKETS)('fee-line notice in %s', (code) => {
  it('refuses every caller but the system actor', async () => {
    const use = new RecordFeeLineNotice(openGate(), untouchable);
    await expectSystemOnly(code, (context) =>
      use.execute(context, {
        delivery: {} as never,
        eventId: 'e-1',
        occurredAt: Temporal.Instant.from('2026-11-02T00:00:00Z'),
        feeLineId: 'l-1',
      }),
    );
  });
});
