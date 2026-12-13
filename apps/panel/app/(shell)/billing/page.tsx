import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { PrepareStatementButton } from '../../../src/billing/prepare-dialog.tsx';
import { todayIn } from '../../../src/billing/period.ts';
import { StatementsTable } from '../../../src/billing/statements-table.tsx';
import { BILLING_KEYS, type StatementList } from '../../../src/billing/types.ts';
import { namesFor } from '../../../src/deliveries/names.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../src/ops/notice.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { shortId } from '../../../src/shared/short-id.ts';

const TABS = ['all', 'draft', 'issued'] as const;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('billing.title') };
}

/**
 * Settlement with the marketplace (package 67, `billing.statement.view`): the statements of
 * Drive's delivery fees, as Draft, Issued or All. A draft is prepared for a week or month here
 * (`billing.statement.prepare`) and opened to check, export and issue.
 */
export default async function BillingPage({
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
  const title = t('billing.title');
  if (!keys.has(BILLING_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="home" title={title}>
        <NoAccess scope="billing" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const rawTab = typeof query['tab'] === 'string' ? query['tab'] : 'all';
  const tab = TABS.find((entry) => entry === rawTab) ?? 'all';
  const [result, names] = await Promise.all([
    serverGet<StatementList>('billing/admin/statements'),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const statements = result.kind === 'ok' ? result.body.statements : [];
  const count = (entry: (typeof TABS)[number]) =>
    entry === 'all' ? statements.length : statements.filter((row) => row.status === entry).length;
  const shown = tab === 'all' ? statements : statements.filter((row) => row.status === tab);
  // The marketplace is the one merchant; ids of statements stand in when its name cannot be read.
  const merchantIds = [
    ...new Set([...names.merchants.keys(), ...statements.map((row) => row.merchantId)]),
  ];
  const options = merchantIds.map((id) => ({ id, name: names.merchants.get(id) ?? shortId(id) }));
  const prepare = typeof query['prepare'] === 'string' && query['prepare'] === '1';
  return (
    <AdminShell session={session} activeId="settlement" title={title}>
      <NoticeProvider>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="text-fg-muted">{t('billing.intro')}</p>
          </div>
          {keys.has(BILLING_KEYS.prepare) ? (
            <PrepareStatementButton
              merchants={options}
              today={todayIn(await getTimeZone())}
              csrfToken={session.csrfToken}
              initialOpen={prepare}
            />
          ) : null}
        </div>
        {result.kind === 'ok' ? (
          <>
            <div className="mb-4">
              <Tabs
                label={t('billing.tabs.label')}
                activeId={tab}
                items={[...TABS].map((id) => ({
                  id,
                  href: id === 'all' ? '/billing' : `/billing?tab=${id}`,
                  label: t('billing.tabs.with-count', {
                    label: t(`billing.tabs.${id}`),
                    count: count(id),
                  }),
                }))}
              />
            </div>
            <StatementsTable
              statements={shown}
              merchants={names.merchants}
              emptyBody={tab === 'all' ? t('billing.empty.body') : t('billing.empty.tab-body')}
            />
          </>
        ) : (
          <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
        )}
      </NoticeProvider>
    </AdminShell>
  );
}
