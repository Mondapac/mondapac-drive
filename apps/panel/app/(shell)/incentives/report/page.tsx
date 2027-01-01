import { BackLink, Button, LoadError, TextField } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CostReportView } from '../../../../src/incentives/cost-report.tsx';
import {
  INCENTIVE_KEYS,
  isDate,
  type CostReport,
  type TierOverview,
} from '../../../../src/incentives/model.ts';
import { TiersCard } from '../../../../src/incentives/tiers-card.tsx';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incentives.report.title') };
}

/** The cost of incentives in a period (`?from=&to=`, by default this month). */
export default async function IncentivesReportPage({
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
  const title = t('incentives.report.title');
  if (!session.permissionKeys.includes(INCENTIVE_KEYS.view)) {
    return (
      <AdminShell session={session} activeId="incentives" title={title}>
        <NoAccess scope="incentives" />
      </AdminShell>
    );
  }
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const name of ['from', 'to']) {
    const value = params[name];
    if (typeof value === 'string' && isDate(value)) query.set(name, value);
  }
  const suffix = query.size === 0 ? '' : `?${query.toString()}`;
  const [read, tiers] = await Promise.all([
    serverGet<CostReport>(`incentives/admin/report${suffix}`),
    serverGet<TierOverview>('incentives/admin/tiers'),
  ]);
  if (read.kind === 'signed-out' || tiers.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell session={session} activeId="incentives" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <BackLink href="/incentives" label={t('incentives.title')} />
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('incentives.report.intro')}</p>
      </div>
      <div className="flex flex-col gap-4">
        <form method="get" action="/incentives/report" className="flex flex-wrap items-end gap-3">
          <TextField
            type="date"
            name="from"
            label={t('incentives.form.from')}
            defaultValue={read.kind === 'ok' ? read.body.from : (query.get('from') ?? '')}
          />
          <TextField
            type="date"
            name="to"
            label={t('incentives.form.to')}
            defaultValue={read.kind === 'ok' ? read.body.to : (query.get('to') ?? '')}
          />
          <Button type="submit" variant="secondary">
            {t('incentives.report.show')}
          </Button>
        </form>
        {read.kind === 'ok' ? (
          <CostReportView report={read.body} />
        ) : (
          <LoadError message={t('incentives.report.load-error')} retryLabel={t('load.retry')} />
        )}
        {tiers.kind === 'ok' ? <TiersCard tiers={tiers.body} /> : null}
      </div>
    </AdminShell>
  );
}
