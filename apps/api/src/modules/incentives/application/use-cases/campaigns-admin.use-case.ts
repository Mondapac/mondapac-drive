import {
  err,
  money,
  ok,
  type CallContext,
  type Id,
  type Money,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CAMPAIGN_APPROVE, CAMPAIGN_MANAGE, CAMPAIGN_VIEW } from '../../contracts/permissions';
import {
  campaignApproved,
  campaignCancelled,
  campaignCreated,
  campaignRejected,
} from '../../domain/audit-actions';
import {
  cancelCampaign,
  createCampaign,
  decideCampaign,
  decisionNote,
  statusAt,
  type CampaignRule,
  type CampaignState,
  type CampaignStatus,
  type StoredStatus,
} from '../../domain/campaign';
import type { Schedule } from '../../domain/schedule';
import type { IncentivesState } from '../../domain/settings';
import { adminOf, type IncentivesDependencies } from '../dependencies';
import {
  ACCESS_DENIED,
  AREA_UNKNOWN,
  CAMPAIGN_NOT_FOUND,
  INCENTIVES_OFF,
  TOO_MANY_OPEN,
  refusingBrokenRules,
  type IncentivesFailure,
} from '../failure';
import type { AwardRow, CampaignSpend } from '../ports';
export type { AwardRow };

// The panel's campaigns (handoff 98): an admin with `incentives.campaign.manage` creates one,
// pending; another admin with `incentives.campaign.approve` approves or rejects it (two admins:
// it pays couriers); either cancels it. Everything is audited.

type Outcome<T> = Promise<Result<T, IncentivesFailure>>;

export interface CampaignView {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly rule: CampaignRule;
  readonly schedule: Schedule;
  readonly areas: readonly string[];
  readonly budget: Money;
  readonly spent: Money;
  readonly awards: number;
  readonly couriers: number;
  readonly createdBy: string;
  readonly createdAt: Temporal.Instant;
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionNote: string | null;
  readonly cancelledBy: string | null;
  readonly cancelledAt: Temporal.Instant | null;
}

const NO_SPEND: CampaignSpend = { spentMinor: 0n, awards: 0, couriers: 0 };

export function campaignView(
  campaign: CampaignState,
  spend: CampaignSpend | undefined,
  now: Temporal.Instant,
): CampaignView {
  const used = spend ?? NO_SPEND;
  return {
    id: campaign.id,
    name: campaign.name,
    status: statusAt(campaign, now),
    rule: campaign.rule,
    schedule: campaign.schedule,
    areas: campaign.areas,
    budget: money(campaign.budgetMinor, campaign.currency),
    spent: money(used.spentMinor, campaign.currency),
    awards: used.awards,
    couriers: used.couriers,
    createdBy: campaign.createdBy,
    createdAt: campaign.createdAt,
    decidedBy: campaign.decidedBy,
    decidedAt: campaign.decidedAt,
    decisionNote: campaign.decisionNote,
    cancelledBy: campaign.cancelledBy,
    cancelledAt: campaign.cancelledAt,
  };
}

export interface NewCampaignInput {
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: Schedule;
  readonly areas: readonly string[];
  readonly budgetMinor: bigint;
}

/** An admin creates a campaign, pending a second admin. Rule `permissions [incentives.campaign.manage]`. */
export class CreateCampaign extends UseCase<NewCampaignInput, CampaignView, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.create-campaign',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: NewCampaignInput): Outcome<CampaignView> {
    const admin = adminOf(context);
    if (admin === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { settings, campaigns, unitOfWork, audit, ids, clock } = this.deps;
    const config = settings.get(market.marketId);
    if (config.settings.state === 'off') return err(INCENTIVES_OFF);
    const known = new Set(config.areas.map((area) => area.code));
    if (input.areas.some((area) => !known.has(area))) return err(AREA_UNKNOWN);
    const now = clock.now();
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        if ((await campaigns.countOpen(market, now)) >= config.settings.limits.maxOpenCampaigns) {
          return err(TOO_MANY_OPEN);
        }
        const campaign = createCampaign(
          { ...input, id: ids.next<'Campaign'>(), createdBy: admin },
          { now, timeZone: config.timeZone, currency: config.currency, settings: config.settings },
        );
        await campaigns.save(market, campaign, undefined);
        await audit.record(
          context,
          campaignCreated.entry(campaign.id, {
            after: {
              kind: campaign.rule.kind,
              budget: money(campaign.budgetMinor, campaign.currency),
              startsAt: campaign.startsAt,
              endsAt: campaign.endsAt,
            },
          }),
        );
        return ok(campaignView(campaign, undefined, now));
      }),
    );
  }
}

export interface CampaignRef {
  readonly campaignId: Id<'Campaign'>;
}

export interface DecisionInput extends CampaignRef {
  readonly approve: boolean;
  readonly note?: string;
}

/**
 * Another admin than its creator approves or rejects a pending campaign. Rule `permissions
 * [incentives.campaign.approve]`.
 */
export class DecideCampaign extends UseCase<DecisionInput, CampaignView, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.decide-campaign',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: DecisionInput): Outcome<CampaignView> {
    const admin = adminOf(context);
    if (admin === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, unitOfWork, audit, clock } = this.deps;
    const now = clock.now();
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const campaign = await campaigns.find(market, input.campaignId);
        if (campaign === undefined) return err(CAMPAIGN_NOT_FOUND);
        const note = decisionNote(input.note);
        const decided = decideCampaign(campaign, { approve: input.approve, by: admin, note, now });
        await campaigns.save(market, decided, campaign.version);
        await audit.record(
          context,
          input.approve
            ? campaignApproved.entry(campaign.id, {
                after: { budget: money(campaign.budgetMinor, campaign.currency) },
              })
            : campaignRejected.entry(campaign.id, { after: { noted: note !== null } }),
        );
        const spend = await awards.spendOf(market, [campaign.id]);
        return ok(campaignView(decided, spend.get(campaign.id), now));
      }),
    );
  }
}

export interface CancelInput extends CampaignRef {
  readonly note?: string;
}

/** An admin cancels a pending, scheduled or active campaign. Rule `permissions [incentives.campaign.manage]`. */
export class CancelCampaign extends UseCase<CancelInput, CampaignView, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.cancel-campaign',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CancelInput): Outcome<CampaignView> {
    const admin = adminOf(context);
    if (admin === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, unitOfWork, audit, clock } = this.deps;
    const now = clock.now();
    return unitOfWork.run(market, () =>
      refusingBrokenRules(async () => {
        const campaign = await campaigns.find(market, input.campaignId);
        if (campaign === undefined) return err(CAMPAIGN_NOT_FOUND);
        const cancelled = cancelCampaign(campaign, admin, decisionNote(input.note), now);
        await campaigns.save(market, cancelled, campaign.version);
        const spend = (await awards.spendOf(market, [campaign.id])).get(campaign.id);
        await audit.record(
          context,
          campaignCancelled.entry(campaign.id, {
            after: { spent: money(spend?.spentMinor ?? 0n, campaign.currency) },
          }),
        );
        return ok(campaignView(cancelled, spend, now));
      }),
    );
  }
}

export interface ListCampaignsInput {
  readonly status?: CampaignStatus;
  readonly after?: Id<'Campaign'>;
  readonly limit: number;
}

export interface CampaignPage {
  readonly state: IncentivesState;
  readonly currency: string;
  readonly campaigns: readonly CampaignView[];
  readonly nextCursor: string | null;
}

/** The query of one wire status: time splits `approved` into scheduled, active and ended. */
function queryOf(status: CampaignStatus | undefined, now: Temporal.Instant) {
  const stored = (statuses: StoredStatus[]) => ({ statuses });
  switch (status) {
    case undefined:
      return {};
    case 'scheduled':
    case 'active':
      return { ...stored(['approved']), endsAfter: now };
    case 'ended':
      return { ...stored(['approved']), endsBefore: now };
    default:
      return stored([status]);
  }
}

/** The campaigns, newest first. Rule `permissions [incentives.campaign.view]`. */
export class ListCampaigns extends UseCase<ListCampaignsInput, CampaignPage, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.list-campaigns',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListCampaignsInput): Outcome<CampaignPage> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, settings, unitOfWork, clock } = this.deps;
    const config = settings.get(market.marketId);
    const now = clock.now();
    const read = await unitOfWork.run(
      market,
      async () => {
        const rows = await campaigns.list(market, {
          ...queryOf(input.status, now),
          ...(input.after === undefined ? {} : { after: input.after }),
          limit: input.limit + 1,
        });
        const page = rows.slice(0, input.limit);
        const spend = await awards.spendOf(
          market,
          page.map((row) => row.id),
        );
        return ok({ rows, page, spend });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { rows, page, spend } = read.value;
    const views = page
      .map((row) => campaignView(row, spend.get(row.id), now))
      // `scheduled` and `active` share a query: keep the one asked for.
      .filter(
        (view) =>
          input.status === undefined ||
          view.status === input.status ||
          (input.status !== 'scheduled' && input.status !== 'active'),
      );
    return ok({
      state: config.settings.state,
      currency: config.currency,
      campaigns: views,
      nextCursor: rows.length > input.limit ? (page[page.length - 1]?.id ?? null) : null,
    });
  }
}

/** One campaign. Rule `permissions [incentives.campaign.view]`. */
export class GetCampaign extends UseCase<CampaignRef, CampaignView, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.get-campaign',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: CampaignRef): Outcome<CampaignView> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, unitOfWork, clock } = this.deps;
    return unitOfWork.run(
      market,
      async () => {
        const campaign = await campaigns.find(market, input.campaignId);
        if (campaign === undefined) return err(CAMPAIGN_NOT_FOUND);
        const spend = await awards.spendOf(market, [campaign.id]);
        return ok(campaignView(campaign, spend.get(campaign.id), clock.now()));
      },
      { readOnly: true },
    );
  }
}

export interface ListAwardsInput extends CampaignRef {
  readonly after?: string;
  readonly limit: number;
}

export interface AwardPage {
  readonly awards: readonly AwardRow[];
  readonly nextCursor: string | null;
}

/** A campaign's awards, newest first. Rule `permissions [incentives.campaign.view]`. */
export class ListAwards extends UseCase<ListAwardsInput, AwardPage, IncentivesFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.list-awards',
    rule: { kind: 'permissions', allOf: [CAMPAIGN_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: ListAwardsInput): Outcome<AwardPage> {
    if (adminOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, unitOfWork } = this.deps;
    return unitOfWork.run(
      market,
      async () => {
        const campaign = await campaigns.find(market, input.campaignId);
        if (campaign === undefined) return err(CAMPAIGN_NOT_FOUND);
        const rows = await awards.listOf(market, campaign.id, input.after, input.limit + 1);
        const page = rows.slice(0, input.limit);
        return ok({
          awards: page,
          nextCursor: rows.length > input.limit ? (page[page.length - 1]?.id ?? null) : null,
        });
      },
      { readOnly: true },
    );
  }
}
