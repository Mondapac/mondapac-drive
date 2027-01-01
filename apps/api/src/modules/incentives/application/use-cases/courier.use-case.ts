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
import { INCENTIVES_COURIER_VIEW } from '../../contracts/permissions';
import { statusAt, type CampaignRule, type CampaignState } from '../../domain/campaign';
import {
  centreOf,
  levelFromForecast,
  levelFromRecent,
  type DemandLevel,
} from '../../domain/demand';
import { candidates, counts, streakOf, type DeliveryFact } from '../../domain/evaluation';
import type { LngLat } from '../../domain/geometry';
import { countsAt, localMoment, type Schedule } from '../../domain/schedule';
import { tierOf } from '../../domain/tier';
import { courierOf, type IncentivesDependencies } from '../dependencies';
import { ACCESS_DENIED, type IncentivesFailure } from '../failure';

// The courier app's incentives (handoff 98): the courier's tier, the campaigns they can earn
// with their progress, and the live demand map. Only while incentives is on: in shadow and off
// the app is told nothing is offered. Campaigns are for gig couriers (contractors): an employee
// is paid wages and sees none. Rule `permissions [incentives.courier.view]`, couriers only.

type Outcome<T> = Promise<Result<T, IncentivesFailure>>;

export interface CourierCampaignView {
  readonly id: string;
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: Schedule;
  readonly areas: readonly string[];
  readonly liveNow: boolean;
  readonly progress: {
    readonly count: number;
    readonly target: number | null;
    readonly earned: Money;
    readonly completed: boolean;
  };
}

export interface CourierIncentivesView {
  readonly offered: boolean;
  readonly currency: string;
  readonly timeZone: string;
  readonly tier: {
    readonly code: string;
    readonly rank: number;
    readonly deliveries: number;
    readonly windowDays: number;
    readonly earlyBookingMinutes: number;
    readonly next: { readonly code: string; readonly minDeliveries: number } | null;
  } | null;
  readonly campaigns: readonly CourierCampaignView[];
  readonly earnedThisWeek: Money;
}

/** The most campaigns the app lists. */
const MAX_COURIER_CAMPAIGNS = 30;

/** The courier's own progress in one campaign, from their facts (the awards say what was paid). */
function progressOf(
  campaign: CampaignState,
  facts: readonly DeliveryFact[],
  referralStart: Temporal.Instant | undefined,
): { count: number; target: number | null } {
  const rule = campaign.rule;
  switch (rule.kind) {
    case 'peak':
      return { count: facts.filter((fact) => counts(campaign, fact)).length, target: null };
    case 'challenge':
      return {
        count: Math.min(facts.filter((fact) => counts(campaign, fact)).length, rule.deliveries),
        target: rule.deliveries,
      };
    case 'streak': {
      const streak = streakOf(campaign, facts, rule.minPerDay, rule.days);
      return {
        count: Math.min(streak.reachedOn === null ? streak.current : rule.days, rule.days),
        target: rule.days,
      };
    }
    case 'guarantee':
      return {
        count: new Set(facts.filter((f) => counts(campaign, f)).map((f) => f.date)).size,
        target: null,
      };
    case 'referral': {
      if (referralStart === undefined) return { count: 0, target: rule.deliveries };
      const deadline = referralStart.add({ hours: 24 * rule.withinDays });
      const made = facts.filter(
        (fact) =>
          fact.payStatus === 'paid' &&
          (campaign.areas.length === 0 || campaign.areas.includes(fact.serviceAreaCode)) &&
          Temporal.Instant.compare(fact.deliveredAt, referralStart) >= 0 &&
          Temporal.Instant.compare(fact.deliveredAt, deadline) < 0,
      ).length;
      return { count: Math.min(made, rule.deliveries), target: rule.deliveries };
    }
  }
}

/** The signed-in courier's tier, campaigns and progress. */
export class MyIncentives extends UseCase<
  Record<string, never>,
  CourierIncentivesView,
  IncentivesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.my-incentives',
    rule: { kind: 'permissions', allOf: [INCENTIVES_COURIER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<CourierIncentivesView> {
    const courierId = courierOf(context);
    if (courierId === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, awards, facts, tiers, settings, outside, unitOfWork, clock } = this.deps;
    const config = settings.get(market.marketId);
    const { currency, timeZone } = config;
    const none = money(0n, currency);
    const closed: CourierIncentivesView = {
      offered: false,
      currency,
      timeZone,
      tier: null,
      campaigns: [],
      earnedThisWeek: none,
    };
    if (config.settings.state !== 'on') return ok(closed);
    const now = clock.now();
    const contractor = await outside.isContractor(context, courierId);
    const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
    const monday = today.subtract({ days: today.dayOfWeek - 1 });
    const read = await unitOfWork.run(
      market,
      async () => {
        const open = contractor
          ? (await campaigns.toEvaluate(market, now, now)).filter(
              (campaign) => Temporal.Instant.compare(campaign.endsAt, now) > 0,
            )
          : [];
        // Also the campaigns starting within the next week (shown as upcoming).
        const upcoming = contractor
          ? await campaigns.list(market, {
              statuses: ['approved'],
              endsAfter: now,
              limit: MAX_COURIER_CAMPAIGNS,
            })
          : [];
        const all = new Map<string, CampaignState>();
        for (const campaign of [...open, ...upcoming]) {
          if (Temporal.Instant.compare(campaign.startsAt, now.add({ hours: 24 * 7 })) <= 0) {
            all.set(campaign.id, campaign);
          }
        }
        const list = [...all.values()].slice(0, MAX_COURIER_CAMPAIGNS);
        const earliest = list.reduce(
          (first, campaign) =>
            Temporal.Instant.compare(campaign.startsAt, first) < 0 ? campaign.startsAt : first,
          now,
        );
        return ok({
          list,
          mine:
            list.length === 0 ? [] : await facts.deliveries(market, earliest, now, { courierId }),
          tier: await tiers.find(market, courierId),
          paid: await awards.ofCourier(
            market,
            courierId,
            list.map((campaign) => campaign.id),
            'granted',
          ),
          week: await awards.courierDays(
            market,
            [courierId],
            monday.toString(),
            today.toString(),
            'granted',
          ),
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { list, mine, tier, paid, week } = read.value;
    const referral = list.some((campaign) => campaign.rule.kind === 'referral')
      ? (await outside.referralStarts(context, [courierId])).get(courierId)
      : undefined;
    const moment = localMoment(now, timeZone);
    const views: CourierCampaignView[] = [];
    for (const campaign of list) {
      const status = statusAt(campaign, now);
      if (status !== 'active' && status !== 'scheduled') continue;
      if (campaign.rule.kind === 'referral') {
        // Only a driver referred inside the campaign's dates can earn it.
        if (referral === undefined) continue;
        const day = referral.toZonedDateTimeISO(timeZone).toPlainDate().toString();
        if (day < campaign.schedule.from || day > campaign.schedule.to) continue;
      }
      const earned = paid
        .filter((award) => award.campaignId === campaign.id)
        .reduce((sum, award) => sum + award.amountMinor, 0n);
      const progress = progressOf(campaign, mine, referral);
      const completed =
        progress.target !== null
          ? candidates({
              campaign,
              facts: mine,
              online: [],
              referrals: referral === undefined ? new Map() : new Map([[courierId, referral]]),
              now,
              timeZone,
              settleMinutes: config.settings.limits.settleMinutes,
            }).length > 0
          : false;
      views.push({
        id: campaign.id,
        name: campaign.name,
        rule: campaign.rule,
        schedule: campaign.schedule,
        areas: campaign.areas,
        liveNow: status === 'active' && countsAt(campaign.schedule, moment),
        progress: { ...progress, earned: money(earned, currency), completed },
      });
    }
    views.sort((a, b) => Number(b.liveNow) - Number(a.liveNow));
    const levels = config.settings.tiers.levels;
    const reached = tierOf(tier?.deliveries ?? 0, levels);
    const weekTotal = [...week.values()].reduce((sum, value) => sum + value, 0n);
    return ok({
      offered: true,
      currency,
      timeZone,
      tier: config.settings.tiers.enabled
        ? {
            code: reached.level.code,
            rank: reached.rank,
            deliveries: tier?.deliveries ?? 0,
            windowDays: config.settings.tiers.windowDays,
            earlyBookingMinutes: reached.level.earlyBookingMinutes,
            next:
              reached.next === null
                ? null
                : { code: reached.next.code, minDeliveries: reached.next.minDeliveries },
          }
        : null,
      campaigns: views,
      earnedThisWeek: money(weekTotal, currency),
    });
  }
}

export interface DemandMapView {
  readonly offered: boolean;
  readonly source: 'forecast' | 'recent';
  readonly generatedAt: Temporal.Instant;
  readonly refreshSeconds: number;
  readonly areas: readonly {
    readonly code: string;
    readonly level: DemandLevel;
    readonly bonusNow: boolean;
    readonly boundary: readonly LngLat[] | null;
    readonly centre: LngLat | null;
  }[];
}

/**
 * The live demand map: each area busy, steady or quiet now, from the demand forecast's current
 * slot while forecasting is on, else from the bookings of the last minutes; and whether a peak
 * campaign pays extra there now. Counts of areas only: nothing about any courier or recipient.
 */
export class ViewDemandMap extends UseCase<
  Record<string, never>,
  DemandMapView,
  IncentivesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'incentives.view-demand-map',
    rule: { kind: 'permissions', allOf: [INCENTIVES_COURIER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: IncentivesDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Outcome<DemandMapView> {
    if (courierOf(context) === undefined) return err(ACCESS_DENIED);
    const { market } = context;
    const { campaigns, facts, settings, outside, unitOfWork, clock } = this.deps;
    const config = settings.get(market.marketId);
    const rules = config.settings.demandMap;
    const now = clock.now();
    const closed: DemandMapView = {
      offered: false,
      source: 'recent',
      generatedAt: now,
      refreshSeconds: rules.refreshSeconds,
      areas: [],
    };
    if (config.settings.state !== 'on' || !rules.enabled) return ok(closed);
    const outlook = await outside.demandOutlook(context);
    const moment = localMoment(now, config.timeZone);
    const read = await unitOfWork.run(
      market,
      async () =>
        ok({
          recent: outlook.on
            ? new Map<string, number>()
            : await facts.bookingsByArea(market, now.subtract({ minutes: rules.recentMinutes })),
          live: (await campaigns.toEvaluate(market, now, now)).filter(
            (campaign) =>
              campaign.rule.kind === 'peak' &&
              statusAt(campaign, now) === 'active' &&
              countsAt(campaign.schedule, moment),
          ),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { recent, live } = read.value;
    const slotOf = (area: string) =>
      outlook.slots.find(
        (slot) =>
          slot.serviceAreaCode === area &&
          slot.date === moment.date &&
          moment.minute >= slot.startMinute &&
          moment.minute < slot.startMinute + slot.minutes,
      );
    return ok({
      offered: true,
      source: outlook.on ? 'forecast' : 'recent',
      generatedAt: now,
      refreshSeconds: rules.refreshSeconds,
      areas: config.areas.map((area) => ({
        code: area.code,
        level: outlook.on
          ? levelFromForecast(slotOf(area.code), rules.busyGap)
          : levelFromRecent(recent.get(area.code) ?? 0, rules),
        bonusNow: live.some(
          (campaign) => campaign.areas.length === 0 || campaign.areas.includes(area.code),
        ),
        boundary: area.boundary,
        centre: centreOf(area.boundary),
      })),
    });
  }
}
