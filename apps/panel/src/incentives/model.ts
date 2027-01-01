// Courier incentives (handoff 98): the API's answer shapes as the panel reads them
// (apps/api/src/modules/incentives/contracts/http.ts) and the small rules the screens show them
// by. Amounts are integer minor units as text; dates `YYYY-MM-DD` and times `HH:MM` of the
// Market's clock.

import { exponentOf, formatMoney } from '../ops/money.ts';
import { toMinorUnits } from '../payouts/amount.ts';
import type { SectionPage } from '../settings/types.ts';
import { scaledText } from '../settings/units.ts';
import { dateFormat } from '../shared/intl.ts';

export const INCENTIVE_KEYS = {
  view: 'incentives.campaign.view',
  manage: 'incentives.campaign.manage',
  approve: 'incentives.campaign.approve',
} as const;

export type IncentivesState = 'off' | 'shadow' | 'on';
export type CampaignKind = 'peak' | 'challenge' | 'streak' | 'guarantee' | 'referral';
export const CAMPAIGN_KINDS: readonly CampaignKind[] = [
  'peak',
  'challenge',
  'streak',
  'guarantee',
  'referral',
];
export type CampaignStatus =
  'pending' | 'scheduled' | 'active' | 'ended' | 'exhausted' | 'rejected' | 'cancelled';

export interface Money {
  readonly amount: string;
  readonly currency: string;
}

export type CampaignRule =
  | { readonly kind: 'peak'; readonly perDelivery: string }
  | { readonly kind: 'challenge'; readonly deliveries: number; readonly reward: string }
  | {
      readonly kind: 'streak';
      readonly days: number;
      readonly minPerDay: number;
      readonly reward: string;
    }
  | { readonly kind: 'guarantee'; readonly hourly: string; readonly minDeliveries: number }
  | {
      readonly kind: 'referral';
      readonly deliveries: number;
      readonly withinDays: number;
      readonly reward: string;
    };

export interface CampaignSchedule {
  readonly from: string;
  readonly to: string;
  readonly dailyFrom: string | null;
  readonly dailyTo: string | null;
  readonly weekdays: readonly number[];
}

export interface NewCampaign {
  readonly name: string;
  readonly rule: CampaignRule;
  readonly schedule: CampaignSchedule;
  readonly areas: readonly string[];
  readonly budget: string;
}

export interface Campaign {
  readonly id: string;
  readonly name: string;
  readonly status: CampaignStatus;
  readonly rule: CampaignRule;
  readonly schedule: CampaignSchedule;
  readonly areas: readonly string[];
  readonly budget: Money;
  readonly spent: Money;
  readonly awards: number;
  readonly couriers: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly decidedBy: string | null;
  readonly decidedAt: string | null;
  readonly decisionNote: string | null;
  readonly cancelledBy: string | null;
  readonly cancelledAt: string | null;
}

export interface CampaignList {
  readonly state: IncentivesState;
  readonly currency: string;
  readonly campaigns: readonly Campaign[];
  readonly nextCursor: string | null;
}

export interface Award {
  readonly id: string;
  readonly campaignId: string;
  readonly courierId: string;
  readonly amount: Money;
  readonly mode: 'shadow' | 'granted';
  readonly reason: string;
  readonly localDate: string;
  readonly recordedAt: string;
}

export interface AwardList {
  readonly awards: readonly Award[];
  readonly nextCursor: string | null;
}

export interface CostReport {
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

export interface TierOverview {
  readonly enabled: boolean;
  readonly windowDays: number;
  readonly levels: readonly {
    readonly code: string;
    readonly rank: number;
    readonly minDeliveries: number;
    readonly earlyBookingMinutes: number;
    readonly couriers: number;
  }[];
}

// The list's tabs. The API filters by one status, so a tab reads each of its statuses.

export const LIST_TABS = {
  pending: ['pending'],
  running: ['active', 'scheduled'],
  finished: ['ended', 'exhausted'],
  closed: ['rejected', 'cancelled'],
} as const satisfies Record<string, readonly CampaignStatus[]>;
export type ListTab = keyof typeof LIST_TABS;

export function tabOf(raw: string | string[] | undefined): ListTab {
  return typeof raw === 'string' && Object.hasOwn(LIST_TABS, raw) ? (raw as ListTab) : 'running';
}

const CURSOR = /^[A-Za-z0-9_=.:-]{1,200}$/u;

export function cursorOf(raw: string | string[] | undefined): string | null {
  return typeof raw === 'string' && CURSOR.test(raw) ? raw : null;
}

export function campaignsPath(status: CampaignStatus, cursor: string | null): string {
  const query = new URLSearchParams({ status, limit: '50' });
  if (cursor !== null) query.set('cursor', cursor);
  return `incentives/admin/campaigns?${query.toString()}`;
}

/** Newest first across the statuses of a tab. */
export function newestFirst(campaigns: readonly Campaign[]): readonly Campaign[] {
  return [...campaigns].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const isCampaignId = (value: string) => ID.test(value);

/** Whether a campaign can still be cancelled. */
export function cancellable(status: CampaignStatus): boolean {
  return status === 'pending' || status === 'scheduled' || status === 'active';
}

// Display.

export const moneyText = (amount: string, currency: string, locale: string) =>
  formatMoney({ amount, currency }, locale);

/** Spent as a whole percent of the budget, 0 to 100. Integer arithmetic only. */
export function spentPercent(spent: Money, budget: Money): number {
  const whole = /^\d{1,18}$/u;
  if (!whole.test(spent.amount) || !whole.test(budget.amount) || BigInt(budget.amount) === 0n) {
    return 0;
  }
  const percent = Number((BigInt(spent.amount) * 100n) / BigInt(budget.amount));
  return Math.min(100, percent);
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
export const isDate = (value: string) => DATE.test(value);

/** A calendar date ("3 Jan 2027"): it has no zone, so it is formatted in UTC. */
export function dateText(date: string, locale: string): string {
  const at = new Date(`${date}T00:00:00Z`);
  if (!DATE.test(date) || Number.isNaN(at.getTime())) return '-';
  return dateFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(at);
}

/** The short name of an ISO weekday (1 Monday to 7 Sunday). */
export function weekdayText(day: number, locale: string): string {
  // 2024-01-01 is a Monday.
  return dateFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, 0, day)),
  );
}

/** Today in the Market's zone as `YYYY-MM-DD`. */
export function todayIn(zone: string, now: Date): string {
  const parts = dateFormat('en', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: zone,
  }).formatToParts(now);
  const of = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${of('year')}-${of('month')}-${of('day')}`;
}

/** Days from `from` to `to`, both included; 0 when either is malformed or `to` is earlier. */
export function daysIn(from: string, to: string): number {
  if (!DATE.test(from) || !DATE.test(to)) return 0;
  const span = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
  return Number.isNaN(span) || span < 0 ? 0 : span + 1;
}

// The new campaign form, from Settings > Incentives.

export interface Bound {
  readonly default: number | null;
  readonly min: number;
  readonly max: number | null;
}

export interface RuleFieldSpec {
  readonly id:
    | 'perDelivery'
    | 'deliveries'
    | 'reward'
    | 'days'
    | 'minPerDay'
    | 'hourly'
    | 'minDeliveries'
    | 'withinDays';
  readonly money: boolean;
}

export const RULE_FIELDS: Readonly<Record<CampaignKind, readonly RuleFieldSpec[]>> = {
  peak: [{ id: 'perDelivery', money: true }],
  challenge: [
    { id: 'deliveries', money: false },
    { id: 'reward', money: true },
  ],
  streak: [
    { id: 'days', money: false },
    { id: 'minPerDay', money: false },
    { id: 'reward', money: true },
  ],
  guarantee: [
    { id: 'hourly', money: true },
    { id: 'minDeliveries', money: false },
  ],
  referral: [
    { id: 'deliveries', money: false },
    { id: 'withinDays', money: false },
    { id: 'reward', money: true },
  ],
};

export interface FormSettings {
  readonly kinds: readonly CampaignKind[];
  /** By `<kind>.<field>`. */
  readonly bounds: Readonly<Record<string, Bound>>;
  readonly maxCampaignBudget: number | null;
  readonly maxCampaignDays: number | null;
  readonly areas: readonly string[];
}

/** What the form may offer when the role cannot read the settings: the API still checks it all. */
export const OPEN_SETTINGS: FormSettings = {
  kinds: CAMPAIGN_KINDS,
  bounds: {},
  maxCampaignBudget: null,
  maxCampaignDays: null,
  areas: [],
};

export function formSettingsOf(page: SectionPage): FormSettings {
  const value = (path: string) => page.leaves.find((leaf) => leaf.path === path)?.value;
  const number = (path: string) => {
    const found = value(`incentives.${path}`);
    return typeof found === 'number' ? found : null;
  };
  const bounds: Record<string, Bound> = {};
  for (const kind of CAMPAIGN_KINDS) {
    for (const field of RULE_FIELDS[kind]) {
      const base = `${kind}.${field.id}`;
      bounds[base] = {
        default: number(`${base}.default`),
        min: number(`${base}.min`) ?? 1,
        max: number(`${base}.max`),
      };
    }
  }
  return {
    kinds: CAMPAIGN_KINDS.filter((kind) => value(`incentives.kinds.${kind}`) !== false),
    bounds,
    maxCampaignBudget: number('limits.maxCampaignBudget'),
    maxCampaignDays: number('limits.maxCampaignDays'),
    areas: page.context.areas.map((area) => area.code),
  };
}

export interface Draft {
  readonly name: string;
  readonly kind: CampaignKind;
  /** The rule fields' text by `<kind>.<field>`; money in major units. */
  readonly rule: Readonly<Record<string, string>>;
  readonly from: string;
  readonly to: string;
  readonly dailyFrom: string;
  readonly dailyTo: string;
  readonly weekdays: readonly number[];
  readonly areas: readonly string[];
  readonly budget: string;
}

/** The rule fields of every kind, prefilled with the section's defaults. */
export function ruleDefaults(settings: FormSettings, currency: string): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const kind of CAMPAIGN_KINDS) {
    for (const field of RULE_FIELDS[kind]) {
      const key = `${kind}.${field.id}`;
      const value = settings.bounds[key]?.default ?? null;
      texts[key] = value === null ? '' : scaledText(value, field.money ? exponentOf(currency) : 0);
    }
  }
  return texts;
}

export type FieldProblem =
  'name' | 'amount' | 'amount-max' | 'count' | 'date' | 'date-order' | 'days-max' | 'daily';

export type Built =
  | { readonly ok: true; readonly campaign: NewCampaign }
  | { readonly ok: false; readonly problems: Readonly<Record<string, FieldProblem>> };

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;

/** The API body of a draft, or the fields that are wrong. The API checks every rule again. */
export function buildCampaign(draft: Draft, settings: FormSettings, currency: string): Built {
  const problems: Record<string, FieldProblem> = {};
  const name = draft.name.trim();
  if (name.length < 3 || name.length > 60) problems['name'] = 'name';

  const rule: Record<string, string | number> = { kind: draft.kind };
  for (const field of RULE_FIELDS[draft.kind]) {
    const key = `${draft.kind}.${field.id}`;
    const text = (draft.rule[key] ?? '').trim();
    const bound = settings.bounds[key];
    if (field.money) {
      const minor = toMinorUnits(text, currency, 'credit');
      if (minor === null) problems[key] = 'amount';
      else if (bound?.max != null && BigInt(minor) > BigInt(bound.max)) {
        problems[key] = 'amount-max';
      } else rule[field.id] = minor;
    } else {
      const count = /^\d{1,5}$/u.test(text) ? Number(text) : 0;
      if (count < (bound?.min ?? 1) || (bound?.max != null && count > bound.max)) {
        problems[key] = 'count';
      } else rule[field.id] = count;
    }
  }

  if (!DATE.test(draft.from)) problems['from'] = 'date';
  if (!DATE.test(draft.to)) problems['to'] = 'date';
  if (problems['from'] === undefined && problems['to'] === undefined) {
    const days = daysIn(draft.from, draft.to);
    if (days === 0) problems['to'] = 'date-order';
    else if (settings.maxCampaignDays !== null && days > settings.maxCampaignDays) {
      problems['to'] = 'days-max';
    }
  }
  const allDay = draft.dailyFrom === '' && draft.dailyTo === '';
  if (
    !allDay &&
    !(TIME.test(draft.dailyFrom) && TIME.test(draft.dailyTo) && draft.dailyFrom < draft.dailyTo)
  ) {
    problems['dailyTo'] = 'daily';
  }

  const budget = toMinorUnits(draft.budget, currency, 'credit');
  if (budget === null) problems['budget'] = 'amount';
  else if (
    settings.maxCampaignBudget !== null &&
    BigInt(budget) > BigInt(settings.maxCampaignBudget)
  ) {
    problems['budget'] = 'amount-max';
  }

  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return {
    ok: true,
    campaign: {
      name,
      rule: rule as unknown as CampaignRule,
      schedule: {
        from: draft.from,
        to: draft.to,
        dailyFrom: allDay ? null : draft.dailyFrom,
        dailyTo: allDay ? null : draft.dailyTo,
        weekdays: [...draft.weekdays].sort((a, b) => a - b),
      },
      areas: [...draft.areas],
      budget: budget as string,
    },
  };
}

/** The values a rule's sentence needs: counts as they are, amounts formatted. */
export function ruleValues(
  rule: CampaignRule,
  currency: string,
  locale: string,
): Record<string, string | number> {
  const money = (amount: string) => moneyText(amount, currency, locale);
  switch (rule.kind) {
    case 'peak':
      return { amount: money(rule.perDelivery) };
    case 'challenge':
      return { amount: money(rule.reward), deliveries: rule.deliveries };
    case 'streak':
      return { amount: money(rule.reward), days: rule.days, minPerDay: rule.minPerDay };
    case 'guarantee':
      return { amount: money(rule.hourly), minDeliveries: rule.minDeliveries };
    case 'referral':
      return {
        amount: money(rule.reward),
        deliveries: rule.deliveries,
        withinDays: rule.withinDays,
      };
  }
}

/** What earned an award: its message key and the part the API adds after the colon. */
export function reasonOf(reason: string): { readonly key: string; readonly detail: string } {
  const [head = '', detail = ''] = reason.split(':', 2);
  const known = ['delivery', 'day', 'challenge', 'streak', 'referral'];
  return { key: known.includes(head) ? head : 'other', detail };
}
