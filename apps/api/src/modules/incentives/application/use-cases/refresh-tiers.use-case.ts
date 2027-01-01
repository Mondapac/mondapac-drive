import { err, ok, type CallContext, type Id, type Result } from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { courierTierChanged } from '../../domain/events';
import { tierOf } from '../../domain/tier';
import type { IncentivesDependencies } from '../dependencies';
import { ACCESS_DENIED, type IncentivesFailure } from '../failure';
import type { CourierTierRow } from '../ports';

// The hourly job's work (handoff 98): every courier's tier from completed deliveries in the
// rolling window (never acceptance or declines), kept always so the panel sees it; a change is
// published (forecasting's earlier open-shift booking) only while incentives is on and tiers
// are switched on. Also drops facts past their use: bookings after a day, deliveries and
// closed online spans after 120 days.

/** How long delivered facts and online spans are kept, in days (longest campaign + referral). */
export const FACT_RETENTION_DAYS = 200;

export interface TierSummary {
  readonly couriers: number;
  readonly changed: number;
  readonly published: number;
  readonly purged: number;
}

export class RefreshTiers extends UseCase<Record<string, never>, TierSummary, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.refresh-tiers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<TierSummary, IncentivesFailure>> {
    if (context.actor.kind !== 'system') return err(ACCESS_DENIED);
    const { market } = context;
    const { facts, tiers, settings, unitOfWork, outbox, ids, clock } = this.deps;
    const config = settings.get(market.marketId).settings;
    const now = clock.now();
    const publish = config.state === 'on' && config.tiers.enabled;
    return unitOfWork.run(
      market,
      async () => {
        const counts = await facts.countsByCourier(
          market,
          now.subtract({ hours: 24 * config.tiers.windowDays }),
        );
        const stored = await tiers.all(market);
        const couriers = new Set([...counts.keys(), ...stored.keys()]);
        let changed = 0;
        const events = [];
        for (const courierId of couriers) {
          const deliveries = counts.get(courierId) ?? 0;
          const { rank } = tierOf(deliveries, config.tiers.levels);
          const previous = stored.get(courierId);
          const told = previous?.publishedRank ?? 0;
          const tell = publish && told !== rank;
          if (
            previous !== undefined &&
            previous.rank === rank &&
            previous.deliveries === deliveries &&
            !tell
          ) {
            continue;
          }
          const row: CourierTierRow = {
            id: previous?.id ?? ids.next<'CourierTier'>(),
            courierId,
            rank,
            deliveries,
            publishedRank: tell ? rank : (previous?.publishedRank ?? null),
            version: (previous?.version ?? 0) + 1,
          };
          await tiers.save(market, row, previous?.version, now);
          changed += 1;
          if (tell) {
            events.push(
              courierTierChanged.record({
                aggregateId: row.id,
                aggregateVersion: row.version,
                occurredAt: now,
                payload: { courierId: courierId as Id, rank },
              }),
            );
          }
        }
        if (events.length > 0) await outbox.append(context, events);
        const purged = await facts.purge(market, {
          bookings: now.subtract({ hours: 24 }),
          deliveries: now.subtract({ hours: 24 * FACT_RETENTION_DAYS }),
          online: now.subtract({ hours: 24 * FACT_RETENTION_DAYS }),
        });
        return ok({ couriers: couriers.size, changed, published: events.length, purged });
      },
      { timeoutMs: 30_000 },
    );
  }
}
