import { Banner, Card, LinkButton } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { DeliveryStatusBadge } from '../deliveries/status-badge.tsx';
import { formatMoney } from '../ops/money.ts';
import { formatInstant } from '../shared/format.ts';
import { CancelDeliveryButton, InstructionsButton } from './detail-actions.tsx';
import type { PortalRole } from './roles.ts';
import type { Delivery, Proof, Stop } from './types.ts';

const CANCELLABLE = ['SCHEDULED', 'DISPATCHING', 'ASSIGNED', 'AT_PICKUP'];

/** Only an http(s) link from the API is ever made clickable. */
export function safeLink(url: string | null | undefined): string | null {
  return typeof url === 'string' && /^https?:\/\//iu.test(url) ? url : null;
}

export async function DetailView({
  delivery,
  proof,
  role,
  csrfToken,
  map,
}: {
  readonly delivery: Delivery;
  readonly proof: Proof | null;
  readonly role: PortalRole;
  readonly csrfToken: string;
  readonly map?: ReactNode;
}) {
  const t = await getTranslations();
  const locale = await getLocale();
  const zone = await getTimeZone();
  const at = (iso: string) => formatInstant(iso, locale, zone);
  const entries = delivery.timeline ?? delivery.history;
  const tracking = safeLink(delivery.trackingUrl);
  const mayChange = role !== 'viewer' && CANCELLABLE.includes(delivery.status);
  const stop = (title: string, s: Stop) => (
    <Card title={title}>
      <address className="not-italic">
        <p>{s.address}</p>
        <p>{s.postcode}</p>
      </address>
      <p>
        {s.contactName}, <span dir="ltr">{s.contactPhone}</span>
      </p>
      {s.notes === undefined || s.notes === '' ? null : <p className="text-fg-muted">{s.notes}</p>}
    </Card>
  );
  const eventLabel = (entry: (typeof entries)[number]) => {
    const key = `merchantPortal.delivery.event.${entry.event ?? ''}`;
    if (entry.event !== undefined && t.has(key)) return t(key);
    return entry.status === undefined
      ? (entry.event ?? '')
      : t(`deliveries.status.${entry.status}`);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <DeliveryStatusBadge
            status={delivery.status}
            label={t(`deliveries.status.${delivery.status}`)}
          />
          <span>{formatMoney(delivery.quote.total, locale)}</span>
          <span className="text-fg-muted">
            {delivery.window === null
              ? t('merchantPortal.book.now')
              : t('merchantPortal.delivery.window', {
                  start: at(delivery.window.start),
                  end: at(delivery.window.end),
                })}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {tracking === null ? null : (
            <LinkButton variant="secondary" href={tracking} target="_blank" rel="noreferrer">
              {t('merchantPortal.delivery.track')}
            </LinkButton>
          )}
          {role === 'viewer' ? null : (
            <LinkButton variant="secondary" href={`/merchant/book?again=${delivery.id}`}>
              {t('merchantPortal.delivery.book-again')}
            </LinkButton>
          )}
          {mayChange ? (
            <>
              <InstructionsButton
                id={delivery.id}
                contactName={delivery.dropoff.contactName}
                contactPhone={delivery.dropoff.contactPhone}
                notes={delivery.dropoff.notes ?? ''}
                csrfToken={csrfToken}
              />
              <CancelDeliveryButton id={delivery.id} csrfToken={csrfToken} />
            </>
          ) : null}
        </div>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {stop(t('merchantPortal.book.pickup'), delivery.pickup)}
        {stop(t('merchantPortal.book.dropoff'), delivery.dropoff)}
      </div>
      {map}
      <div className="grid gap-4 md:grid-cols-2">
        <Card title={t('merchantPortal.delivery.timeline')}>
          {entries.length === 0 ? (
            <p className="text-fg-muted">{t('merchantPortal.delivery.no-events')}</p>
          ) : (
            <ol className="flex flex-col gap-3">
              {entries.map((entry, index) => (
                <li key={`${entry.at}-${index}`}>
                  <span className="font-medium">{eventLabel(entry)}</span>
                  <span className="block text-sm text-fg-muted">{at(entry.at)}</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
        <Card title={t('merchantPortal.delivery.proof.title')}>
          {proof === null ? (
            <p className="text-fg-muted">{t('merchantPortal.delivery.proof.none')}</p>
          ) : (
            <Banner tone="info">
              {t(`merchantPortal.delivery.proof.${proof.method ?? 'unknown'}`, {
                when: at(proof.deliveredAt),
              })}
              {proof.temperatureCelsius === null ? null : (
                <span className="block">
                  {t('merchantPortal.delivery.proof.temperature', {
                    value: proof.temperatureCelsius,
                  })}
                </span>
              )}
            </Banner>
          )}
        </Card>
      </div>
    </div>
  );
}
