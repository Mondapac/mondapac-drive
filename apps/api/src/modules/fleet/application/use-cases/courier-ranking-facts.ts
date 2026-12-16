import { Inject, Injectable } from '@nestjs/common';
import {
  ok,
  type CallContext,
  type MarketContext,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';

/** The most couriers one {@link CourierRankingFacts.factsOf} call reads. */
export const MAX_RANKING_COURIERS = 200;

/** A courier's history for dispatch's ranking (handoff 80): rates and a count, never a place. */
export interface RankingFacts {
  /** Accepted / answered or expired offers in the window; null without offers. */
  readonly acceptanceRate: number | null;
  /** On time / delivered with a promise in the window; null without such deliveries. */
  readonly onTimeRate: number | null;
  /** Deliveries delivered since `today`. */
  readonly deliveredToday: number;
}

/** The read model's grouped counts (fleet's activity tables). Inside the caller's unit. */
export interface RankingReads {
  facts(
    market: MarketContext,
    accountIds: readonly string[],
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    today: Temporal.Instant,
  ): Promise<ReadonlyMap<string, RankingFacts>>;
}
export const RANKING_READS = Symbol('RankingReads');

/**
 * Fleet's answer to dispatch's ranking (handoff 80, owner decision 10): each courier's
 * acceptance and on-time rate over a window and how many deliveries they finished today. A light
 * ordering input only; never used to restrict or penalise a courier. Read only, called in this
 * process by dispatch's use cases (the calling use case is the gate); no route reaches it. A
 * failed read answers no facts, so ranking goes on without them.
 */
@Injectable()
export class CourierRankingFacts {
  constructor(
    @Inject(RANKING_READS) private readonly reads: RankingReads,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWork,
  ) {}

  async factsOf(
    context: CallContext,
    accountIds: readonly string[],
    since: {
      readonly history: Temporal.Instant;
      readonly today: Temporal.Instant;
      readonly now: Temporal.Instant;
    },
  ): Promise<ReadonlyMap<string, RankingFacts>> {
    const ids = [...new Set(accountIds)]
      .filter((id) => id.length > 0 && id.length <= 64)
      .slice(0, MAX_RANKING_COURIERS);
    if (ids.length === 0) return new Map();
    const read = await this.unitOfWork.run(
      context.market,
      async () =>
        ok(
          await this.reads.facts(
            context.market,
            ids,
            { from: since.history, to: since.now },
            since.today,
          ),
        ),
      { readOnly: true },
    );
    return read.ok ? read.value : new Map();
  }
}
