import { Badge, BackLink, LoadError } from '@mondapac-drive/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import { fleetIdsByAccount } from '../../../../src/fleet/fleet-ids.ts';
import { DecideCaseButton } from '../../../../src/integrity/decide-case.tsx';
import { SignalsTable } from '../../../../src/integrity/signals-table.tsx';
import { INTEGRITY_PERMISSION, type CaseDetail } from '../../../../src/integrity/types.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { NoticeProvider } from '../../../../src/ops/notice.tsx';
import { UUID } from '../../../../src/ops/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { formatInstant } from '../../../../src/shared/format.ts';
import { shortId } from '../../../../src/shared/short-id.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('integrity.case.title') };
}

/**
 * One courier's case: score, every signal with its evidence, and the decision. Opening it is
 * audited by the API. An admin with `integrity.case.decide` closes it with a reason; nothing
 * else changes the courier (handoff 89 rule 5).
 */
export default async function IntegrityCasePage({
  params,
}: {
  readonly params: Promise<{ readonly caseId: string }>;
}) {
  const { caseId: rawId } = await params;
  if (!UUID.test(rawId)) notFound();
  const caseId = rawId.toLowerCase();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = new Set(session.permissionKeys);
  const title = t('integrity.case.title');
  if (!keys.has(INTEGRITY_PERMISSION.caseView)) {
    return (
      <AdminShell session={session} activeId="integrity" title={title}>
        <NoAccess scope="integrity" />
      </AdminShell>
    );
  }
  const [detail, names, fleetIds] = await Promise.all([
    serverGet<CaseDetail>(`integrity/admin/cases/${caseId}`),
    namesFor(keys),
    fleetIdsByAccount(keys),
  ]);
  if (detail.kind === 'signed-out') redirect('/session-ended');
  if (detail.kind === 'not-found') notFound();
  const back = <BackLink href="/integrity" label={t('integrity.case.back')} />;
  if (detail.kind !== 'ok') {
    return (
      <AdminShell session={session} activeId="integrity" title={title}>
        {back}
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const row = detail.body;
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  const name = names.couriers.get(row.courierId) ?? shortId(row.courierId);
  const fleetId = fleetIds.get(row.courierId) ?? null;
  const facts: readonly (readonly [string, string])[] = [
    [t('integrity.label.score'), String(row.score)],
    [t('integrity.label.signals'), String(row.signalCount)],
    [t('integrity.label.opened-at'), formatInstant(row.openedAt, locale, timeZone)],
    [t('integrity.label.last-signal'), formatInstant(row.lastSignalAt, locale, timeZone)],
    ...(row.status === 'decided'
      ? ([
          [
            t('integrity.label.decision'),
            row.decision === null ? '-' : t(`integrity.decision.${row.decision}`),
          ],
          [t('integrity.label.decided-at'), formatInstant(row.decidedAt, locale, timeZone)],
          [t('integrity.label.decided-by'), row.decidedBy === null ? '-' : shortId(row.decidedBy)],
          ...(row.photoProofUntil === null
            ? []
            : [
                [
                  t('integrity.label.photo-until'),
                  formatInstant(row.photoProofUntil, locale, timeZone),
                ] as const,
              ]),
        ] as const)
      : []),
  ];
  return (
    <AdminShell session={session} activeId="integrity" title={title}>
      <NoticeProvider>
        {back}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
              {t('integrity.case.heading', { name })}
              {row.high ? <Badge tone="critical">{t('integrity.high')}</Badge> : null}
              <Badge tone={row.status === 'open' ? 'attention' : 'neutral'}>
                {t(`integrity.status.${row.status}`)}
              </Badge>
            </h1>
            <p className="text-fg-muted">{t('integrity.case.intro')}</p>
            {fleetId !== null ? (
              <p>
                <a
                  className="inline-flex min-h-12 items-center font-medium text-link underline"
                  href={`/couriers/${fleetId}`}
                >
                  {t('integrity.case.profile', { name })}
                </a>
              </p>
            ) : null}
          </div>
          {row.status === 'open' && keys.has(INTEGRITY_PERMISSION.caseDecide) ? (
            <DecideCaseButton
              caseId={caseId}
              fleetId={fleetId}
              canSuspend={keys.has('fleet.courier.decide')}
              canMessage={keys.has('fleet.courier.message')}
              csrfToken={session.csrfToken}
            />
          ) : null}
        </div>
        <dl className="mb-6 grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
          {facts.map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {row.reason !== null ? (
          <div className="mb-6 rounded-lg border border-line bg-surface p-4">
            <h2 className="mb-1 text-sm text-fg-muted">{t('integrity.label.reason')}</h2>
            <p className="whitespace-pre-wrap break-words">{row.reason}</p>
          </div>
        ) : null}
        <h2 className="mb-3 text-lg font-semibold">{t('integrity.case.signals')}</h2>
        <SignalsTable
          signals={row.signals}
          caption={t('integrity.case.signals')}
          courierNames={names.couriers}
          showCourier={false}
          canViewDeliveries={keys.has('delivery.delivery.view')}
        />
      </NoticeProvider>
    </AdminShell>
  );
}
