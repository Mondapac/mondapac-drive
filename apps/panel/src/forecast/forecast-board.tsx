'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  LinkButton,
  StatCard,
  StatGrid,
  Tabs,
} from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { messageFor } from '../ops/errors.ts';
import { useNotice } from '../ops/notice.tsx';
import {
  busySlots,
  coveredBy,
  endOf,
  shadeOf,
  totalsOf,
  type Forecast,
  type ForecastGap,
  type OpenShift,
} from './model.ts';

const SHADE = [
  'bg-transparent',
  'bg-info-bg/40',
  'bg-info-bg/70',
  'bg-info-bg',
  'bg-accent/40',
] as const;

/**
 * The forecast of the horizon, one day at a time (handoff 100): expected deliveries per slot,
 * the couriers they need, the couriers booked, and the gaps. A gap opens as a shift for gig
 * couriers in one click while the forecast is on; in shadow the page only shows. Taking an open
 * shift is the courier's choice, and nobody is penalised for leaving one.
 */
export function ForecastBoard({
  forecast,
  canManage,
  csrfToken,
}: {
  readonly forecast: Forecast;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('forecast');
  const tAll = useTranslations();
  const router = useRouter();
  const notify = useNotice();
  const [dayIndex, setDayIndex] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);
  const day = forecast.days[dayIndex] ?? forecast.days[0];
  const area = forecast.serviceAreaCode;
  const acts = forecast.state === 'on';

  async function post(key: string, path: string, body: unknown, done: string): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    setProblem(null);
    const result = await callApi('POST', path, body, csrfToken);
    inFlight.current = false;
    setBusy(null);
    if (!result.ok) {
      setProblem(messageFor(tAll, result.failure.code, 'forecast'));
      return;
    }
    notify({ tone: 'success', text: done });
    router.refresh();
  }

  const open = (gap: ForecastGap) =>
    area === null
      ? undefined
      : post(
          `gap-${gap.date}-${gap.start}`,
          'forecasting/admin/open-shifts',
          {
            serviceAreaCode: area,
            date: gap.date,
            start: gap.start,
            minutes: gap.minutes,
            wanted: gap.wanted,
          },
          t('open-shift.opened'),
        );
  const cancel = (shift: OpenShift) =>
    post(
      `cancel-${shift.id}`,
      `forecasting/admin/open-shifts/${shift.id}/cancel`,
      {},
      t('open-shift.cancelled'),
    );

  if (forecast.state === 'off') {
    return (
      <EmptyState
        icon="bar-chart"
        size="card"
        title={t('off.title')}
        body={t('off.body')}
        action={
          <LinkButton href="/settings/forecasting" variant="secondary">
            {t('off.settings')}
          </LinkButton>
        }
      />
    );
  }
  if (day === undefined) {
    return (
      <EmptyState icon="bar-chart" size="card" title={t('empty.title')} body={t('empty.body')} />
    );
  }
  const totals = totalsOf(day, forecast.slotMinutes);
  const rows = busySlots(day);
  const peak = Math.max(0, ...rows.map((slot) => slot.expected));
  const shifts = forecast.openShifts.filter((shift) => shift.status === 'open');

  return (
    <div className="flex flex-col gap-4">
      {forecast.state === 'shadow' ? <Banner tone="info">{t('shadow')}</Banner> : null}
      {forecast.areas.some((item) => item.method !== 'seasonal') ? (
        <Banner tone="attention">
          {t('thin', {
            areas: forecast.areas
              .filter((item) => item.method !== 'seasonal')
              .map((item) => item.serviceAreaCode)
              .join(', '),
          })}
        </Banner>
      ) : null}
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      <Tabs
        label={t('days')}
        activeId={day.date}
        items={forecast.days.map((item) => ({
          id: item.date,
          label: item.date === forecast.today ? t('today', { date: item.date }) : item.date,
        }))}
        onSelect={(id) =>
          setDayIndex(
            Math.max(
              0,
              forecast.days.findIndex((d) => d.date === id),
            ),
          )
        }
      />
      {day.event === null ? null : (
        <p className="text-sm text-fg-muted">
          <Badge tone="info">
            {t('event', { label: day.event.label, percent: day.event.percent })}
          </Badge>
        </p>
      )}
      <StatGrid label={t('totals')}>
        <StatCard
          icon="package"
          label={t('stat.expected')}
          value={String(totals.expected)}
          scope={t('stat.day')}
        />
        <StatCard
          icon="users"
          label={t('stat.peak')}
          value={String(totals.peakSuggested)}
          scope={t('stat.peak-scope', { per: forecast.deliveriesPerCourierHour })}
        />
        <StatCard
          icon="clock"
          label={t('stat.short')}
          value={String(totals.missingCourierHours)}
          scope={t('stat.short-scope', { slots: totals.shortSlots })}
          tone={totals.shortSlots > 0 ? 'attention' : 'neutral'}
        />
        <StatCard
          icon="list-checks"
          label={t('stat.open')}
          value={String(shifts.length)}
          scope={t('stat.open-scope')}
        />
      </StatGrid>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title={t('slots.title', { minutes: forecast.slotMinutes })} flush>
          {rows.length === 0 ? (
            <p className="p-5 text-fg-muted">{t('slots.none')}</p>
          ) : (
            <div className="max-h-[36rem] overflow-x-auto overflow-y-auto">
              <table className="w-full text-start text-sm">
                <thead className="sticky top-0 bg-muted text-fg-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t('slots.time')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      {t('slots.expected')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      {t('slots.suggested')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      {t('slots.booked')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-end font-medium">
                      {t('slots.gap')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row">
                  {rows.map((slot) => (
                    <tr key={slot.start}>
                      <th scope="row" className="px-4 py-2 text-start font-medium tabular-nums">
                        {slot.start}
                      </th>
                      <td
                        className={`px-4 py-2 text-end tabular-nums ${SHADE[shadeOf(slot.expected, peak)]}`}
                      >
                        {slot.expected}
                      </td>
                      <td className="px-4 py-2 text-end tabular-nums">{slot.suggested}</td>
                      <td className="px-4 py-2 text-end tabular-nums">{slot.booked}</td>
                      <td className="px-4 py-2 text-end">
                        {slot.gap > 0 ? (
                          <Badge tone="attention">{t('slots.short', { count: slot.gap })}</Badge>
                        ) : (
                          <span className="text-fg-muted">{t('slots.covered')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <div className="flex flex-col gap-4">
          <Card title={t('gaps.title')}>
            {day.gaps.length === 0 ? (
              <p className="text-fg-muted">{t('gaps.none')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line-row">
                {day.gaps.map((gap) => {
                  const covered = area === null ? undefined : coveredBy(gap, area, shifts);
                  const key = `gap-${gap.date}-${gap.start}`;
                  return (
                    <li
                      key={key}
                      className="flex flex-wrap items-center justify-between gap-3 py-3"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium tabular-nums">
                          {gap.start}–{endOf(gap.start, gap.minutes)}
                        </span>
                        <span className="text-sm text-fg-muted">
                          {t('gaps.wanted', { count: gap.wanted })}
                        </span>
                      </span>
                      {covered !== undefined ? (
                        <Badge tone="success">
                          {t('gaps.posted', { taken: covered.taken, wanted: covered.wanted })}
                        </Badge>
                      ) : canManage && acts && area !== null ? (
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => void open(gap)}
                        >
                          {busy === key ? t('open-shift.opening') : t('open-shift.open')}
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            {canManage && day.gaps.length > 0 && (!acts || area === null) ? (
              <p className="text-sm text-fg-muted">
                {acts ? t('gaps.pick-area') : t('gaps.shadow')}
              </p>
            ) : null}
          </Card>
          <Card title={t('open-shift.title')}>
            {shifts.length === 0 ? (
              <p className="text-fg-muted">{t('open-shift.none')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line-row">
                {shifts.map((shift) => (
                  <li
                    key={shift.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <span className="flex flex-col">
                      <span className="font-medium tabular-nums">
                        {shift.date} {shift.start}–{endOf(shift.start, shift.minutes)}
                      </span>
                      <span className="text-sm text-fg-muted">
                        {t('open-shift.line', {
                          area: shift.serviceAreaCode,
                          taken: shift.taken,
                          wanted: shift.wanted,
                        })}
                      </span>
                    </span>
                    {canManage ? (
                      <Button
                        type="button"
                        variant="secondary"
                        disabled={busy !== null}
                        onClick={() => void cancel(shift)}
                      >
                        {busy === `cancel-${shift.id}`
                          ? t('open-shift.cancelling')
                          : t('open-shift.cancel')}
                      </Button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm text-fg-muted">{t('open-shift.fair')}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
