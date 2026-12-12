import { Badge, Card, EmptyState, StatCard, StatGrid } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { DecisionButton } from '../fleet/decision-button.tsx';
import type { FleetCourier } from '../fleet/types.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatInstant, formatInstantInZone, shortInstant } from '../shared/format.ts';
import { ageParts } from './presence.ts';
import { MESSAGE_MAX_LENGTH, type CourierMessageList, type CourierPerformance } from './types.ts';
import { dayLabel, clockLabel, endClock } from './shifts/week.ts';
import type { PlannedShift, ShiftPlanWeek } from './types.ts';

/** The message dialog of one courier (fleet.courier.message): POST `{ text }`, 1..500 characters. */
export async function MessageButton({
  courierId,
  csrfToken,
}: {
  readonly courierId: string;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('courier-profile');
  return (
    <DecisionButton
      errorScope="courier-profile"
      path={`fleet/admin/couriers/${courierId}/messages`}
      csrfToken={csrfToken}
      copy={{
        button: t('message.button'),
        title: t('message.title'),
        body: t('message.body'),
        action: t('message.action'),
        done: t('message.done'),
      }}
      fields={[
        {
          kind: 'text',
          name: 'text',
          label: t('message.label'),
          help: t('message.hint', { max: MESSAGE_MAX_LENGTH }),
          maxLength: MESSAGE_MAX_LENGTH,
        },
      ]}
    />
  );
}

/** The force-offline dialog of one courier (fleet.courier.decide), with a reason. */
export async function ForceOfflineButton({
  courierId,
  csrfToken,
}: {
  readonly courierId: string;
  readonly csrfToken: string;
}) {
  const t = await getTranslations('courier-profile');
  return (
    <DecisionButton
      destructive
      errorScope="courier-profile"
      path={`fleet/admin/couriers/${courierId}/force-offline`}
      csrfToken={csrfToken}
      copy={{
        button: t('offline.button'),
        title: t('offline.title'),
        body: t('offline.body'),
        action: t('offline.action'),
        done: t('offline.done'),
      }}
      fields={[
        {
          kind: 'select',
          name: 'reason',
          label: t('offline.reason'),
          placeholder: t('offline.choose'),
          options: (
            ['shift-ended', 'vehicle-problem', 'document-expired', 'conduct', 'other'] as const
          ).map((value) => ({ value, label: t(`offline.reasons.${value}`) })),
        },
      ]}
    />
  );
}

/** Seconds as "6 min" or "40 s", in the roster's words. */
async function duration(seconds: number | null): Promise<string> {
  if (seconds === null) return '-';
  const t = await getTranslations('roster.duration');
  const { unit, value } = ageParts(Math.round(seconds));
  return t(unit, { value });
}

function percent(rate: number | null, locale: string): string {
  return rate === null
    ? '-'
    : numberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(rate);
}

/** The performance KPIs of one courier for 7 or 30 days, with the window's switch. */
export async function PerformanceView({
  performance,
  courierId,
}: {
  readonly performance: CourierPerformance;
  readonly courierId: string;
}) {
  const t = await getTranslations('courier-profile.performance');
  const locale = await getLocale();
  const other = performance.days === 7 ? 30 : 7;
  const { offers, deliveries } = performance;
  const responded = offers.accepted + offers.declined + offers.expired;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="performance-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="performance-title" className="text-lg font-semibold">
          {t('title', { days: performance.days })}
        </h2>
        <a
          className="inline-flex min-h-12 items-center text-sm font-medium text-link underline"
          href={`/couriers/${courierId}?days=${other}`}
        >
          {t('switch', { days: other })}
        </a>
      </div>
      <StatGrid label={t('label', { days: performance.days })}>
        <StatCard
          icon="check"
          label={t('acceptance')}
          value={percent(performance.acceptanceRate, locale)}
          scope={
            responded === 0
              ? t('no-data')
              : t('acceptance-scope', { accepted: offers.accepted, total: responded })
          }
        />
        <StatCard
          icon="clock"
          label={t('on-time')}
          value={percent(performance.onTimeRate, locale)}
          scope={
            deliveries.withPromise === 0
              ? t('no-promise')
              : t('on-time-scope', { onTime: deliveries.onTime, total: deliveries.withPromise })
          }
        />
        <StatCard
          icon="clock"
          label={t('pickup')}
          value={await duration(performance.avgPickupSeconds)}
          scope={t('pickup-scope')}
        />
        <StatCard
          icon="clock"
          label={t('drop')}
          value={await duration(performance.avgDropSeconds)}
          scope={t('drop-scope')}
        />
        <StatCard
          icon="package"
          label={t('delivered')}
          value={String(deliveries.delivered)}
          scope={t('window', { days: performance.days })}
        />
        <StatCard
          icon="alert-triangle"
          label={t('failed')}
          value={String(deliveries.failed)}
          scope={t('window', { days: performance.days })}
          tone={deliveries.failed > 0 ? 'attention' : 'neutral'}
        />
      </StatGrid>
    </section>
  );
}

function Fact({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  );
}

/** "Now" (the delivery on board) and the courier's standing and terms. */
export async function NowAndDetails({
  courier,
  canViewDeliveries,
}: {
  readonly courier: FleetCourier;
  readonly canViewDeliveries: boolean;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={t('courier-profile.now.title')}>
        {courier.activeDeliveryId === null ? (
          <p className="text-fg-muted">
            {courier.shift === 'offline'
              ? t('courier-profile.now.offline')
              : t('courier-profile.now.none')}
          </p>
        ) : canViewDeliveries ? (
          <a
            className="inline-flex min-h-12 items-center font-medium text-link underline"
            href={`/deliveries/${courier.activeDeliveryId}`}
          >
            {t('courier-profile.now.delivery')}
          </a>
        ) : (
          <p>{t('courier-profile.now.on-delivery')}</p>
        )}
      </Card>
      <Card title={t('courier-profile.details.title')}>
        <dl className="grid gap-4 sm:grid-cols-2">
          <Fact label={t('fleet.label.terms')}>
            {t(`fleet.employment.${courier.employmentType}`)}
          </Fact>
          <Fact label={t('fleet.label.service-area')}>{courier.serviceAreaCode}</Fact>
          <Fact label={t('fleet.label.shift')}>
            {t(`fleet.shift.${courier.shift}`)}
            {courier.idleSince === null ? null : (
              <div className="text-xs text-fg-muted">
                {t('fleet.idle-since', { when: shortInstant(courier.idleSince, locale, timeZone) })}
              </div>
            )}
          </Fact>
          <Fact label={t('fleet.label.cold-chain')}>
            {courier.coldChainCapable ? t('fleet.yes') : t('fleet.no')}
          </Fact>
          <Fact label={t('fleet.label.tax')}>
            {courier.taxRegistered ? t('fleet.tax.registered') : t('fleet.tax.not-registered')}
          </Fact>
          <Fact label={t('fleet.label.joined')}>
            {formatInstant(courier.createdAt, locale, timeZone)}
          </Fact>
        </dl>
      </Card>
    </div>
  );
}

/** The last messages sent to the courier, newest first. */
export async function MessagesList({ list }: { readonly list: CourierMessageList }) {
  const t = await getTranslations('courier-profile.messages');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (list.items.length === 0) {
    return <EmptyState icon="mail" title={t('empty-title')} body={t('empty-body')} />;
  }
  return (
    <section aria-labelledby="messages-title" className="flex flex-col gap-3">
      <h2 id="messages-title" className="text-lg font-semibold">
        {t('title')}
      </h2>
      <ul className="flex flex-col divide-y divide-line-row rounded-lg border border-line bg-surface">
        {list.items.map((item) => (
          <li key={item.id} className="flex flex-col gap-1 p-4">
            <span className="whitespace-pre-wrap break-words">{item.text}</span>
            <span className="text-xs text-fg-muted">
              {formatInstant(item.sentAt, locale, timeZone)}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-fg-muted">{t('kept')}</p>
    </section>
  );
}

/** This week's plan of one employed courier: seven days with their shift or "Off". */
export async function CourierWeek({
  plan,
  courierId,
  accountId,
}: {
  readonly plan: ShiftPlanWeek;
  readonly courierId: string;
  readonly accountId: string;
}) {
  const t = await getTranslations('courier-profile.shifts');
  const locale = await getLocale();
  const mine = new Map<string, PlannedShift>();
  for (const shift of plan.shifts) {
    if (shift.courierId === courierId || shift.accountId === accountId) mine.set(shift.date, shift);
  }
  return (
    <Card title={t('title')}>
      <ul className="grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(9rem,1fr))]">
        {plan.days.map((date) => {
          const shift = mine.get(date);
          return (
            <li key={date} className="flex flex-col gap-1 rounded-md border border-line p-3">
              <span className="text-sm font-medium">{dayLabel(date, locale)}</span>
              {shift === undefined ? (
                <span className="text-fg-muted">{t('off')}</span>
              ) : (
                <>
                  <span className="tabular-nums">
                    {t('range', {
                      start: clockLabel(shift.start, locale),
                      end: endClock(shift.start, shift.minutes, locale),
                    })}
                  </span>
                  <span className="text-xs text-fg-muted">{shift.serviceAreaCode}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-fg-muted">
        {plan.publishedAt === null
          ? t('never-published')
          : t('published', {
              when: formatInstantInZone(plan.publishedAt, locale, plan.timeZone, plan.timeZone),
            })}
        {plan.changedSincePublish ? (
          <>
            {' '}
            <Badge tone="attention">{t('unpublished')}</Badge>
          </>
        ) : null}
      </p>
    </Card>
  );
}
