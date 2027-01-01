import { BackLink, Badge, DashboardCard, LinkButton, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { IssueStatementButton } from '../../../../../src/billing/issue-button.tsx';
import { periodText, rangeText } from '../../../../../src/billing/labels.ts';
import {
  CreditsSummary,
  LinesTable,
  ReconciliationView,
  StatementTotals,
  TaxLinesTable,
} from '../../../../../src/billing/statement-view.tsx';
import {
  BILLING_KEYS,
  LINES_PAGE_SIZE,
  type LinePage,
  type StatementDetail,
} from '../../../../../src/billing/types.ts';
import { namesFor } from '../../../../../src/deliveries/names.ts';
import { NoAccess } from '../../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../../src/ops/notice.tsx';
import { StatementPayment } from '../../../../../src/payments/statement-payment.tsx';
import { UUID } from '../../../../../src/ops/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { shortId } from '../../../../../src/shared/short-id.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('billing.detail.title') };
}

const LINK = 'inline-flex min-h-12 items-center font-medium text-link underline';

/**
 * One statement (package 67): totals, tax lines by kind, the check against checkout fees, the
 * credits, and the fee lines page by page. Export and Issue sit in the header; Issue shows only
 * with `billing.statement.issue` and waits until the period has ended.
 */
export default async function StatementPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly statementId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { statementId: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const statementId = rawId.toLowerCase();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  if (!keys.has(BILLING_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={t('billing.detail.title')}>
        <NoAccess scope="billing" />
      </AdminShell>
    );
  }
  const rawPage = (await searchParams)['page'];
  const page = Math.min(
    1000,
    Math.max(1, Math.floor(Number(typeof rawPage === 'string' ? rawPage : 1)) || 1),
  );
  const [detail, lines, names] = await Promise.all([
    serverGet<StatementDetail>(`billing/admin/statements/${statementId}`),
    serverGet<LinePage>(
      `billing/admin/statements/${statementId}/lines?page=${page}&pageSize=${LINES_PAGE_SIZE}`,
    ),
    namesFor(keys),
  ]);
  if (detail.kind === 'signed-out' || lines.kind === 'signed-out') redirect('/session-ended');
  if (detail.kind === 'not-found') notFound();
  const back = <BackLink href="/billing" label={t('billing.back')} />;
  if (detail.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="settlement" title={t('billing.detail.title')}>
        {back}
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const statement = detail.body;
  const locale = await getLocale();
  const heading = periodText(statement.period, statement.periodStart, locale, (values) =>
    t('billing.period.week-of', values),
  );
  const open = statement.periodEnded === false;
  const pageCount =
    lines.kind === 'ok' ? Math.max(1, Math.ceil(lines.body.total / lines.body.pageSize)) : 1;
  const here = `/billing/statements/${statementId}`;
  return (
    <AdminShell session={session} activeId="settlement" title={heading}>
      <NoticeProvider>
        {back}
        <div className="mb-4 mt-2 flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-3 break-words text-2xl font-semibold">
              {heading}
              <Badge tone={statement.status === 'issued' ? 'success' : 'neutral'}>
                {t(`billing.status.${statement.status}`)}
              </Badge>
            </h1>
            <p className="text-fg-muted">
              {rangeText(statement.periodStart, statement.periodEnd, locale)}
              {' · '}
              {names.merchants.get(statement.merchantId) ?? shortId(statement.merchantId)}
            </p>
            {statement.status === 'draft' ? (
              <p className="text-sm text-fg-muted">{t('billing.detail.draft-note')}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <LinkButton variant="secondary" href={`${here}/export.csv`} download>
              {t('billing.detail.download')}
            </LinkButton>
            {statement.status === 'draft' && keys.has(BILLING_KEYS.issue) ? (
              <IssueStatementButton
                statementId={statement.id}
                version={statement.version}
                periodOpen={open}
                csrfToken={session.csrfToken}
              />
            ) : null}
          </div>
        </div>
        <div className="mb-6">
          <StatementTotals detail={statement} />
        </div>
        <StatementPayment
          statementId={statement.id}
          merchantId={statement.merchantId}
          issued={statement.status === 'issued'}
          permissionKeys={session.permissionKeys}
          csrfToken={session.csrfToken}
        />
        <div className="grid gap-6 xl:grid-cols-2">
          <DashboardCard
            id="statement-tax"
            title={t('billing.tax.title', { tax: statement.taxLabel })}
            scope={t('billing.tax.scope')}
          >
            <div className="p-4">
              <TaxLinesTable detail={statement} />
            </div>
          </DashboardCard>
          <DashboardCard
            id="statement-credits"
            title={t('billing.credits.title')}
            scope={t('billing.credits.scope')}
          >
            <div className="p-4">
              <CreditsSummary detail={statement} />
            </div>
          </DashboardCard>
        </div>
        <div className="mt-6">
          <DashboardCard
            id="statement-recon"
            title={t('billing.recon.title')}
            scope={t('billing.recon.scope')}
          >
            <div className="p-4">
              <ReconciliationView detail={statement} />
            </div>
          </DashboardCard>
        </div>
        <section aria-labelledby="statement-lines" className="mt-6 flex flex-col gap-3">
          <h2 id="statement-lines" className="text-lg font-semibold">
            {t('billing.lines.title')}
          </h2>
          {lines.kind === 'ok' ? (
            <>
              <LinesTable
                lines={lines.body.lines}
                currency={statement.currency}
                taxLabel={statement.taxLabel}
              />
              {pageCount > 1 ? (
                <nav
                  aria-label={t('billing.lines.pages')}
                  className="flex flex-wrap items-center gap-4"
                >
                  {page > 1 ? (
                    <a className={LINK} href={`${here}?page=${page - 1}`}>
                      {t('billing.lines.previous')}
                    </a>
                  ) : null}
                  <span className="text-sm text-fg-muted" aria-current="page">
                    {t('billing.lines.page', { page, count: pageCount, total: lines.body.total })}
                  </span>
                  {page < pageCount ? (
                    <a className={LINK} href={`${here}?page=${page + 1}`}>
                      {t('billing.lines.next')}
                    </a>
                  ) : null}
                </nav>
              ) : null}
            </>
          ) : (
            <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
          )}
        </section>
      </NoticeProvider>
    </AdminShell>
  );
}
