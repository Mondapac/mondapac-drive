import { BackLink, Banner, CARD_TABLE, Card, LoadError, Tabs } from '@mondapac-drive/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { namesFor } from '../../../../src/deliveries/names.ts';
import {
  INCIDENT_KEYS,
  REPORT_DAYS,
  type IncidentReport,
  type RateRow,
} from '../../../../src/incidents/types.ts';
import { NoAccess } from '../../../../src/ops/no-access.tsx';
import { formatMoney } from '../../../../src/ops/money.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { numberFormat } from '../../../../src/shared/intl.ts';
import { shortId } from '../../../../src/shared/short-id.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('incidents.report.title') };
}

/**
 * Incidents per 1,000 deliveries (package 92, `incidents.report.view`): over 7, 30 or 90 days,
 * in all, by type, by seller and by courier (the 20 highest rates), with the credits given and
 * how many were resolved within their due time.
 */
export default async function IncidentReportPage({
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
  const title = t('incidents.report.title');
  if (!keys.has(INCIDENT_KEYS.report)) {
    return (
      <AdminShell session={session} activeId="incidents" title={title}>
        <NoAccess scope="incidents" />
      </AdminShell>
    );
  }
  const query = await searchParams;
  const raw = Number(typeof query['days'] === 'string' ? query['days'] : 30);
  const days = REPORT_DAYS.find((value) => value === raw) ?? 30;
  const [result, names] = await Promise.all([
    serverGet<IncidentReport>(`incidents/admin/report?days=${days}`),
    namesFor(keys),
  ]);
  if (result.kind === 'signed-out') redirect('/session-ended');
  const locale = await getLocale();
  const rate = (value: number | null) =>
    value === null
      ? '-'
      : numberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  const count = (value: number) => numberFormat(locale, {}).format(value);

  const table = (
    caption: string,
    rows: readonly RateRow[],
    label: (key: string) => string,
    currency: string,
  ) => (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{caption}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {caption}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('incidents.report.incidents')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('incidents.report.deliveries')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('incidents.report.per-thousand')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('incidents.report.credited')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {rows.length === 0 ? (
            <tr className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell} colSpan={5}>
                <span className="text-fg-muted">{t('incidents.report.none')}</span>
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row.key} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <span className="break-words font-medium">{label(row.key)}</span>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('incidents.report.incidents')}
                >
                  {count(row.incidents)}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('incidents.report.deliveries')}
                >
                  {count(row.deliveries)}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('incidents.report.per-thousand')}
                >
                  {rate(row.perThousand)}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('incidents.report.credited')}
                >
                  {formatMoney({ amount: row.credited, currency }, locale)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );

  return (
    <AdminShell session={session} activeId="incidents" title={title}>
      <BackLink href="/incidents" label={t('incidents.back')} />
      <div className="mb-4 mt-2 flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="text-fg-muted">{t('incidents.report.intro')}</p>
      </div>
      <div className="mb-4">
        <Tabs
          label={t('incidents.report.range')}
          activeId={String(days)}
          items={REPORT_DAYS.map((value) => ({
            id: String(value),
            href: `/incidents/report?days=${value}`,
            label: t('incidents.report.days', { days: value }),
          }))}
        />
      </div>
      {result.kind !== 'ok' ? (
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      ) : (
        <div className="flex flex-col gap-4">
          {result.body.truncated ? (
            <Banner tone="attention">{t('incidents.report.truncated')}</Banner>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card title={t('incidents.report.per-thousand')}>
              <p className="text-3xl font-semibold tabular-nums">{rate(result.body.perThousand)}</p>
              <p className="text-sm text-fg-muted">
                {t('incidents.report.of', {
                  incidents: count(result.body.incidents),
                  deliveries: count(result.body.deliveries),
                })}
              </p>
            </Card>
            <Card title={t('incidents.report.credited')}>
              <p className="text-3xl font-semibold tabular-nums">
                {formatMoney(
                  { amount: result.body.credited, currency: result.body.currency },
                  locale,
                )}
              </p>
            </Card>
            <Card title={t('incidents.report.in-time')}>
              <p className="text-3xl font-semibold tabular-nums">
                {count(result.body.resolvedInTime)} / {count(result.body.resolved)}
              </p>
              <p className="text-sm text-fg-muted">{t('incidents.report.in-time-help')}</p>
            </Card>
            <Card title={t('incidents.report.median')}>
              <p className="text-3xl font-semibold tabular-nums">
                {result.body.medianHoursToResolve === null
                  ? '-'
                  : t('incidents.report.hours', { hours: rate(result.body.medianHoursToResolve) })}
              </p>
            </Card>
          </div>
          <h2 className="mt-2 text-lg font-semibold">{t('incidents.report.by-type')}</h2>
          {table(
            t('incidents.report.type'),
            result.body.byType,
            (key) => (t.has(`incidents.type.${key}`) ? t(`incidents.type.${key}`) : key),
            result.body.currency,
          )}
          <h2 className="mt-2 text-lg font-semibold">{t('incidents.report.by-seller')}</h2>
          {table(
            t('incidents.report.seller'),
            result.body.bySeller,
            (key) => key,
            result.body.currency,
          )}
          <h2 className="mt-2 text-lg font-semibold">{t('incidents.report.by-courier')}</h2>
          {table(
            t('incidents.report.courier'),
            result.body.byCourier,
            (key) => names.couriers.get(key) ?? shortId(key),
            result.body.currency,
          )}
        </div>
      )}
    </AdminShell>
  );
}
