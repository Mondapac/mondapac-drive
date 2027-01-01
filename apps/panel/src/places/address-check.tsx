import { Badge, Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../shared/format.ts';
import type { DeliveryChecks, StopCheck } from './types.ts';

const STOPS = ['pickup', 'dropoff'] as const;

function Stop({
  stop,
  check,
  zone,
}: {
  readonly stop: (typeof STOPS)[number];
  readonly check: StopCheck;
  readonly zone: string;
}) {
  const t = useTranslations('places.check');
  const locale = useLocale();
  const at = (iso: string) => formatInstant(iso, locale, zone);
  return (
    <section className="flex flex-col items-start gap-2 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium">{t(`stop.${stop}`)}</h3>
        <Badge tone={check.lowConfidence ? 'attention' : 'neutral'}>
          {check.lowConfidence ? t('low') : t('fine')}
        </Badge>
      </div>
      {check.lowConfidence && check.reason !== null ? (
        <p className="text-sm">
          {t(`reason.${check.reason}`)}
          {check.gapMetres === null ? '' : ` ${t('gap', { metres: Math.round(check.gapMetres) })}`}
        </p>
      ) : null}
      {check.arrivals.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('no-arrivals')}</p>
      ) : (
        <ul className="flex w-full flex-col gap-2" aria-label={t(`arrivals.${stop}`)}>
          {check.arrivals.map((arrival) => (
            <li key={arrival.detectedAt} className="rounded-md border border-line p-2 text-sm">
              <p>{t(`detected.${arrival.mode}`, { when: at(arrival.detectedAt) })}</p>
              <p className="text-fg-muted">
                {arrival.manualAt === null
                  ? t('no-tap')
                  : t('tapped', { when: at(arrival.manualAt) })}
              </p>
              {arrival.undoneAt === null ? null : (
                <p className="text-fg-muted">{t('undone', { when: at(arrival.undoneAt) })}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      {check.placeId === null ? null : (
        <a
          className="inline-flex min-h-12 items-center font-medium text-link underline"
          href={`/places/${check.placeId}`}
        >
          {t(`open.${stop}`)}
        </a>
      )}
    </section>
  );
}

/** A delivery's two stops: whether to check the address, and when the geofence saw the courier. */
export function AddressCheckView({
  checks,
  zone,
}: {
  /** Null: the read failed. */
  readonly checks: DeliveryChecks | null;
  readonly zone: string;
}) {
  const t = useTranslations('places.check');
  return (
    <Card title={t('title')}>
      {checks === null ? (
        <p className="text-sm text-fg-muted">{t('unavailable')}</p>
      ) : (
        <div className="flex flex-col divide-y divide-line">
          {STOPS.map((stop) => (
            <Stop key={stop} stop={stop} check={checks[stop]} zone={zone} />
          ))}
        </div>
      )}
    </Card>
  );
}
