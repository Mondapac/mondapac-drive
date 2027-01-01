import { BackLink, Button, LoadError, Select } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { ShiftGrid } from '../../../../src/couriers/shifts/shift-grid.tsx';
import { addDays, dayLabel, isMonday } from '../../../../src/couriers/shifts/week.ts';
import { COURIER_KEYS, type ShiftPlanWeek } from '../../../../src/couriers/types.ts';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { ForecastGapStrip } from '../../../../src/forecast/gap-strip.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { dateFormat } from '../../../../src/shared/intl.ts';

const AREA = /^[a-z0-9][a-z0-9-]{0,63}$/;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('shift-plans.title') };
}

const one = (value: string | string[] | undefined): string | null =>
  typeof value === 'string' ? value : null;

/** The weekly plan of employed couriers (`fleet.courier.view`; edits need `fleet.shift-plan.manage`). */
export default async function ShiftPlansPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('shift-plans.title');
  if (!keys.has(COURIER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="shift-plans" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const rawWeek = one(query['week']);
  const week = rawWeek !== null && isMonday(rawWeek) ? rawWeek : null;
  const rawArea = one(query['serviceArea']);
  const area = rawArea !== null && AREA.test(rawArea) ? rawArea : null;
  const params = new URLSearchParams();
  if (week !== null) params.set('week', week);
  if (area !== null) params.set('serviceArea', area);
  const text = params.toString();
  const unfiltered = new URLSearchParams();
  if (week !== null) unfiltered.set('week', week);
  const [result, whole, names] = await Promise.all([
    serverGet<ShiftPlanWeek>(`fleet/admin/shift-plans${text === '' ? '' : `?${text}`}`),
    // The area list comes from the unfiltered week, or the filter would hide its own options.
    area === null
      ? Promise.resolve(null)
      : serverGet<ShiftPlanWeek>(
          `fleet/admin/shift-plans${unfiltered.size === 0 ? '' : `?${unfiltered.toString()}`}`,
        ),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const locale = await getLocale();

  let body;
  let heading = t('shift-plans.title');
  if (result.kind === 'ok') {
    const plan = result.body;
    const source = whole?.kind === 'ok' ? whole.body : plan;
    const areas = [
      ...new Set([
        ...source.couriers.map((courier) => courier.serviceAreaCode),
        ...source.shifts.map((shift) => shift.serviceAreaCode),
        ...(area === null ? [] : [area]),
      ]),
    ].sort();
    const previous = addDays(plan.week, -7);
    const next = addDays(plan.week, 7);
    const areaQuery = area === null ? '' : `&serviceArea=${area}`;
    const href = (weekStart: string | null) =>
      weekStart === null
        ? `/couriers/shifts${area === null ? '' : `?serviceArea=${area}`}`
        : `/couriers/shifts?week=${weekStart}${areaQuery}`;
    const today = dateFormat('en-CA', {
      timeZone: plan.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const todayIndex = plan.days.indexOf(today);
    heading = t('shift-plans.week-of', { date: dayLabel(plan.week, locale) });
    body = (
      <>
        <div className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-2">
          <nav
            aria-label={t('shift-plans.week-nav')}
            className="flex flex-wrap items-center gap-x-4"
          >
            {previous === null ? null : (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={href(previous)}
              >
                {t('shift-plans.previous')}
              </a>
            )}
            <a
              className="inline-flex min-h-12 items-center font-medium text-link underline"
              href={href(null)}
            >
              {t('shift-plans.this-week')}
            </a>
            {next === null ? null : (
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={href(next)}
              >
                {t('shift-plans.next')}
              </a>
            )}
          </nav>
          <form method="get" action="/couriers/shifts" className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="week" value={plan.week} />
            <div className="min-w-48">
              <Select
                name="serviceArea"
                label={t('roster.filter.area')}
                placeholder={t('roster.filter.all-areas')}
                defaultValue={area ?? ''}
                options={areas.map((code) => ({ value: code, label: code }))}
              />
            </div>
            <Button type="submit" variant="secondary">
              {t('roster.filter.apply')}
            </Button>
          </form>
        </div>
        <ForecastGapStrip keys={keys} area={area} />
        <ShiftGrid
          plan={plan}
          names={Object.fromEntries(names.couriers)}
          areas={areas}
          csrfToken={session.csrfToken}
          canManage={keys.has(COURIER_KEYS.shiftPlanManage)}
          previousWeek={previous ?? plan.week}
          initialDay={todayIndex < 0 ? 0 : todayIndex}
        />
      </>
    );
  } else {
    body = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }

  return (
    <AdminShell session={session} activeId="shifts" title={title}>
      <BackLink href="/couriers" label={t('shift-plans.back')} />
      <NoticeProvider>
        <div className="mb-4 mt-2 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{result.kind === 'ok' ? heading : t('shift-plans.intro')}</p>
          {result.kind === 'ok' ? <p className="text-fg-muted">{t('shift-plans.intro')}</p> : null}
        </div>
        {body}
      </NoticeProvider>
    </AdminShell>
  );
}
