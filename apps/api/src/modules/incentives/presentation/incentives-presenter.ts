import type { Money } from '@mondapac-drive/shared-kernel';
import type * as Wire from '../contracts/http';
import type { AwardRow } from '../application/use-cases/campaigns-admin.use-case';
import type { CampaignView } from '../application/use-cases/campaigns-admin.use-case';
import type {
  CourierCampaignView,
  CourierIncentivesView,
  DemandMapView,
} from '../application/use-cases/courier.use-case';
import type { CampaignRule } from '../domain/campaign';
import { clockText, parseClock, type Schedule } from '../domain/schedule';
import { fail } from './incentives-http';
import type { newCampaignBody } from './incentives.schemas';
import type { z } from 'zod';

export const moneyBody = (value: Money): Wire.Money => ({
  amount: value.amount.toString(),
  currency: value.currency,
});

const text = (value: number) => String(value);

export function ruleBody(rule: CampaignRule): Wire.CampaignRule {
  switch (rule.kind) {
    case 'peak':
      return { kind: 'peak', perDelivery: text(rule.perDelivery) };
    case 'challenge':
      return { kind: 'challenge', deliveries: rule.deliveries, reward: text(rule.reward) };
    case 'streak':
      return {
        kind: 'streak',
        days: rule.days,
        minPerDay: rule.minPerDay,
        reward: text(rule.reward),
      };
    case 'guarantee':
      return { kind: 'guarantee', hourly: text(rule.hourly), minDeliveries: rule.minDeliveries };
    case 'referral':
      return {
        kind: 'referral',
        deliveries: rule.deliveries,
        withinDays: rule.withinDays,
        reward: text(rule.reward),
      };
  }
}

export const scheduleBody = (schedule: Schedule): Wire.CampaignSchedule => ({
  from: schedule.from,
  to: schedule.to,
  dailyFrom: schedule.dailyFrom === null ? null : clockText(schedule.dailyFrom),
  dailyTo: schedule.dailyTo === null ? null : clockText(schedule.dailyTo),
  weekdays: schedule.weekdays,
});

export const campaignBody = (view: CampaignView): Wire.Campaign => ({
  id: view.id,
  name: view.name,
  status: view.status,
  rule: ruleBody(view.rule),
  schedule: scheduleBody(view.schedule),
  areas: view.areas,
  budget: moneyBody(view.budget),
  spent: moneyBody(view.spent),
  awards: view.awards,
  couriers: view.couriers,
  createdBy: view.createdBy,
  createdAt: view.createdAt.toString(),
  decidedBy: view.decidedBy,
  decidedAt: view.decidedAt?.toString() ?? null,
  decisionNote: view.decisionNote,
  cancelledBy: view.cancelledBy,
  cancelledAt: view.cancelledAt?.toString() ?? null,
});

export const awardBody = (row: AwardRow): Wire.Award => ({
  id: row.id,
  campaignId: row.campaignId,
  courierId: row.courierId,
  amount: { amount: row.amountMinor.toString(), currency: row.currency },
  mode: row.mode,
  reason: row.reason,
  localDate: row.date,
  recordedAt: row.recordedAt.toString(),
});

const courierCampaignBody = (view: CourierCampaignView): Wire.CourierCampaign => ({
  id: view.id,
  name: view.name,
  rule: ruleBody(view.rule),
  schedule: scheduleBody(view.schedule),
  areas: view.areas,
  liveNow: view.liveNow,
  progress: { ...view.progress, earned: moneyBody(view.progress.earned) },
});

export const courierBody = (view: CourierIncentivesView): Wire.CourierIncentives => ({
  offered: view.offered,
  currency: view.currency,
  timeZone: view.timeZone,
  tier: view.tier,
  campaigns: view.campaigns.map(courierCampaignBody),
  earnedThisWeek: moneyBody(view.earnedThisWeek),
});

export const demandBody = (view: DemandMapView): Wire.DemandMap => ({
  offered: view.offered,
  source: view.source,
  generatedAt: view.generatedAt.toString(),
  refreshSeconds: view.refreshSeconds,
  areas: view.areas,
});

/** The wire's minor units as a number (the schema bounds them to 12 digits). */
const amount = (value: string): number => Number(value);

/** A new campaign's body as the use case takes it. */
export function newCampaignInput(body: z.infer<typeof newCampaignBody>) {
  const r = body.rule;
  const rule: CampaignRule =
    r.kind === 'peak'
      ? { kind: 'peak', perDelivery: amount(r.perDelivery) }
      : r.kind === 'challenge'
        ? { kind: 'challenge', deliveries: r.deliveries, reward: amount(r.reward) }
        : r.kind === 'streak'
          ? { kind: 'streak', days: r.days, minPerDay: r.minPerDay, reward: amount(r.reward) }
          : r.kind === 'guarantee'
            ? { kind: 'guarantee', hourly: amount(r.hourly), minDeliveries: r.minDeliveries }
            : {
                kind: 'referral',
                deliveries: r.deliveries,
                withinDays: r.withinDays,
                reward: amount(r.reward),
              };
  const clock = (value: string | null, path: string): number | null => {
    if (value === null) return null;
    const minute = parseClock(value);
    if (minute === undefined) {
      throw fail(400, 'validation.failed', { fields: [{ path, code: 'invalid_string' }] });
    }
    return minute;
  };
  return {
    name: body.name,
    rule,
    schedule: {
      from: body.schedule.from,
      to: body.schedule.to,
      dailyFrom: clock(body.schedule.dailyFrom, 'schedule.dailyFrom'),
      dailyTo: clock(body.schedule.dailyTo, 'schedule.dailyTo'),
      weekdays: body.schedule.weekdays,
    },
    areas: body.areas,
    budgetMinor: BigInt(body.budget),
  };
}
