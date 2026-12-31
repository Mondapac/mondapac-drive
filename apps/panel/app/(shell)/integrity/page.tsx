import { LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { namesFor } from '../../../src/deliveries/names.ts';
import { CasesTable } from '../../../src/integrity/cases-table.tsx';
import { SignalsTable } from '../../../src/integrity/signals-table.tsx';
import { TuningCounts } from '../../../src/integrity/tuning-counts.tsx';
import {
  INTEGRITY_PERMISSION,
  TABS,
  tabOf,
  type CaseSummary,
  type SignalTuning,
} from '../../../src/integrity/types.ts';
import { NoAccess } from '../../../src/ops/no-access.tsx';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('integrity.title') };
}

/** Days of shadow signals the tuning tab reads. */
const TUNING_DAYS = 7;

/**
 * Fraud and integrity review (handoff 99): the open cases a person must look at, the decided
 * ones, and the tuning view of what each signal would have flagged. Nothing on this page acts
 * on a courier by itself; a case is closed only by an admin's decision on its own page.
 */
export default async function IntegrityPage({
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
  const title = t('integrity.title');
  if (!keys.has(INTEGRITY_PERMISSION.caseView)) {
    return (
      <AdminShell session={session} activeId="integrity" title={title}>
        <NoAccess scope="integrity" />
      </AdminShell>
    );
  }
  const tab = tabOf((await searchParams)['tab']);
  const [cases, tuning, names] = await Promise.all([
    tab === 'tuning'
      ? Promise.resolve(null)
      : serverGet<{ readonly cases: readonly CaseSummary[] }>(
          `integrity/admin/cases?status=${tab}`,
        ),
    tab === 'tuning'
      ? serverGet<SignalTuning>(`integrity/admin/signals?days=${TUNING_DAYS}`)
      : Promise.resolve(null),
    namesFor(keys),
  ]);
  if (cases?.kind === 'signed-out' || tuning?.kind === 'signed-out') redirect('/session-ended');
  const failed = <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  return (
    <AdminShell session={session} activeId="integrity" title={title}>
      <div className="mb-4 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('integrity.intro')}</p>
        {keys.has('settings.market.view') ? (
          <p>
            <a
              className="inline-flex min-h-12 items-center font-medium text-link underline"
              href="/settings/integrity"
            >
              {t('integrity.settings-link')}
            </a>
          </p>
        ) : null}
      </div>
      <div className="mb-4">
        <Tabs
          label={t('integrity.tabs.label')}
          activeId={tab}
          items={TABS.map((id) => ({
            id,
            href: id === 'open' ? '/integrity' : `/integrity?tab=${id}`,
            label: t(`integrity.tabs.${id}`),
          }))}
        />
      </div>
      {tab === 'tuning' ? (
        tuning?.kind === 'ok' ? (
          <div className="flex flex-col gap-6">
            <p className="text-fg-muted">{t('integrity.tuning.intro', { days: TUNING_DAYS })}</p>
            <TuningCounts counts={tuning.body.counts} />
            <h2 className="text-lg font-semibold">{t('integrity.tuning.shadow-title')}</h2>
            <SignalsTable
              signals={tuning.body.shadow}
              caption={t('integrity.tuning.shadow-title')}
              courierNames={names.couriers}
              showCourier
              canViewDeliveries={keys.has('delivery.delivery.view')}
            />
          </div>
        ) : (
          failed
        )
      ) : cases?.kind === 'ok' ? (
        <CasesTable
          cases={cases.body.cases}
          courierNames={names.couriers}
          decided={tab === 'decided'}
        />
      ) : (
        failed
      )}
    </AdminShell>
  );
}
