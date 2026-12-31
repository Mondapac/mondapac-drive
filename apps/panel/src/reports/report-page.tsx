import 'server-only';
import { Banner, LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AiSuggestion } from '../ai/ai-suggestion.tsx';
import { aiAvailable } from '../ai/load.ts';
import { NoAccess } from '../ops/no-access.tsx';
import { AdminShell } from '../server/admin-shell.tsx';
import { requireSession, type AdminSession } from '../server/session.ts';
import { loadReport } from './load.ts';
import {
  mayExport,
  maySeeCard,
  maySeeReportPage,
  reportNavId,
  reportPage,
  reportPagePath,
  type ReportPageId,
} from './pages.ts';
import {
  MAX_CUSTOM_DAYS,
  RANGES,
  filterQuery,
  parseReportFilter,
  periodProblem,
  reportHref,
  type Report,
  type ReportFilter,
} from './report.ts';

// What every page of the Reports group shares (package 108), as the marketplace admin's
// `analytics-page.tsx` and `analytics-frame.tsx`: who may open it (the menu's own rule), its place
// in the shell, the period and area kept in the page's own address, Export where the page has a
// file, the period line and the footer; between them, the page's cards.

export type ReportSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The browser tab says where the page is: "Reports / Service quality". */
export async function reportMetadata(pageId: ReportPageId) {
  const t = await getTranslations();
  return {
    title: t('reports.page-name', { page: t(`nav.reports-pages.${pageId}`) }),
  };
}

/** What a page's cards are drawn with. */
export interface ReportCardsContext {
  readonly report: Report;
  readonly session: AdminSession;
  readonly locale: string;
  /** Whether the session sees one card of this page (the rule the API checks again). */
  readonly may: (card: string) => boolean;
}

/** The range links, the area, the custom dates and Export, as plain GET forms and links. */
async function Controls({
  path,
  filter,
  report,
  canExport,
}: {
  readonly path: string;
  readonly filter: ReportFilter;
  readonly report: Report | null;
  readonly canExport: boolean;
}) {
  const t = await getTranslations();
  const areas = report?.serviceAreaCodes ?? [];
  const field =
    'min-h-10 rounded-md border border-line-control bg-surface px-3 text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label={t('reports.range.label')}>
          <ul className="flex rounded-md border border-line-control bg-surface p-0.5">
            {RANGES.filter((option) => option !== 'custom').map((option) => (
              <li key={option}>
                <a
                  href={reportHref(path, filter, { range: option })}
                  aria-current={option === filter.range ? 'page' : undefined}
                  className={`inline-flex min-h-10 items-center rounded px-3 text-sm font-medium ${option === filter.range ? 'bg-selected text-link' : 'text-fg-secondary hover:bg-muted hover:text-fg'}`}
                >
                  {t(`reports.range.${option}`)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        {areas.length > 1 ? (
          <form method="get" action={path} className="flex items-center gap-2">
            <input type="hidden" name="range" value={filter.range} />
            {filter.range === 'custom' && filter.from !== null && filter.to !== null ? (
              <>
                <input type="hidden" name="from" value={filter.from} />
                <input type="hidden" name="to" value={filter.to} />
              </>
            ) : null}
            <label htmlFor="report-area" className="text-sm text-fg-secondary">
              {t('reports.area.label')}
            </label>
            <select id="report-area" name="area" defaultValue={filter.area ?? ''} className={field}>
              <option value="">{t('reports.area.all')}</option>
              {areas.map((area) => (
                <option key={area} value={area}>
                  {area}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="min-h-10 rounded-md border border-line-control px-3 text-sm font-medium hover:bg-muted"
            >
              {t('reports.apply')}
            </button>
          </form>
        ) : null}
        {canExport && report !== null ? (
          <a
            href={`/reports/export.csv${filterQuery(filter)}`}
            className="inline-flex min-h-10 items-center rounded-md bg-accent px-4 text-sm font-medium text-on-accent hover:bg-accent-hover"
            download
          >
            {t('reports.export')}
          </a>
        ) : null}
      </div>
      <form
        method="get"
        action={path}
        className="flex flex-wrap items-end gap-2"
        aria-label={t('reports.custom.label')}
      >
        <input type="hidden" name="range" value="custom" />
        {filter.area === null ? null : <input type="hidden" name="area" value={filter.area} />}
        <div className="flex flex-col gap-1">
          <label htmlFor="report-from" className="text-xs text-fg-muted">
            {t('reports.custom.from')}
          </label>
          <input
            id="report-from"
            type="date"
            name="from"
            required
            defaultValue={filter.from ?? report?.period.firstDay ?? ''}
            className={field}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="report-to" className="text-xs text-fg-muted">
            {t('reports.custom.to')}
          </label>
          <input
            id="report-to"
            type="date"
            name="to"
            required
            defaultValue={filter.to ?? report?.period.lastDay ?? ''}
            className={field}
          />
        </div>
        <button
          type="submit"
          className="min-h-10 rounded-md border border-line-control px-3 text-sm font-medium hover:bg-muted"
        >
          {t('reports.custom.show')}
        </button>
      </form>
    </div>
  );
}

/**
 * One page of the Reports group: the session check by the page's own rule, the one report read
 * with only the parts the page shows, and the frame around its cards. A refused period shows one
 * line, a failed read says so; the AI summary (package 84) sits on the page that names it.
 */
export async function renderReportPage({
  pageId,
  searchParams,
  aiSummary = false,
  children,
}: {
  readonly pageId: ReportPageId;
  readonly searchParams: ReportSearchParams;
  /** Whether the page offers the AI summary of the period, while the API offers it. */
  readonly aiSummary?: boolean;
  readonly children: (context: ReportCardsContext) => ReactNode;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const page = reportPage(pageId);
  const path = reportPagePath(pageId);
  const title = t(`nav.reports-pages.${pageId}`);
  const keys = new Set(session.permissionKeys);
  const shell = { session, activeId: reportNavId(pageId), title };
  if (!maySeeReportPage(pageId, keys)) {
    return (
      <AdminShell {...shell}>
        <NoAccess scope="reports" />
      </AdminShell>
    );
  }
  const locale = await getLocale();
  const filter = parseReportFilter(await searchParams);
  const problem = periodProblem(filter);
  const [loaded, aiOn] = await Promise.all([
    problem === null ? loadReport(keys, filter, page.sections) : Promise.resolve(null),
    problem === null && aiSummary
      ? aiAvailable('reporting/admin/report/ai-summary/status')
      : Promise.resolve(false),
  ]);
  if (loaded?.kind === 'signed-out') redirect('/session-ended');
  const data = loaded?.kind === 'ok' ? loaded.value : null;
  return (
    <AdminShell {...shell}>
      <section
        aria-label={t('reports.page-name', { page: title })}
        className="flex min-w-0 flex-col gap-6"
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t(`reports.pages.${pageId}.intro`)}</p>
        </div>
        <Controls path={path} filter={filter} report={data} canExport={mayExport(pageId, keys)} />

        {problem === null ? null : (
          <Banner tone="critical" title={t('reports.problem.title')}>
            {t(`reports.problem.${problem}`, { days: MAX_CUSTOM_DAYS })}
          </Banner>
        )}
        {loaded !== null && loaded.kind !== 'ok' ? (
          <LoadError message={t('reports.error')} retryLabel={t('load.retry')} />
        ) : null}

        {data === null ? null : (
          <>
            <p className="text-sm text-fg-secondary">
              {t('reports.period', {
                first: data.period.firstDay,
                last: data.period.lastDay,
                area: data.serviceAreaCode ?? t('reports.area.all'),
              })}
            </p>
            {aiOn ? (
              <AiSuggestion
                kind="report-summary"
                path="reporting/admin/report/ai-summary"
                body={{
                  range: filter.range,
                  ...(filter.range === 'custom' ? { from: filter.from, to: filter.to } : {}),
                  ...(filter.area === null ? {} : { area: filter.area }),
                }}
                csrfToken={session.csrfToken}
              />
            ) : null}
            {children({
              report: data,
              session,
              locale,
              may: (card) => maySeeCard(pageId, card, keys),
            })}
            <p className="text-xs text-fg-muted">
              {t('reports.footer', {
                zone: data.timezone,
                at: new Intl.DateTimeFormat(locale, {
                  hour: 'numeric',
                  minute: '2-digit',
                  timeZone: data.timezone,
                }).format(new Date(data.generatedAt)),
              })}
            </p>
          </>
        )}
      </section>
    </AdminShell>
  );
}
