import {
  err,
  money,
  ok,
  Temporal,
  type CallContext,
  type Money,
  type Result,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CAMPAIGN_VIEW } from '../../contracts/permissions';
import type { CampaignKind, TierLevel } from '../../domain/settings';
import { adminOf, type IncentivesDependencies } from '../dependencies';
import { ACCESS_DENIED, type IncentivesFailure } from '../failure';

// The panel's cost report and tier overview (handoff 98). Rule `permissions
// [incentives.campaign.view]`, admins only.

type Outcome<T> = Promise<Result<T, IncentivesFailure>>;

export interface CostReportInput {
  readonly from?: string;
  readonly to?: string;
}

export interface CostReportView {
  readonly from: string;
  readonly to: string;
  readonly currency: string;
  readonly granted: Money;
  readonly shadow: Money;
  readonly monthlyBudget: Money;
  readonly monthUsed: Money;
  readonly byCampaign: readonly {
    readonly campaignId: string;
    readonly name: string;
    readonly kind: CampaignKind;
    readonly granted: Money;
    readonly shadow: Money;
    readonly awards: number;
    readonly couriers: number;
  }[];
  readonly byDay: readonly {
    readonly date: string;
    readonly granted: Money;
    readonly shadow: Money;
  }[];
}

/** The longest report, in days. */
export const MAX_REPORT_DAYS = 366;

export class ViewCostReport extends UseCase<CostReportInput, CostReportView, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.view-cost-report',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CostReportInput): Outcome<CostReportView> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { awards, campaigns, settings, unitOfWork, clock } = this.deps;
    const config = settings.get(market.marketId);
    const today = clock.now().toZonedDateTimeISO(config.timeZone).toPlainDate();
    const monthStart = today.with({ day: 1 });
    const from = input.from ?? monthStart.toString();
    const to = input.to ?? today.toString();
    if (from > to) {
      return err({ code: 'validation.failed', message: 'from is on or before to' });
    }
    const days =
      Temporal.PlainDate.from(from).until(Temporal.PlainDate.from(to), { largestUnit: 'days' })
        .days + 1;
    if (days > MAX_REPORT_DAYS) {
      return err({
        code: 'validation.failed',
        message: `A report covers at most ${MAX_REPORT_DAYS} days`,
      });
    }
    const monthEnd = monthStart.add({ months: 1 }).subtract({ days: 1 }).toString();
    const read = await unitOfWork.run(
      market,
      async () => {
        const totals = await awards.totalsByCampaign(market, from, to);
        const named = await campaigns.byIds(market, [
          ...new Set(totals.map((row) => row.campaignId)),
        ]);
        return ok({
          totals,
          named,
          byDay: await awards.totalsByDay(market, from, to),
          monthUsed: await awards.total(market, monthStart.toString(), monthEnd, 'granted'),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const currency = config.currency;
    const m = (minor: bigint) => money(minor, currency);
    const { totals, named, byDay, monthUsed } = read.value;
    const byId = new Map(named.map((campaign) => [campaign.id as string, campaign]));
    const campaignsOut = [...new Set(totals.map((row) => row.campaignId))].flatMap((id) => {
      const campaign = byId.get(id);
      if (campaign === undefined) return [];
      const rows = totals.filter((row) => row.campaignId === id);
      const sum = (mode: 'granted' | 'shadow') =>
        rows.filter((row) => row.mode === mode).reduce((total, row) => total + row.amountMinor, 0n);
      return [
        {
          campaignId: id,
          name: campaign.name,
          kind: campaign.rule.kind,
          granted: m(sum('granted')),
          shadow: m(sum('shadow')),
          awards: rows.reduce((total, row) => total + row.awards, 0),
          couriers: Math.max(...rows.map((row) => row.couriers)),
        },
      ];
    });
    const dates = [...new Set(byDay.map((row) => row.date))].sort();
    const dayOf = (date: string, mode: 'granted' | 'shadow') =>
      byDay
        .filter((row) => row.date === date && row.mode === mode)
        .reduce((total, row) => total + row.amountMinor, 0n);
    return ok({
      from,
      to,
      currency,
      granted: m(
        byDay.filter((row) => row.mode === 'granted').reduce((t, r) => t + r.amountMinor, 0n),
      ),
      shadow: m(
        byDay.filter((row) => row.mode === 'shadow').reduce((t, r) => t + r.amountMinor, 0n),
      ),
      monthlyBudget: m(BigInt(config.settings.limits.monthlyBudget)),
      monthUsed: m(monthUsed),
      byCampaign: campaignsOut,
      byDay: dates.map((date) => ({
        date,
        granted: m(dayOf(date, 'granted')),
        shadow: m(dayOf(date, 'shadow')),
      })),
    });
  }
}

export interface TierOverviewView {
  readonly enabled: boolean;
  readonly windowDays: number;
  readonly levels: readonly (TierLevel & { readonly rank: number; readonly couriers: number })[];
}

/** How many couriers are at each tier now. */
export class ViewTierOverview extends UseCase<
  Record<string, never>,
  TierOverviewView,
  IncentivesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.view-tiers',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<TierOverviewView> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { tiers, settings, unitOfWork } = this.deps;
    const { tiers: rules } = settings.get(market.marketId).settings;
    const read = await unitOfWork.run(market, async () => ok(await tiers.countsByRank(market)), {
      readOnly: true,
    });
    if (!read.ok) return read;
    const last = rules.levels.length - 1;
    const counts = new Map<number, number>();
    for (const [rank, count] of read.value) {
      const at = Math.min(rank, last);
      counts.set(at, (counts.get(at) ?? 0) + count);
    }
    return ok({
      enabled: rules.enabled,
      windowDays: rules.windowDays,
      levels: rules.levels.map((level, rank) => ({
        ...level,
        rank,
        couriers: counts.get(rank) ?? 0,
      })),
    });
  }
}
