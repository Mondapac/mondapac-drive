'use client';

import { Badge, Banner, Button, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { messageFor } from '../../ops/errors.ts';
import { useNotice } from '../../ops/notice.tsx';
import { formatInstantInZone } from '../../shared/format.ts';
import type { CopyWeekResult, PlannedShift, PublishedWeek, ShiftPlanWeek } from '../types.ts';
import { CoverageCard } from './coverage.tsx';
import { ShiftDialog, type ShiftTarget } from './shift-dialog.tsx';
import { clockLabel, dayLabel, endClock, longDayLabel } from './week.ts';

/**
 * The week's grid, employed couriers by seven days. A cell opens the shift dialog (for a holder of
 * `fleet.shift-plan.manage`, on a week that has not ended); "Copy last week" fills empty days from
 * the week before; "Publish to couriers" makes the week what the courier app shows. The plan is
 * read-only past its week or without the key. Clicking a day heading picks the coverage day.
 */
export function ShiftGrid({
  plan,
  names,
  areas,
  csrfToken,
  canManage,
  previousWeek,
  initialDay,
}: {
  readonly plan: ShiftPlanWeek;
  /** Courier names by identity account id; a missing one shows the short id. */
  readonly names: Readonly<Record<string, string>>;
  /** Service areas the dialog and filter may use. */
  readonly areas: readonly string[];
  readonly csrfToken: string;
  readonly canManage: boolean;
  /** The Monday a week before this one: the source of "Copy last week". */
  readonly previousWeek: string;
  readonly initialDay: number;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotice();
  const [day, setDay] = useState(Math.min(Math.max(initialDay, 0), plan.days.length - 1));
  const [target, setTarget] = useState<ShiftTarget | null>(null);
  const [busy, setBusy] = useState<'copy' | 'publish' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const editable = canManage && !plan.past;

  const byCell = new Map<string, PlannedShift>();
  for (const shift of plan.shifts) byCell.set(`${shift.courierId}|${shift.date}`, shift);
  const nameOf = (accountId: string, courierId: string) =>
    names[accountId] ?? t('fleet.courier-ref', { id: courierId.slice(-8).toUpperCase() });

  async function run(kind: 'copy' | 'publish'): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setProblem(null);
    if (kind === 'copy') {
      const result = await callApi<CopyWeekResult>(
        'POST',
        'fleet/admin/shift-plans/copy',
        { from: previousWeek, to: plan.week },
        csrfToken,
      );
      if (result.ok) {
        notify({
          tone: 'success',
          text: t('shift-plans.copy.done', {
            copied: result.body.copied,
            skipped: result.body.skipped,
          }),
        });
      } else setProblem(messageFor(t, result.failure.code, 'shift-plans'));
    } else {
      const result = await callApi<PublishedWeek>(
        'POST',
        'fleet/admin/shift-plans/publish',
        { week: plan.week },
        csrfToken,
      );
      if (result.ok) {
        notify({
          tone: 'success',
          text: t('shift-plans.publish.done', { couriers: result.body.couriers }),
        });
      } else setProblem(messageFor(t, result.failure.code, 'shift-plans'));
    }
    inFlight.current = false;
    setBusy(null);
    router.refresh();
  }

  const selectedDate = plan.days[day] ?? plan.days[0] ?? plan.week;
  const coverage = plan.coverage.find((entry) => entry.date === selectedDate);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <p className="flex flex-wrap items-center gap-2 text-sm text-fg-secondary">
          {plan.publishedAt === null
            ? t('shift-plans.status.never-published')
            : t('shift-plans.status.published', {
                when: formatInstantInZone(plan.publishedAt, locale, plan.timeZone, plan.timeZone),
              })}
          {plan.changedSincePublish ? (
            <Badge tone="attention">{t('shift-plans.status.unpublished')}</Badge>
          ) : null}
        </p>
        {editable ? (
          <div className="ms-auto flex flex-wrap gap-3">
            <Button
              variant="secondary"
              onClick={() => void run('copy')}
              loading={busy === 'copy'}
              disabled={busy !== null}
            >
              {t('shift-plans.copy.button')}
            </Button>
            <Button
              onClick={() => void run('publish')}
              loading={busy === 'publish'}
              disabled={busy !== null}
            >
              {t('shift-plans.publish.button')}
            </Button>
          </div>
        ) : null}
      </div>
      {plan.past ? <Banner tone="info">{t('shift-plans.past')}</Banner> : null}
      {canManage ? null : <Banner tone="info">{t('shift-plans.read-only')}</Banner>}
      {problem === null ? null : <Banner tone="critical">{problem}</Banner>}

      {plan.couriers.length === 0 ? (
        <EmptyState
          icon="users"
          title={t('shift-plans.empty.title')}
          body={t('shift-plans.empty.body')}
        />
      ) : (
        <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
          <table className="w-full min-w-176 text-start text-sm">
            <caption className="sr-only">{t('shift-plans.table-caption')}</caption>
            <thead className="bg-muted text-fg-muted">
              <tr>
                <th scope="col" className="px-4 py-3 text-start font-medium">
                  {t('shift-plans.label.courier')}
                </th>
                {plan.days.map((date, index) => (
                  <th key={date} scope="col" className="px-2 py-1 text-start font-medium">
                    <button
                      type="button"
                      aria-pressed={index === day}
                      aria-label={t('shift-plans.pick-day', { day: longDayLabel(date, locale) })}
                      onClick={() => setDay(index)}
                      className={`min-h-12 w-full rounded-md px-2 text-start focus-visible:outline-2 focus-visible:outline-focus ${index === day ? 'bg-selected font-semibold text-fg underline' : ''}`}
                    >
                      {dayLabel(date, locale)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-row">
              {plan.couriers.map((courier) => {
                const name = nameOf(courier.accountId, courier.courierId);
                return (
                  <tr key={courier.courierId}>
                    <th scope="row" className="px-4 py-2 text-start font-normal">
                      <a
                        className="break-words font-medium text-link underline"
                        href={`/couriers/${courier.courierId}`}
                      >
                        {name}
                      </a>
                      <div className="text-xs text-fg-muted">{courier.serviceAreaCode}</div>
                    </th>
                    {plan.days.map((date) => {
                      const shift = byCell.get(`${courier.courierId}|${date}`) ?? null;
                      const when = longDayLabel(date, locale);
                      const text =
                        shift === null
                          ? null
                          : t('shift-plans.range', {
                              start: clockLabel(shift.start, locale),
                              end: endClock(shift.start, shift.minutes, locale),
                            });
                      return (
                        <td key={date} className="px-1 py-1 align-top">
                          {editable ? (
                            <button
                              type="button"
                              onClick={() => setTarget({ courier, name, date, shift })}
                              aria-label={
                                shift === null
                                  ? t('shift-plans.cell-add', { name, day: when })
                                  : t('shift-plans.cell-edit', {
                                      name,
                                      day: when,
                                      range: text ?? '',
                                    })
                              }
                              className={`flex min-h-12 w-full flex-col items-start justify-center rounded-md border px-2 py-1 text-start focus-visible:outline-2 focus-visible:outline-focus ${shift === null ? 'border-dashed border-line-input text-fg-muted' : 'border-info-border bg-info-bg text-info-fg'}`}
                            >
                              {shift === null ? (
                                <span aria-hidden="true">+</span>
                              ) : (
                                <>
                                  <span className="tabular-nums">{text}</span>
                                  <span className="text-xs">{shift.serviceAreaCode}</span>
                                </>
                              )}
                            </button>
                          ) : (
                            <div className="flex min-h-12 flex-col justify-center px-2 py-1">
                              {shift === null ? (
                                <span className="text-fg-muted">{t('shift-plans.off')}</span>
                              ) : (
                                <>
                                  <span className="tabular-nums">{text}</span>
                                  <span className="text-xs text-fg-muted">
                                    {shift.serviceAreaCode}
                                  </span>
                                </>
                              )}
                            </div>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <CoverageCard date={selectedDate} hours={coverage?.hours ?? []} />

      {target === null ? null : (
        <ShiftDialog
          key={`${target.courier.courierId}-${target.date}`}
          target={target}
          areas={areas}
          csrfToken={csrfToken}
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}
