import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { ActionButton } from '../ops/action-button.tsx';
import { whoKey } from '../settings/history.ts';
import { shortInstant } from '../shared/format.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';
import { pointText } from './model.ts';
import type { SafetyZone } from './types.ts';

/** The unsafe zones, active or ended. No new offers go out inside an active one. */
export function ZonesTable({
  zones,
  ended,
  accountId,
  canManage,
  csrfToken,
}: {
  readonly zones: readonly SafetyZone[];
  readonly ended: boolean;
  readonly accountId: string;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('safety');
  const root = useTranslations();
  const locale = useLocale();
  const zone = useMarketTimeZone();
  if (zones.length === 0) {
    return (
      <EmptyState
        icon="map-pin"
        title={t(ended ? 'zones.empty-ended' : 'zones.empty-active')}
        body={t(ended ? 'zones.empty-ended-body' : 'zones.empty-active-body')}
      />
    );
  }
  const at = (iso: string) => shortInstant(iso, locale, zone);
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('zones.caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['where', 'reason', 'from', 'until', 'by'] as const).map((column) => (
              <th key={column} scope="col" className="px-4 py-3 font-medium">
                {t(`label.${column}`)}
              </th>
            ))}
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">{t('label.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {zones.map((row) => {
            const where =
              row.serviceAreaCode !== null
                ? t('zones.area', { code: row.serviceAreaCode })
                : t('zones.circle', {
                    radius: row.radiusMetres ?? 0,
                    point: row.center === null ? '-' : pointText(row.center),
                  });
            return (
              <tr key={row.id} className={CARD_TABLE.row}>
                <td className={`${CARD_TABLE.cell} font-semibold`}>{where}</td>
                <td className={CARD_TABLE.labelled} data-label={t('label.reason')}>
                  {row.reason}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.from')}>
                  {at(row.startsAt)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.until')}>
                  {at(row.until)}
                  {row.endedAt === null ? null : (
                    <div className="text-xs text-fg-muted">
                      {t('zones.ended-at', {
                        when: at(row.endedAt),
                        who: root(`settings.who.${whoKey(row.endedBy, accountId)}`),
                      })}
                    </div>
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.by')}>
                  {root(`settings.who.${whoKey(row.createdBy, accountId)}`)}
                </td>
                <td className={CARD_TABLE.cell}>
                  {ended ? (
                    <Badge tone="neutral">{t('zones.over')}</Badge>
                  ) : canManage ? (
                    <ActionButton
                      label={t('end.button')}
                      name={root('row-action', { action: t('end.plain'), item: where })}
                      path={`safety/admin/zones/${row.id}/end`}
                      csrfToken={csrfToken}
                      done={t('end.done')}
                      errorScope="safety"
                      confirm={{
                        title: t('end.title'),
                        body: t('end.body', { where }),
                        action: t('end.action'),
                        keep: t('end.keep'),
                      }}
                    />
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
