import { Badge, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { whoKey } from '../settings/history.ts';
import { shortInstant } from '../shared/format.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';
import { shortId } from '../shared/short-id.ts';
import { ReviewReportButton } from './actions.tsx';
import type { AdminReport } from './types.ts';

/** Couriers' safety reports as a queue: what, where, and what ops decided. */
export function ReportsList({
  reports,
  couriers,
  accountId,
  canRespond,
  canSeeDeliveries,
  csrfToken,
  emptyTitle,
  emptyBody,
}: {
  readonly reports: readonly AdminReport[];
  readonly couriers: ReadonlyMap<string, string>;
  readonly accountId: string;
  readonly canRespond: boolean;
  readonly canSeeDeliveries: boolean;
  readonly csrfToken: string;
  readonly emptyTitle: string;
  readonly emptyBody: string;
}) {
  const t = useTranslations('safety');
  const root = useTranslations();
  const locale = useLocale();
  const zone = useMarketTimeZone();
  if (reports.length === 0) {
    return <EmptyState icon="file-text" title={emptyTitle} body={emptyBody} />;
  }
  const at = (iso: string | null) => shortInstant(iso, locale, zone);
  return (
    <ul className="flex flex-col rounded-lg border border-line bg-surface">
      {reports.map((report) => {
        const name = couriers.get(report.courierId) ?? shortId(report.courierId);
        return (
          <li
            key={report.id}
            className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-4 last:border-0"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="font-semibold">
                {t(`report-kind.${report.kind}`)}, {t(`stop.${report.stop}`)}
              </h2>
              <p className="break-words">{report.address}</p>
              <p className="text-sm text-fg-muted">
                {t('reports.by', { courier: name, when: at(report.createdAt) })}
              </p>
              {report.note === null ? null : (
                <p className="break-words">{t('reports.note', { note: report.note })}</p>
              )}
              {report.avoid ? (
                <p className="text-sm">
                  {report.avoidUntil === null
                    ? t('reports.avoid')
                    : t('reports.avoid-until', { until: at(report.avoidUntil) })}
                </p>
              ) : null}
              {report.flagged ? (
                <p className="text-sm">
                  {report.flaggedUntil === null
                    ? t('reports.flagged')
                    : t('reports.flagged-until', { until: at(report.flaggedUntil) })}
                </p>
              ) : null}
              {report.reviewedAt === null ? null : (
                <p className="text-sm text-fg-muted">
                  {t('reports.decided', {
                    who: root(`settings.who.${whoKey(report.reviewedBy, accountId)}`),
                    when: at(report.reviewedAt),
                  })}
                  {report.reviewNote === null ? null : ` ${report.reviewNote}`}
                </p>
              )}
              {canSeeDeliveries ? (
                <a
                  className="inline-flex min-h-12 items-center text-sm font-medium text-link underline"
                  href={`/deliveries/${report.deliveryId}`}
                >
                  {t('reports.delivery', { id: shortId(report.deliveryId) })}
                </a>
              ) : null}
            </div>
            <div className="flex items-center gap-3">
              <Badge
                tone={
                  report.status === 'new'
                    ? 'attention'
                    : report.status === 'reviewed'
                      ? 'success'
                      : 'neutral'
                }
              >
                {t(`report-status.${report.status}`)}
              </Badge>
              {canRespond && report.status === 'new' ? (
                <ReviewReportButton
                  reportId={report.id}
                  name={root('row-action', { action: t('review.button'), item: name })}
                  csrfToken={csrfToken}
                />
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
