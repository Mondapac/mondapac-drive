import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { IncentivesDomainError } from './errors';
import { instantOf, type Schedule } from './schedule';
import type { CampaignKind, CountBound, IncentiveSettings } from './settings';

/** A campaign's rule, by kind; amounts in minor units of the Market's settlement currency. */
export type CampaignRule =
  | { readonly kind: 'peak'; readonly perDelivery: number }
  | { readonly kind: 'challenge'; readonly deliveries: number; readonly reward: number }
  | {
      readonly kind: 'streak';
      readonly days: number;
      readonly minPerDay: number;
      readonly reward: number;
    }
  | { readonly kind: 'guarantee'; readonly hourly: number; readonly minDeliveries: number }
  | {
      readonly kind: 'referral';
      readonly deliveries: number;
      readonly withinDays: number;
      readonly reward: number;
    };

/**
 * What is stored. `approved` becomes scheduled, active or ended by time; `exhausted` when its
 * budget is spent.
 */
export const STORED_STATUSES = [
  'pending',
  'approved',
  'rejected',
  'cancelled',
  'exhausted',
] as const;
export type StoredStatus = (typeof STORED_STATUSES)[number];

export type CampaignStatus =
  'pending' | 'scheduled' | 'active' | 'ended' | 'exhausted' | 'rejected' | 'cancelled';

export interface CampaignState {
  readonly id: Id<'Campaign'>;
  readonly name: string;
  readonly status: StoredStatus;
  readonly rule: CampaignRule;
  readonly schedule: Schedule;
  readonly areas: readonly string[];
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly budgetMinor: bigint;
  readonly currency: string;
  readonly createdBy: string;
  readonly createdAt: Temporal.Instant;
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
  readonly decisionNote: string | null;
  readonly cancelledBy: string | null;
  readonly cancelledAt: Temporal.Instant | null;
  readonly version: number;
}

export interface NewCampaignInput {
  readonly id: Id<'Campaign'>;
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: Schedule;
  readonly areas: readonly string[];
  readonly budgetMinor: bigint;
  readonly createdBy: string;
}

const fail = (code: string, message: string): never => {
  throw new IncentivesDomainError(code, message);
};

const NAME = /^[^\p{Cc}<>]{3,60}$/u;
const NOTE = /^[^\p{Cc}<>]{0,200}$/u;

/** The note of a decision: trimmed, at most 200 characters, or null. */
export function decisionNote(note: string | undefined): string | null {
  if (note === undefined) return null;
  const trimmed = note.trim();
  if (!NOTE.test(trimmed))
    fail('incentives.campaign.note-invalid', 'A note is at most 200 characters');
  return trimmed.length === 0 ? null : trimmed;
}

function inBound(value: number, bound: CountBound, code: string, what: string): void {
  if (!Number.isSafeInteger(value) || value < bound.min || value > bound.max) {
    fail(code, `${what} must be ${bound.min} to ${bound.max}`);
  }
}

function amountIn(value: number, max: number, code: string, what: string): void {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    fail(code, `${what} must be more than zero and at most ${max} minor units`);
  }
}

/** Checks a rule against the Market's settings (kinds switched on, bounds). */
export function checkRule(rule: CampaignRule, settings: IncentiveSettings): void {
  if (!settings.kinds[rule.kind]) {
    fail('incentives.campaign.kind-off', `${rule.kind} campaigns are switched off in the settings`);
  }
  switch (rule.kind) {
    case 'peak':
      amountIn(
        rule.perDelivery,
        settings.peak.perDelivery.max,
        'incentives.campaign.amount-invalid',
        'The amount per delivery',
      );
      return;
    case 'challenge':
      inBound(
        rule.deliveries,
        settings.challenge.deliveries,
        'incentives.campaign.deliveries-invalid',
        'Deliveries',
      );
      amountIn(
        rule.reward,
        settings.challenge.reward.max,
        'incentives.campaign.amount-invalid',
        'The reward',
      );
      return;
    case 'streak':
      inBound(rule.days, settings.streak.days, 'incentives.campaign.days-invalid', 'Days');
      inBound(
        rule.minPerDay,
        settings.streak.minPerDay,
        'incentives.campaign.deliveries-invalid',
        'Deliveries a day',
      );
      amountIn(
        rule.reward,
        settings.streak.reward.max,
        'incentives.campaign.amount-invalid',
        'The reward',
      );
      return;
    case 'guarantee':
      amountIn(
        rule.hourly,
        settings.guarantee.hourly.max,
        'incentives.campaign.amount-invalid',
        'The hourly minimum',
      );
      inBound(
        rule.minDeliveries,
        settings.guarantee.minDeliveries,
        'incentives.campaign.deliveries-invalid',
        'Deliveries a day',
      );
      return;
    case 'referral':
      inBound(
        rule.deliveries,
        settings.referral.deliveries,
        'incentives.campaign.deliveries-invalid',
        'Deliveries',
      );
      inBound(
        rule.withinDays,
        settings.referral.withinDays,
        'incentives.campaign.days-invalid',
        'Days',
      );
      amountIn(
        rule.reward,
        settings.referral.reward.max,
        'incentives.campaign.amount-invalid',
        'The reward',
      );
      return;
  }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function checkSchedule(
  schedule: Schedule,
  rule: CampaignRule,
  today: Temporal.PlainDate,
  settings: IncentiveSettings,
): void {
  if (!DATE.test(schedule.from) || !DATE.test(schedule.to)) {
    fail('incentives.campaign.dates-invalid', 'Dates are YYYY-MM-DD');
  }
  let from: Temporal.PlainDate;
  let to: Temporal.PlainDate;
  try {
    from = Temporal.PlainDate.from(schedule.from, { overflow: 'reject' });
    to = Temporal.PlainDate.from(schedule.to, { overflow: 'reject' });
  } catch {
    return fail('incentives.campaign.dates-invalid', 'Dates are YYYY-MM-DD');
  }
  if (Temporal.PlainDate.compare(from, today) < 0) {
    fail('incentives.campaign.dates-past', 'A campaign starts today or later');
  }
  if (Temporal.PlainDate.compare(to, from) < 0) {
    fail('incentives.campaign.dates-invalid', 'The last day is on or after the first');
  }
  const days = from.until(to, { largestUnit: 'days' }).days + 1;
  if (days > settings.limits.maxCampaignDays) {
    fail(
      'incentives.campaign.too-long',
      `A campaign runs at most ${settings.limits.maxCampaignDays} days`,
    );
  }
  if (rule.kind === 'streak' && days < rule.days) {
    fail(
      'incentives.campaign.too-short',
      'A streak needs at least as many days as the campaign has',
    );
  }
  const { dailyFrom, dailyTo } = schedule;
  if ((dailyFrom === null) !== (dailyTo === null)) {
    fail('incentives.campaign.window-invalid', 'A daily window has a start and an end');
  }
  if (dailyFrom !== null && dailyTo !== null) {
    if (
      !Number.isInteger(dailyFrom) ||
      !Number.isInteger(dailyTo) ||
      dailyFrom < 0 ||
      dailyTo > 1440 ||
      dailyTo - dailyFrom < 30
    ) {
      fail(
        'incentives.campaign.window-invalid',
        'A daily window is at least 30 minutes, within one day',
      );
    }
  }
  if (
    schedule.weekdays.length > 7 ||
    new Set(schedule.weekdays).size !== schedule.weekdays.length ||
    schedule.weekdays.some((day) => !Number.isInteger(day) || day < 1 || day > 7)
  ) {
    fail('incentives.campaign.weekdays-invalid', 'Weekdays are 1 (Monday) to 7, each once');
  }
}

/**
 * A new campaign, pending a second admin (handoff 98). Its rule, dates, areas and budget are
 * checked against the Market's settings; `areas` must be the Market's codes (the caller checks).
 */
export function createCampaign(
  input: NewCampaignInput,
  context: {
    readonly now: Temporal.Instant;
    readonly timeZone: string;
    readonly currency: string;
    readonly settings: IncentiveSettings;
  },
): CampaignState {
  const { now, timeZone, currency, settings } = context;
  const name = input.name.trim();
  if (!NAME.test(name)) fail('incentives.campaign.name-invalid', 'A name is 3 to 60 characters');
  checkRule(input.rule, settings);
  const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
  checkSchedule(input.schedule, input.rule, today, settings);
  if (input.areas.length > 50 || new Set(input.areas).size !== input.areas.length) {
    fail('incentives.campaign.areas-invalid', 'Areas are listed once each, at most 50');
  }
  if (input.budgetMinor < 1n || input.budgetMinor > BigInt(settings.limits.maxCampaignBudget)) {
    fail(
      'incentives.campaign.budget-invalid',
      `A budget is more than zero and at most ${settings.limits.maxCampaignBudget} minor units`,
    );
  }
  const schedule: Schedule = {
    ...input.schedule,
    weekdays: [...input.schedule.weekdays].sort((a, b) => a - b),
  };
  return Object.freeze({
    id: input.id,
    name,
    status: 'pending',
    rule: input.rule,
    schedule,
    areas: [...input.areas].sort(),
    startsAt: instantOf(schedule.from, 0, timeZone),
    endsAt: instantOf(schedule.to, 1440, timeZone),
    budgetMinor: input.budgetMinor,
    currency,
    createdBy: input.createdBy,
    createdAt: now,
    decidedBy: null,
    decidedAt: null,
    decisionNote: null,
    cancelledBy: null,
    cancelledAt: null,
    version: 1,
  });
}

/** The status by time. */
export function statusAt(campaign: CampaignState, now: Temporal.Instant): CampaignStatus {
  if (campaign.status !== 'approved') return campaign.status;
  if (Temporal.Instant.compare(now, campaign.startsAt) < 0) return 'scheduled';
  if (Temporal.Instant.compare(now, campaign.endsAt) >= 0) return 'ended';
  return 'active';
}

/**
 * How long after its end a campaign's awards are still worked out: a referral counts its
 * drivers' deliveries for `withinDays` after they were referred; a guarantee waits for its last
 * day's pay to settle; the others a day (late delivery facts).
 */
export function evaluatedUntil(
  campaign: CampaignState,
  settings: IncentiveSettings,
): Temporal.Instant {
  if (campaign.rule.kind === 'referral') {
    return campaign.endsAt.add({ hours: 24 * (campaign.rule.withinDays + 1) });
  }
  return campaign.endsAt.add({ hours: 24, minutes: settings.limits.settleMinutes });
}

/** A second admin approves or rejects a pending campaign that has not ended. */
export function decideCampaign(
  campaign: CampaignState,
  decision: {
    readonly approve: boolean;
    readonly by: string;
    readonly note: string | null;
    readonly now: Temporal.Instant;
  },
): CampaignState {
  if (campaign.status !== 'pending') {
    fail('incentives.campaign.not-pending', 'Only a pending campaign is approved or rejected');
  }
  if (decision.by === campaign.createdBy) {
    fail('incentives.campaign.same-admin', 'Another admin than its creator decides a campaign');
  }
  if (decision.approve && Temporal.Instant.compare(decision.now, campaign.endsAt) >= 0) {
    fail('incentives.campaign.ended', 'The campaign has ended');
  }
  return Object.freeze({
    ...campaign,
    status: decision.approve ? 'approved' : 'rejected',
    decidedBy: decision.by,
    decidedAt: decision.now,
    decisionNote: decision.note,
    version: campaign.version + 1,
  });
}

/** An admin cancels a pending, scheduled or active campaign; awards made so far stay. */
export function cancelCampaign(
  campaign: CampaignState,
  by: string,
  note: string | null,
  now: Temporal.Instant,
): CampaignState {
  const status = statusAt(campaign, now);
  if (status !== 'pending' && status !== 'scheduled' && status !== 'active') {
    fail(
      'incentives.campaign.not-open',
      'Only a pending, scheduled or active campaign is cancelled',
    );
  }
  return Object.freeze({
    ...campaign,
    status: 'cancelled',
    cancelledBy: by,
    cancelledAt: now,
    decisionNote: note ?? campaign.decisionNote,
    version: campaign.version + 1,
  });
}

/** The budget is spent: no more awards. */
export function exhaustCampaign(campaign: CampaignState): CampaignState {
  if (campaign.status !== 'approved') return campaign;
  return Object.freeze({ ...campaign, status: 'exhausted', version: campaign.version + 1 });
}

/** The kind's own audit/readable code. */
export const kindOf = (campaign: CampaignState): CampaignKind => campaign.rule.kind;
