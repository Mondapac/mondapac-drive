import { formatMoney } from '../domain/format';
import { minutesOf } from '../domain/shift-plan';
import { t, type TranslationKey } from '../i18n';
import type { CampaignRule, CourierCampaign, DemandArea } from './schemas';

/** What a sentence about a campaign is written with. */
export interface Wording {
  readonly locale: string;
  readonly currency: string;
  /** Today in the Market's time zone, `YYYY-MM-DD`. */
  readonly today: string;
}

const TIER_NAMES: Readonly<Record<string, TranslationKey>> = {
  base: 'incentives.tiers.base',
  silver: 'incentives.tiers.silver',
  gold: 'incentives.tiers.gold',
};

/** A tier's name; a code this app does not know is shown as it is. */
export function tierName(code: string): string {
  const key = TIER_NAMES[code];
  return key ? t(key) : code;
}

/** A service area code as words: the API sends no area names (`city-centre` is "City Centre"). */
export function areaName(code: string): string {
  return code
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const noon = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** A calendar date as `5 January`, whatever the phone's zone. */
export function dateLabel(date: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(noon(date));
}

/** The last day of a campaign: "today", a weekday within the coming week, else the date. */
export function deadlineLabel(date: string, { today, locale }: Wording): string {
  const days = Math.round((noon(date) - noon(today)) / 86_400_000);
  if (days === 0) return t('incentives.today');
  if (days > 0 && days < 7) {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(noon(date));
  }
  return dateLabel(date, locale);
}

/** A wall-clock `HH:MM` of the Market as the locale writes it ("5 pm", "11:30 am"). */
export function clockLabel(time: string, locale: string): string {
  const minutes = minutesOf(time);
  return new Intl.DateTimeFormat(locale, {
    hour: 'numeric',
    ...(minutes % 60 === 0 ? {} : { minute: '2-digit' as const }),
    timeZone: 'UTC',
  }).format(Date.UTC(2000, 0, 1, 0, minutes));
}

function dailyWindow(schedule: CourierCampaign['schedule'], locale: string): string | null {
  if (!schedule.dailyFrom || !schedule.dailyTo) return null;
  return t('incentives.range', {
    from: clockLabel(schedule.dailyFrom, locale),
    to: clockLabel(schedule.dailyTo, locale),
  });
}

function money(amount: string, { currency, locale }: Wording): string {
  return formatMoney({ amount, currency }, locale);
}

function coreSentence(rule: CampaignRule, campaign: CourierCampaign, words: Wording): string {
  switch (rule.kind) {
    case 'peak':
      return t('incentives.rule.peak', { amount: money(rule.perDelivery, words) });
    case 'challenge':
      return t('incentives.rule.challenge', {
        count: rule.deliveries,
        date: deadlineLabel(campaign.schedule.to, words),
        reward: money(rule.reward, words),
      });
    case 'streak':
      return t(rule.minPerDay > 1 ? 'incentives.rule.streak' : 'incentives.rule.streakOne', {
        days: rule.days,
        min: rule.minPerDay,
        reward: money(rule.reward, words),
      });
    case 'guarantee':
      return t('incentives.rule.guarantee', { amount: money(rule.hourly, words) });
    case 'referral':
      return t('incentives.rule.referral', {
        count: rule.deliveries,
        days: rule.withinDays,
        reward: money(rule.reward, words),
      });
  }
}

const areaList = (codes: readonly string[]) => codes.map(areaName).join(', ');

/**
 * The rule in plain words. A peak bonus and an hourly minimum are about a place and a time, so
 * those are part of the sentence; for the others they are conditions (see `conditions`).
 */
export function ruleSentence(campaign: CourierCampaign, words: Wording): string {
  const { rule, schedule, areas } = campaign;
  let sentence = coreSentence(rule, campaign, words);
  if (rule.kind === 'peak' && areas.length > 0) {
    sentence = t('incentives.rule.inAreas', { rule: sentence, areas: areaList(areas) });
  }
  const window = dailyWindow(schedule, words.locale);
  if (window && (rule.kind === 'peak' || rule.kind === 'guarantee')) {
    sentence = t('incentives.rule.atTimes', { rule: sentence, time: window });
  }
  return sentence;
}

/** What else has to hold, then the dates: one short line each. */
export function conditions(campaign: CourierCampaign, words: Wording): string[] {
  const { rule, schedule, areas } = campaign;
  const lines: string[] = [];
  if (rule.kind === 'guarantee' && rule.minDeliveries > 0) {
    lines.push(t('incentives.condition.minDeliveries', { count: rule.minDeliveries }));
  }
  if (rule.kind !== 'peak' && areas.length > 0) {
    lines.push(t('incentives.condition.areas', { areas: areaList(areas) }));
  }
  const window = dailyWindow(schedule, words.locale);
  if (window && rule.kind !== 'peak' && rule.kind !== 'guarantee') {
    lines.push(t('incentives.condition.times', { time: window }));
  }
  if (schedule.weekdays.length > 0 && schedule.weekdays.length < 7) {
    const format = new Intl.DateTimeFormat(words.locale, { weekday: 'short', timeZone: 'UTC' });
    // 1 January 2024 was a Monday.
    const days = [...schedule.weekdays]
      .sort((a, b) => a - b)
      .map((weekday) => format.format(Date.UTC(2024, 0, weekday, 12)));
    lines.push(t('incentives.condition.weekdays', { days: days.join(', ') }));
  }
  lines.push(
    schedule.from === schedule.to
      ? dateLabel(schedule.from, words.locale)
      : t('incentives.range', {
          from: dateLabel(schedule.from, words.locale),
          to: dateLabel(schedule.to, words.locale),
        }),
  );
  return lines;
}

/** How far along, from 0 to 1. */
export function share(count: number, target: number): number {
  return target > 0 ? Math.min(1, Math.max(0, count / target)) : 1;
}

/** What the courier has done toward it, in words. */
export function progressLabel({ rule, progress }: CourierCampaign): string {
  const { count, target } = progress;
  if (rule.kind === 'streak') {
    return t('incentives.progress.days', { count, target: target ?? rule.days });
  }
  if (rule.kind === 'guarantee') return t('incentives.progress.guaranteeDays', { count });
  if (target === null) return t('incentives.progress.paid', { count });
  return t('incentives.progress.deliveries', { count, target });
}

/** Campaigns that count right now first, then the rest by start day. */
export function inOrder(campaigns: readonly CourierCampaign[]): CourierCampaign[] {
  return [...campaigns].sort(
    (a, b) =>
      Number(b.liveNow) - Number(a.liveNow) || a.schedule.from.localeCompare(b.schedule.from),
  );
}

const LEVEL_ORDER = { busy: 0, steady: 1, quiet: 2 } as const;

/** Busiest first; among equals, those paying a bonus now. */
export function busiestFirst(areas: readonly DemandArea[]): DemandArea[] {
  return [...areas].sort(
    (a, b) =>
      LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
      Number(b.bonusNow) - Number(a.bonusNow) ||
      a.code.localeCompare(b.code),
  );
}
