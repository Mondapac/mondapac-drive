import { Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { BaseMap } from '../live-map/base-style.ts';
import { MapCanvas } from '../live-map/map-canvas.tsx';
import { ActionButton } from '../ops/action-button.tsx';
import { whoKey } from '../settings/history.ts';
import { formatInstant } from '../shared/format.ts';
import { useMarketTimeZone } from '../shared/market-zone.ts';
import { shortId } from '../shared/short-id.ts';
import { ResolveButton } from './actions.tsx';
import { KindBadge, StatusBadge } from './alert-status.tsx';
import { isActive, pointText, telHref } from './model.ts';
import type { AdminAlertDetail } from './types.ts';

/** One alert: who to call, where the courier last was, and what ops did. */
export function AlertDetail({
  alert,
  courierName,
  accountId,
  canRespond,
  canSeeDeliveries,
  csrfToken,
  map,
}: {
  readonly alert: AdminAlertDetail;
  readonly courierName: string;
  readonly accountId: string;
  readonly canRespond: boolean;
  readonly canSeeDeliveries: boolean;
  readonly csrfToken: string;
  /** The panel's base map; null shows the coordinates only. */
  readonly map: { readonly baseMap: BaseMap; readonly zoom: number } | null;
}) {
  const t = useTranslations('safety');
  const root = useTranslations();
  const locale = useLocale();
  const zone = useMarketTimeZone();
  const at = (iso: string) => formatInstant(iso, locale, zone);
  const who = (id: string | null) => root(`settings.who.${whoKey(id, accountId)}`);
  const active = isActive(alert.status);
  const point = alert.lastPoint;
  const row = (label: string, value: ReactNode) => (
    <div className="flex flex-col">
      <dt className="text-sm text-fg-muted">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">
            {t('detail.title', { kind: t(`kind.${alert.kind}`), courier: courierName })}
          </h1>
          <div className="flex flex-wrap gap-2">
            <KindBadge alert={alert} />
            <StatusBadge status={alert.status} />
          </div>
          {alert.courierSafeAt === null ? null : (
            <p>{t('detail.safe-at', { when: at(alert.courierSafeAt) })}</p>
          )}
          {alert.shadow ? <p className="text-fg-muted">{t('detail.shadow')}</p> : null}
        </div>
        {canRespond && active && !alert.shadow ? (
          <div className="flex flex-wrap gap-2">
            {alert.status === 'acknowledged' ? null : (
              <ActionButton
                label={t('acknowledge.button')}
                path={`safety/admin/alerts/${alert.id}/acknowledge`}
                csrfToken={csrfToken}
                done={t('acknowledge.done')}
                errorScope="safety"
              />
            )}
            <ResolveButton alertId={alert.id} csrfToken={csrfToken} />
          </div>
        ) : null}
      </div>

      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Card title={t('detail.contact')}>
            {alert.contact === null ? (
              <p className="text-fg-muted">{t('detail.no-contact')}</p>
            ) : (
              <div className="flex flex-col gap-1">
                <p className="font-semibold">{alert.contact.name}</p>
                {alert.contact.relation === null ? null : (
                  <p className="text-sm text-fg-muted">{alert.contact.relation}</p>
                )}
                <a
                  className="inline-flex min-h-12 items-center text-lg font-semibold text-link underline"
                  href={telHref(alert.contact.phone)}
                >
                  <span dir="ltr">{alert.contact.phone}</span>
                </a>
              </div>
            )}
          </Card>
          <Card title={t('detail.record')}>
            <dl className="flex flex-col gap-3">
              {row(t('label.raised'), at(alert.raisedAt))}
              {row(
                t('label.delivery'),
                alert.deliveryId === null ? (
                  t('no-delivery')
                ) : canSeeDeliveries ? (
                  <a
                    className="inline-flex min-h-12 items-center text-link underline"
                    href={`/deliveries/${alert.deliveryId}`}
                  >
                    {shortId(alert.deliveryId)}
                  </a>
                ) : (
                  shortId(alert.deliveryId)
                ),
              )}
              {row(
                t('label.notified'),
                alert.shadow
                  ? t('notified.shadow')
                  : alert.notifiedAt === null
                    ? t('notified.no')
                    : at(alert.notifiedAt),
              )}
              {alert.acknowledgedAt === null
                ? null
                : row(
                    t('detail.acknowledged'),
                    t('detail.by', {
                      who: who(alert.acknowledgedBy),
                      when: at(alert.acknowledgedAt),
                    }),
                  )}
              {alert.resolvedAt === null
                ? null
                : row(
                    t('detail.resolved'),
                    t('detail.by', { who: who(alert.resolvedBy), when: at(alert.resolvedAt) }),
                  )}
              {alert.resolutionNote === null ? null : row(t('detail.note'), alert.resolutionNote)}
            </dl>
          </Card>
        </div>
        <Card title={t('detail.position')}>
          {point === null ? (
            <p className="text-fg-muted">
              {t(active ? 'detail.no-position' : 'detail.position-closed')}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <p>
                {point.accuracyMetres === null
                  ? t('detail.position-at', { when: at(point.at) })
                  : t('detail.position-accuracy', {
                      when: at(point.at),
                      metres: Math.round(point.accuracyMetres),
                    })}
              </p>
              <a
                className="inline-flex min-h-12 items-center font-medium text-link underline"
                href={`geo:${point.lat},${point.lng}`}
              >
                <span dir="ltr">{pointText(point)}</span>
              </a>
              {map === null ? null : (
                <MapCanvas
                  baseMap={map.baseMap}
                  center={point}
                  zoom={map.zoom}
                  fit={[point]}
                  label={t('detail.map-label')}
                  couriers={[
                    {
                      courierId: alert.courierId,
                      lat: point.lat,
                      lng: point.lng,
                      accuracyM: point.accuracyMetres ?? 0,
                      recordedAt: point.at,
                      distanceM: 0,
                    },
                  ]}
                  deliveries={[]}
                  selectedId={null}
                  trail={[]}
                  sizeClassName="h-96"
                />
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
