import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type { SendInstantPayouts } from '../../application/use-cases/instant-payouts.use-case';
import type { RunPayouts } from '../../application/use-cases/run-payouts.use-case';

/**
 * The payout job: every 15 minutes, in each hosted Market, open the run of a period that has
 * closed and send pending transfers. Safe to run twice and concurrently (RunPayouts). Runs as the
 * Market's system actor. A broken rule or a refused unit is thrown, so the scheduler logs the
 * failed run and retries next tick. Lines that became unresolved are logged as a warning: their
 * money is debited and waits for an operator to settle it against the provider's records
 * (docs/runbooks/payouts-unresolved-line.md).
 */
export function payoutJob(runPayouts: RunPayouts): JobDefinition {
  const logger = new Logger('Payouts');
  return {
    name: 'payouts.run-payouts',
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 300_000,
    run: async (context) => {
      const result = await runPayouts.execute(context, {});
      if (!result.ok) throw new Error(`payouts.run-payouts refused: ${result.error.code}`);
      const { unresolved, held } = result.value;
      if (unresolved > 0) {
        logger.warn(
          `payouts.lines-unresolved market=${context.market.marketId} count=${unresolved}`,
        );
      }
      if (held > 0) {
        logger.warn(
          `payouts.lines-held-at-sending market=${context.market.marketId} count=${held}`,
        );
      }
    },
  };
}

/**
 * The cash-out job (handoff 97): every minute, in each hosted Market, finish the cash-outs their
 * request left (a lost answer, a transient refusal), with the same idempotency keys. Runs as the
 * Market's system actor; a refused tick is thrown, so the scheduler logs it and retries.
 */
export function instantPayoutJob(send: SendInstantPayouts): JobDefinition {
  return {
    name: 'payouts.send-instant-payouts',
    every: Temporal.Duration.from({ minutes: 1 }),
    maxRunMs: 120_000,
    run: async (context) => {
      const result = await send.execute(context, {});
      if (!result.ok) throw new Error(`payouts.send-instant-payouts refused: ${result.error.code}`);
    },
  };
}
