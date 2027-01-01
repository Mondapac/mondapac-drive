import { Button, LinkButton, LoadError, Select, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../src/deliveries/names.ts';
import { ProblemsList } from '../../../src/feedback/problems-list.tsx';
import {
  feedbackApiPath,
  feedbackHref,
  parseFeedbackQuery,
  SUMMARY_PERIODS,
  TABS,
  TAKE,
  type FeedbackQuery,
} from '../../../src/feedback/query.ts';
import { RatingsList } from '../../../src/feedback/ratings-list.tsx';
import { RequestsList } from '../../../src/feedback/requests-list.tsx';
import { SummaryView } from '../../../src/feedback/summary-view.tsx';
import { TipsTable } from '../../../src/feedback/tips-table.tsx';
import {
  FEEDBACK_KEYS,
  RATING_TARGETS,
  type Page,
  type Problem,
  type Rating,
  type RatingSummary,
  type Tip,
  type WindowRequest,
} from '../../../src/feedback/types.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('feedback.title') };
}

/**
 * Ratings and feedback (package 95, `feedback.feedback.view`): the review list of low scores,
 * every rating, problem reports, requests for a new window, tips and a summary. The tab, the
 * filters and the page live in the URL (links and GET forms, no script).
 */
export default async function FeedbackPage({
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
  const title = t('feedback.title');
  if (!keys.has(FEEDBACK_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="feedback" />
      </AdminShell>
    );
  }
  const query = parseFeedbackQuery(await searchParams);
  const [result, names] = await Promise.all([
    serverGet<unknown>(feedbackApiPath(query)),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const zone = await getTimeZone();
  const courierNames = Object.fromEntries(names.couriers);
  const common = {
    courierNames,
    zone,
    canManage: keys.has(FEEDBACK_KEYS.manage),
    csrfToken: session.csrfToken,
  };
  const content = (body: unknown) => {
    switch (query.tab) {
      case 'summary':
        return <SummaryView summary={body as RatingSummary} courierNames={courierNames} />;
      case 'problems':
        return <ProblemsList {...common} problems={(body as Page<Problem>).items} />;
      case 'requests':
        return <RequestsList {...common} requests={(body as Page<WindowRequest>).items} />;
      case 'tips':
        return (
          <TipsTable tips={(body as Page<Tip>).items} courierNames={courierNames} zone={zone} />
        );
      default:
        return <RatingsList {...common} empty={query.tab} ratings={(body as Page<Rating>).items} />;
    }
  };
  const total =
    result.kind === 'ok' && query.tab !== 'summary' ? (result.body as Page<unknown>).total : null;
  const select = (
    name: keyof FeedbackQuery,
    values: readonly string[],
    label: (value: string) => string,
    all: string | null,
  ) => (
    <Select
      name={name}
      label={t(`feedback.filter.${name}`)}
      defaultValue={String(query[name])}
      options={[
        ...(all === null ? [] : [{ value: '', label: all }]),
        ...values.map((value) => ({ value, label: label(value) })),
      ]}
    />
  );
  const status = (values: readonly string[], group: 'problem-status' | 'request-status') =>
    select(
      'status',
      values,
      (value) => (value === 'all' ? t('feedback.filter.all') : t(`feedback.${group}.${value}`)),
      null,
    );

  return (
    <AdminShell session={session} activeId="feedback" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="max-w-prose text-fg-muted">{t('feedback.intro')}</p>
        </div>
        <p className="mb-4 rounded-lg border border-line bg-muted p-3 text-sm">
          {t('feedback.fair-work')}
        </p>
        <div className="mb-4">
          <Tabs
            label={t('feedback.tabs-label')}
            activeId={query.tab}
            items={TABS.map((tab) => ({
              id: tab,
              href: feedbackHref({ tab }),
              label: t(`feedback.tab.${tab}`),
            }))}
          />
        </div>
        {query.tab === 'tips' ? (
          <p className="mb-3 max-w-prose text-sm text-fg-muted">{t('feedback.tips-note')}</p>
        ) : null}
        {query.tab === 'ratings' ||
        query.tab === 'problems' ||
        query.tab === 'requests' ||
        query.tab === 'summary' ? (
          <form
            method="get"
            action="/feedback"
            className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end"
          >
            <input type="hidden" name="tab" value={query.tab} />
            {query.tab === 'ratings' ? (
              <>
                {select(
                  'target',
                  RATING_TARGETS,
                  (value) => t(`feedback.from.${value}`),
                  t('feedback.filter.all'),
                )}
                {select(
                  'review',
                  ['open', 'closed', 'none'],
                  (value) => t(`feedback.review.${value}`),
                  t('feedback.filter.all'),
                )}
                {select(
                  'maxScore',
                  ['1', '2', '3', '4'],
                  (value) => t('feedback.filter.at-most', { score: Number(value) }),
                  t('feedback.filter.all'),
                )}
                {names.couriers.size === 0
                  ? null
                  : select(
                      'courier',
                      [...names.couriers.keys()],
                      (value) => courierNames[value] ?? value,
                      t('feedback.filter.all'),
                    )}
                {select(
                  'days',
                  ['7', '30', '90', '365'],
                  (value) => t('feedback.filter.last', { days: Number(value) }),
                  t('feedback.filter.any-time'),
                )}
              </>
            ) : null}
            {query.tab === 'problems' ? status(['open', 'closed', 'all'], 'problem-status') : null}
            {query.tab === 'requests'
              ? status(['sent', 'done', 'declined', 'all'], 'request-status')
              : null}
            {query.tab === 'summary'
              ? select(
                  'days',
                  SUMMARY_PERIODS,
                  (value) => t('feedback.filter.last', { days: Number(value) }),
                  null,
                )
              : null}
            <Button type="submit" variant="secondary">
              {t('feedback.filter.apply')}
            </Button>
          </form>
        ) : null}
        {result.kind === 'ok' ? (
          content(result.body)
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
        {total === null || (total <= TAKE && query.skip === 0) ? null : (
          <nav
            className="mt-4 flex flex-wrap items-center gap-3"
            aria-label={t('feedback.pages.label')}
          >
            <span className="text-sm text-fg-muted">
              {t('feedback.pages.range', {
                first: Math.min(query.skip + 1, total),
                last: Math.min(query.skip + TAKE, total),
                total,
              })}
            </span>
            {query.skip === 0 ? null : (
              <LinkButton
                variant="secondary"
                href={feedbackHref({ ...query, skip: Math.max(0, query.skip - TAKE) })}
              >
                {t('feedback.pages.previous')}
              </LinkButton>
            )}
            {query.skip + TAKE >= total ? null : (
              <LinkButton
                variant="secondary"
                href={feedbackHref({ ...query, skip: query.skip + TAKE })}
              >
                {t('feedback.pages.next')}
              </LinkButton>
            )}
          </nav>
        )}
      </NoticeProvider>
    </AdminShell>
  );
}
