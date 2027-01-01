'use client';

import { Badge, Banner, type BadgeTone } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import {
  dateText,
  moneyText,
  ruleValues,
  spentPercent,
  weekdayText,
  type Campaign,
  type CampaignRule,
  type CampaignSchedule,
  type CampaignStatus,
  type IncentivesState,
} from './model.ts';

const STATUS_TONE: Readonly<Record<CampaignStatus, BadgeTone>> = {
  pending: 'attention',
  scheduled: 'info',
  active: 'success',
  ended: 'neutral',
  exhausted: 'attention',
  rejected: 'critical',
  cancelled: 'neutral',
};

export function StatusBadge({ status }: { readonly status: CampaignStatus }) {
  const t = useTranslations('incentives');
  return <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>;
}

/** What the section's state means for couriers and money. */
export function StateBanner({ state }: { readonly state: IncentivesState }) {
  const t = useTranslations('incentives.state');
  return (
    <Banner tone={state === 'on' ? 'success' : state === 'shadow' ? 'info' : 'attention'}>
      {t(state)}{' '}
      <a className="font-medium underline" href="/settings/incentives">
        {t('settings')}
      </a>
    </Banner>
  );
}

/** Spent against the budget: the figures say it, the bar only repeats them. */
export function BudgetBar({ campaign }: { readonly campaign: Pick<Campaign, 'spent' | 'budget'> }) {
  const t = useTranslations('incentives');
  const locale = useLocale();
  const { spent, budget } = campaign;
  const percent = spentPercent(spent, budget);
  const text = t('spent-of', {
    spent: moneyText(spent.amount, spent.currency, locale),
    budget: moneyText(budget.amount, budget.currency, locale),
  });
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <span className="tabular-nums">{text}</span>
      <div
        role="progressbar"
        aria-label={t('budget-used')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={text}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={`h-full rounded-full ${percent >= 90 ? 'bg-attention-fg' : 'bg-accent'}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

export function ScheduleText({ schedule }: { readonly schedule: CampaignSchedule }) {
  const t = useTranslations('incentives');
  const locale = useLocale();
  return (
    <span className="flex flex-col">
      <span className="tabular-nums">
        {t('dates', {
          from: dateText(schedule.from, locale),
          to: dateText(schedule.to, locale),
        })}
      </span>
      <span className="text-sm text-fg-muted">
        {schedule.dailyFrom === null || schedule.dailyTo === null
          ? t('all-day')
          : t('daily', { from: schedule.dailyFrom, to: schedule.dailyTo })}
        {', '}
        {schedule.weekdays.length === 0
          ? t('every-day')
          : schedule.weekdays.map((day) => weekdayText(day, locale)).join(', ')}
      </span>
    </span>
  );
}

export function RuleSentence({
  rule,
  currency,
}: {
  readonly rule: CampaignRule;
  readonly currency: string;
}) {
  const t = useTranslations('incentives.rule');
  const locale = useLocale();
  return <>{t(rule.kind, ruleValues(rule, currency, locale))}</>;
}
