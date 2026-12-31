import { LoadError } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { firstReportPage, reportPagePath } from '../../../src/reports/pages.ts';
import { filterQuery, parseReportFilter } from '../../../src/reports/report.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('reports.title') };
}

/**
 * The bare Reports address (package 71's one page, and old links to it): the first page of the
 * Reports group the session may open (package 108), with the same period and area.
 */
export default async function ReportsPage({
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
  const first = firstReportPage(session.permissionKeys);
  if (first === null) {
    return (
      <AdminShell session={session} activeId="reports-deliveries" title={t('reports.title')}>
        <NoAccess scope="reports" />
      </AdminShell>
    );
  }
  redirect(`${reportPagePath(first)}${filterQuery(parseReportFilter(await searchParams))}`);
}
