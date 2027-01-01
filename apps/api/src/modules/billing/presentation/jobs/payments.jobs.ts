import { Temporal } from '@mondapac-drive/shared-kernel';
import type { JobDefinition } from '../../../../platform/scheduler/job-registry';
import type {
  PurgeProviderEvents,
  ReviewCreditHolds,
  RunDueCharges,
} from '../../application/use-cases/charges.use-case';

/** Due charges and lost webhooks, every 5 minutes per Market, as the Market's system actor. */
export function dueChargesJob(run: RunDueCharges): JobDefinition {
  return {
    name: 'billing.due-charges',
    every: Temporal.Duration.from({ minutes: 5 }),
    maxRunMs: 240_000,
    run: async (context) => {
      const result = await run.execute(context, {});
      if (!result.ok) throw new Error(`billing.due-charges refused: ${result.error.code}`);
    },
  };
}

/** The credit review, every 15 minutes per Market. */
export function creditReviewJob(review: ReviewCreditHolds): JobDefinition {
  return {
    name: 'billing.credit-review',
    every: Temporal.Duration.from({ minutes: 15 }),
    maxRunMs: 240_000,
    run: async (context) => {
      const result = await review.execute(context, {});
      if (!result.ok) throw new Error(`billing.credit-review refused: ${result.error.code}`);
    },
  };
}

/** Handled gateway events older than 90 days, once a day. */
export function providerEventsPurgeJob(purge: PurgeProviderEvents): JobDefinition {
  return {
    name: 'billing.provider-events-purge',
    every: Temporal.Duration.from({ hours: 24 }),
    run: async (context) => {
      const result = await purge.execute(context, {});
      if (!result.ok)
        throw new Error(`billing.provider-events-purge refused: ${result.error.code}`);
    },
  };
}
