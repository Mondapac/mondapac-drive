import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstant } from '../shared/format.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';
import { shortId } from '../shared/short-id.ts';
import { StatusBadge, KindBadge } from './alert-status.tsx';
import { emergencyFirst, isActive } from './model.ts';
import type { AdminAlert } from './types.ts';

/**
 * The alerts of one filter, emergencies first. A live emergency carries a red bar as well as its
 * red label. The detail (contact, position) opens only for who may respond: the API's detail
 * read needs `safety.alert.respond`.
 */
export function AlertsTable({
  alerts,
  couriers,
  emptyTitle,
  emptyBody,
  canOpen,
  canSeeDeliveries,
}: {
  readonly alerts: readonly AdminAlert[];
  readonly couriers: ReadonlyMap<string, string>;
  readonly emptyTitle: string;
  readonly emptyBody: string;
  readonly canOpen: boolean;
  readonly canSeeDeliveries: boolean;
}) {
  const t = useTranslations('safety');
  const root = useTranslations();
  const locale = useLocale();
  const zone = useMarketTimeZone();
  if (alerts.length === 0) {
    return <EmptyState icon="shield-check" title={emptyTitle} body={emptyBody} />;
  }
  const columns = ['alert', 'courier', 'delivery', 'raised', 'status', 'notified'] as const;
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('alerts.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="px-4 py-3 font-medium">
                {t(`label.${column}`)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {emergencyFirst(alerts).map((alert) => {
            const name = couriers.get(alert.courierId) ?? shortId(alert.courierId);
            const urgent = alert.kind === 'emergency' && isActive(alert.status) && !alert.shadow;
            return (
              <tr
                key={alert.id}
                data-urgent={urgent ? true : undefined}
                className={`${CARD_TABLE.row}${urgent ? ' bg-critical-bg' : ''}`}
              >
                <td
                  className={`${CARD_TABLE.cell}${urgent ? ' border-s-4 border-s-critical-solid' : ''}`}
                >
                  <div className="flex flex-col items-start gap-1">
                    <KindBadge alert={alert} />
                    {canOpen ? (
                      <a
                        className="inline-flex min-h-12 items-center font-semibold text-link underline"
                        href={`/safety/alerts/${alert.id}`}
                        aria-label={root('row-action', { action: t('open-alert'), item: name })}
                      >
                        {t('open-alert')}
                      </a>
                    ) : null}
                  </div>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.courier')}>
                  {name}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.delivery')}>
                  {alert.deliveryId === null ? (
                    <span className="text-fg-muted">{t('no-delivery')}</span>
                  ) : canSeeDeliveries ? (
                    <a
                      className="inline-flex min-h-12 items-center text-link underline"
                      href={`/deliveries/${alert.deliveryId}`}
                    >
                      {shortId(alert.deliveryId)}
                    </a>
                  ) : (
                    shortId(alert.deliveryId)
                  )}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} tabular-nums`}
                  data-label={t('label.raised')}
                >
                  {shortInstant(alert.raisedAt, locale, zone)}
                </td>
                <td className={CARD_TABLE.corner}>
                  <StatusBadge status={alert.status} />
                  {alert.courierSafeAt !== null && isActive(alert.status) ? (
                    <div className="text-xs">{t('says-safe')}</div>
                  ) : null}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.notified')}>
                  {alert.shadow
                    ? t('notified.shadow')
                    : alert.notifiedAt === null
                      ? t('notified.no')
                      : shortInstant(alert.notifiedAt, locale, zone)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
