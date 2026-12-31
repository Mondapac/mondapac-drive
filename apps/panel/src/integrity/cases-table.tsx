import { Badge, CARD_TABLE, EmptyState } from '@mondapac-drive/ui';
import { getLocale, getTimeZone, getTranslations } from 'next-intl/server';
import { UUID } from '../ops/types.ts';
import { shortInstant } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import type { CaseSummary } from './types.ts';

/**
 * The review queue: one row per courier case, highest score first as the API lists it. A row
 * links to the case page with its evidence; nothing here acts on the courier.
 */
export async function CasesTable({
  cases,
  courierNames,
  decided,
}: {
  readonly cases: readonly CaseSummary[];
  readonly courierNames: ReadonlyMap<string, string>;
  readonly decided: boolean;
}) {
  const t = await getTranslations('integrity');
  const locale = await getLocale();
  const timeZone = await getTimeZone();
  if (cases.length === 0) {
    return (
      <EmptyState
        icon="check"
        title={t(decided ? 'empty.decided.title' : 'empty.open.title')}
        body={t(decided ? 'empty.decided.body' : 'empty.open.body')}
        size="compact"
      />
    );
  }
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t(decided ? 'caption.decided' : 'caption.open')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.courier')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.score')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('label.signals')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t(decided ? 'label.decision' : 'label.last-signal')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t(decided ? 'label.decided-at' : 'label.opened-at')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {cases
            .filter((row) => UUID.test(row.caseId))
            .map((row) => {
              const name = courierNames.get(row.courierId) ?? shortId(row.courierId);
              return (
                <tr key={row.caseId} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <a
                      className="inline-flex min-h-12 items-center break-words font-medium text-link underline"
                      href={`/integrity/${row.caseId.toLowerCase()}`}
                    >
                      {name}
                    </a>
                  </td>
                  <td
                    className={`${CARD_TABLE.labelled} tabular-nums`}
                    data-label={t('label.score')}
                  >
                    <span className="inline-flex items-center gap-2">
                      {row.score}
                      {row.high ? <Badge tone="critical">{t('high')}</Badge> : null}
                    </span>
                  </td>
                  <td
                    className={`${CARD_TABLE.labelled} tabular-nums`}
                    data-label={t('label.signals')}
                  >
                    {row.signalCount}
                  </td>
                  {decided ? (
                    <td className={CARD_TABLE.labelled} data-label={t('label.decision')}>
                      {row.decision === null ? '-' : t(`decision.${row.decision}`)}
                    </td>
                  ) : (
                    <td className={CARD_TABLE.labelled} data-label={t('label.last-signal')}>
                      {shortInstant(row.lastSignalAt, locale, timeZone)}
                    </td>
                  )}
                  <td
                    className={CARD_TABLE.labelled}
                    data-label={t(decided ? 'label.decided-at' : 'label.opened-at')}
                  >
                    {shortInstant(decided ? row.decidedAt : row.openedAt, locale, timeZone)}
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
