import { money, type CallContext, type Money, type Temporal } from '@mondapac-drive/shared-kernel';
import type { Agent } from '../domain/agent';
import { periodBounds, periodOf } from '../domain/periods';
import { nextRateAfter, rateAt, sortedHistory, type RateChange } from '../domain/rates';
import type { AgentsDependencies } from './dependencies';

/** An agent as the hub's screens show it: its rate now, drivers, and this month's accrual. */
export interface AgentOverview {
  readonly agent: Agent;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly rateBps: number;
  readonly nextRate: RateChange | null;
  readonly history: readonly RateChange[];
  readonly referredDrivers: number;
  readonly accruedThisMonth: Money;
}

/**
 * Reads what {@link AgentOverview} needs for several agents at once, in the caller's open unit:
 * their rate histories, active referral counts and this month's commission not yet on a
 * statement (calendar month in the Market's time zone).
 */
export async function overviewsOf(
  deps: AgentsDependencies,
  context: CallContext,
  agents: readonly Agent[],
  now: Temporal.Instant,
  names: ReadonlyMap<string, { readonly displayName: string; readonly email: string }>,
): Promise<AgentOverview[]> {
  const { market } = context;
  const settings = deps.settings.get(market.marketId);
  const ids = agents.map((agent) => agent.id as string);
  const month = periodBounds(periodOf(now, settings.timeZone), settings.timeZone);
  const [rates, counts, accrued] = await Promise.all([
    deps.agents.ratesOf(market, ids),
    deps.referrals.activeCounts(market, ids),
    deps.commissions.unbilledBetween(market, ids, month.start, month.end),
  ]);
  return agents.map((agent) => {
    const history = sortedHistory(rates.get(agent.id) ?? []);
    const name = names.get(agent.accountId);
    return {
      agent,
      displayName: name?.displayName ?? null,
      email: name?.email ?? null,
      rateBps: rateAt(history, now)?.rateBps ?? 0,
      nextRate: nextRateAfter(history, now),
      history,
      referredDrivers: counts.get(agent.id) ?? 0,
      accruedThisMonth: money(accrued.get(agent.id) ?? 0n, settings.currency),
    };
  });
}
