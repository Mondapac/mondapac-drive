import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { UUID } from '../ops/types.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { evidenceRows, signalLabelKey, type SignalView } from './types.ts';

/**
 * Signals with their evidence (numbers and codes, never a location or a device id), newest
 * first. A signal's delivery links to the delivery page for holders of its key.
 */
export async function SignalsTable({
  signals,
  caption,
  courierNames,
  showCourier,
  canViewDeliveries,
}: {
  readonly signals: readonly SignalView[];
  readonly caption: string;
  readonly courierNames: ReadonlyMap<string, string>;
  readonly showCourier: boolean;
  readonly canViewDeliveries: boolean;
}) {
  const t = await getTranslations('integrity');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (signals.length === 0) {
    return (
      <EmptyState
        icon="check"
        title={t('empty.signals.title')}
        body={t('empty.signals.body')}
        size="compact"
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{caption}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.signal')}
            </th>
            {showCourier ? (
              <th scope="col" className="px-4 py-3 font-medium">
                {t('label.courier')}
              </th>
            ) : null}
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.evidence')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.delivery')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.detected-at')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {signals.map((signal) => {
            const deliveryId =
              signal.deliveryId !== null && UUID.test(signal.deliveryId)
                ? signal.deliveryId.toLowerCase()
                : null;
            return (
              <tr key={signal.signalId} className={CARD_TABLE.row}>
                <td className={CARD_TABLE.cell}>
                  <span className="font-medium">{t(signalLabelKey(signal.kind))}</span>
                  <div className="mt-1 flex flex-wrap gap-2 text-xs text-fg-muted">
                    <span className="tabular-nums">{t('points', { score: signal.score })}</span>
                    {signal.mode === 'shadow' ? (
                      <Badge tone="neutral">{t('mode.shadow')}</Badge>
                    ) : null}
                  </div>
                </td>
                {showCourier ? (
                  <td className={CARD_TABLE.labelled} data-label={t('label.courier')}>
                    {courierNames.get(signal.courierId) ?? shortId(signal.courierId)}
                  </td>
                ) : null}
                <td className={CARD_TABLE.labelled} data-label={t('label.evidence')}>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                    {evidenceRows(signal.evidence).map((row) => (
                      <div key={row.key} className="contents">
                        <dt className="text-fg-muted">
                          {t.has(`evidence.${row.key}`) ? t(`evidence.${row.key}`) : row.key}
                        </dt>
                        <dd className="tabular-nums">
                          {t.has(`evidence-value.${row.value}`)
                            ? t(`evidence-value.${row.value}`)
                            : row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.delivery')}>
                  {deliveryId === null ? (
                    '-'
                  ) : canViewDeliveries ? (
                    <a
                      className="inline-flex min-h-12 items-center font-medium text-link underline"
                      href={`/deliveries/${deliveryId}`}
                    >
                      {shortId(deliveryId)}
                    </a>
                  ) : (
                    shortId(deliveryId)
                  )}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('label.detected-at')}>
                  {shortInstant(signal.detectedAt, locale, timeZone)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
