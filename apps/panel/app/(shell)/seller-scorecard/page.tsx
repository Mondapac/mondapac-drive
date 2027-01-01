import { LinkButton, LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { scorecardWithRatings } from '../../../src/feedback/pickup-rating-read.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import {
  parseScorecardQuery,
  SCORE_PERIODS,
  scorecardApiPath,
  scorecardHref,
  type Scorecard,
} from '../../../src/sellers/scorecard.ts';
import { ScorecardTable } from '../../../src/sellers/scorecard-table.tsx';
import { SELLER_KEYS } from '../../../src/sellers/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('sellers.scorecard.title') };
}

/**
 * The seller scorecard (package 101, `delivery.seller.view`): this week, last week or the last
 * 30 or 90 days, one row per seller. Says how ready gating stands, with a link to its settings,
 * and offers the same figures as a CSV file. The period and seller live in the URL.
 */
export default async function SellerScorecardPage({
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
  const title = t('sellers.scorecard.title');
  if (!new Set(session.permissionKeys).has(SELLER_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="sellers" />
      </AdminShell>
    );
  }
  const query = parseScorecardQuery(await searchParams);
  const result = await serverGet<Scorecard>(scorecardApiPath(query));
  if (result.kind === 'signed-out') redirect('/session-ended');
  const rated =
    result.kind === 'ok'
      ? await scorecardWithRatings(result.body, query.period, new Set(session.permissionKeys))
      : null;
  return (
    <AdminShell session={session} activeId="seller-scorecard" title={title}>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          <p className="text-fg-muted">{t('sellers.scorecard.intro')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <LinkButton variant="secondary" href="/sellers">
            {t('sellers.scorecard.all-sellers')}
          </LinkButton>
          <LinkButton variant="secondary" href={scorecardHref(query, '/export.csv')}>
            {t('sellers.scorecard.export')}
          </LinkButton>
        </div>
      </div>
      <div className="mb-4">
        <Tabs
          label={t('sellers.scorecard.period.label')}
          activeId={query.period}
          items={SCORE_PERIODS.map((period) => ({
            id: period,
            href: scorecardHref({ ...query, period }),
            label: t(`sellers.scorecard.period.${period}`),
          }))}
        />
      </div>
      {result.kind === 'ok' ? (
        <>
          <p role="status" className="mb-3 rounded-lg border border-line bg-muted p-3 text-sm">
            {t(`sellers.scorecard.gating.${result.body.sla.readyGating}`, {
              lead: result.body.sla.offerLeadMinutes,
            })}{' '}
            <a className="font-semibold text-link underline" href="/settings/seller-sla">
              {t('sellers.scorecard.gating.settings')}
            </a>
          </p>
          <p className="mb-3 text-sm text-fg-muted">
            {t('sellers.scorecard.period.range', {
              first: result.body.period.firstDay,
              last: result.body.period.lastDay,
            })}{' '}
            {t('sellers.scorecard.targets', {
              prep: result.body.sla.prepOnTimeTargetPercent,
              notReady: result.body.sla.notReadyMaxPercent,
              wait: result.body.sla.waitTargetMinutes,
              tolerance: result.body.latePickupMinutes,
            })}
          </p>
          {result.body.truncated ? (
            <p role="status" className="mb-3 rounded-lg border border-line bg-muted p-3 text-sm">
              {t('sellers.scorecard.truncated')}
            </p>
          ) : null}
          <ScorecardTable
            scores={(rated ?? result.body).scores}
            searching={query.seller !== null}
          />
        </>
      ) : (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      )}
    </AdminShell>
  );
}
