import { CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { signalLabelKey, type SignalTuning } from './types.ts';

/** How often each signal fired in the window, in shadow and on: the numbers to tune against. */
export async function TuningCounts({ counts }: { readonly counts: SignalTuning['counts'] }) {
  const t = await getTranslations('integrity');
  if (counts.length === 0) {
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
        <caption className="sr-only">{t('tuning.counts-caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.signal')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.mode')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.count')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {counts.map((row) => (
            <tr key={`${row.kind}-${row.mode}`} className={CARD_TABLE.row}>
              <td className={CARD_TABLE.cell}>
                <span className="font-medium">{t(signalLabelKey(row.kind))}</span>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('label.mode')}>
                {t(`mode.${row.mode}`)}
              </td>
              <td className={`${CARD_TABLE.labelled} tabular-nums`} data-label={t('label.count')}>
                {row.count}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
