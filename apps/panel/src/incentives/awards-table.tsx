'use client';

import { Badge, CARD_TABLE } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortId } from '../shared/short-id.ts';
import { dateText, moneyText, reasonOf, type Award } from './model.ts';

export function AwardsTable({
  awards,
  names,
}: {
  readonly awards: readonly Award[];
  /** Courier names by account id; empty when the role may not read them. */
  readonly names: Readonly<Record<string, string>>;
}) {
  const t = useTranslations('incentives.awards');
  const locale = useLocale();
  if (awards.length === 0) return <p className="p-5 text-fg-muted">{t('none')}</p>;
  const reason = (award: Award) => {
    const { key, detail } = reasonOf(award.reason);
    return key === 'delivery'
      ? t('reason.delivery', { id: shortId(detail) })
      : key === 'day'
        ? t('reason.day', { date: dateText(detail, locale) })
        : t(`reason.${key}`);
  };
  return (
    <div className="overflow-x-auto">
      <table className={CARD_TABLE.table}>
        <thead className={CARD_TABLE.head}>
          <tr>
            {(['date', 'courier', 'reason-heading', 'amount', 'mode'] as const).map((id) => (
              <th
                key={id}
                scope="col"
                className={`px-4 py-2 font-medium ${id === 'amount' ? 'text-end' : 'text-start'}`}
              >
                {t(id)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {awards.map((award) => (
            <tr key={award.id} className={CARD_TABLE.row}>
              <td data-label={t('date')} className={`${CARD_TABLE.labelled} tabular-nums`}>
                {dateText(award.localDate, locale)}
              </td>
              <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                {names[award.courierId] ?? shortId(award.courierId)}
              </th>
              <td data-label={t('reason-heading')} className={CARD_TABLE.labelled}>
                {reason(award)}
              </td>
              <td
                data-label={t('amount')}
                className={`${CARD_TABLE.labelled} text-end tabular-nums`}
              >
                {moneyText(award.amount.amount, award.amount.currency, locale)}
              </td>
              <td data-label={t('mode')} className={CARD_TABLE.labelled}>
                <Badge tone={award.mode === 'shadow' ? 'info' : 'success'}>{t(award.mode)}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
