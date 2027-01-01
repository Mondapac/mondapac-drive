import { Badge, CARD_TABLE, EmptyState, type BadgeTone } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney } from '../ops/money.ts';
import { shortInstant } from '../shared/format.ts';
import { CourierLink, DeliveryLink, type Names } from './parts.tsx';
import type { Tip } from './types.ts';

const TONE: Readonly<Record<Tip['status'], BadgeTone>> = {
  pending: 'attention',
  paid: 'success',
  failed: 'critical',
  expired: 'neutral',
};

/** Tips are read-only: the money moves through the payment gateway (package 105). */
export function TipsTable({
  tips,
  courierNames,
  zone,
}: {
  readonly tips: readonly Tip[];
  readonly courierNames: Names;
  readonly zone: string;
}) {
  const t = useTranslations('feedback');
  const locale = useLocale();
  if (tips.length === 0) {
    return <EmptyState icon="wallet" title={t('empty.tips.title')} body={t('empty.tips.body')} />;
  }
  const head = (id: string, end = false) => (
    <th scope="col" className={`px-4 py-3 font-medium ${end ? 'text-end' : 'text-start'}`}>
      {t(`col.${id}`)}
    </th>
  );
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('tips-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            {head('courier')}
            {head('amount', true)}
            {head('status')}
            {head('delivery')}
            {head('given')}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {tips.map((tip) => (
            <tr key={tip.id} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <CourierLink id={tip.courierId} names={courierNames} />
              </td>
              <td
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                data-label={t('col.amount')}
              >
                {formatMoney({ amount: String(tip.amount), currency: tip.currency }, locale)}
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('col.status')}>
                <Badge tone={TONE[tip.status]}>{t(`tip-status.${tip.status}`)}</Badge>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('col.delivery')}>
                <DeliveryLink id={tip.deliveryId} />
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('col.given')}>
                <span className="tabular-nums">{shortInstant(tip.createdAt, locale, zone)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
