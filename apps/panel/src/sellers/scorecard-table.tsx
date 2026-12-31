import { Badge, CARD_TABLE, EmptyState, type BadgeTone } from '@mondapac-drive/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { formatMoney } from '../ops/money.ts';
import { sellerHref } from './query.ts';
import { minutesOf, type SellerScore, type TargetState } from './scorecard.ts';

const TONE: Record<TargetState, BadgeTone> = {
  meets: 'success',
  misses: 'attention',
  'no-data': 'neutral',
};

/**
 * The seller scorecard (package 101): one row per seller, the sellers with most orders not ready
 * first. Each figure with a target carries a badge whose words say whether it meets it, so the
 * colour is never the only signal. The name opens the seller's page.
 */
export async function ScorecardTable({
  scores,
  searching,
}: {
  readonly scores: readonly SellerScore[];
  readonly searching: boolean;
}) {
  const t = await getTranslations('sellers.scorecard');
  const locale = await getLocale();
  if (scores.length === 0) {
    return (
      <EmptyState
        icon="store"
        title={searching ? t('empty.seller-title') : t('empty.title')}
        body={t('empty.body')}
      />
    );
  }
  const dash = t('none');
  const state = (value: string, target: TargetState) =>
    target === 'no-data' ? (
      <span className="text-fg-muted">{dash}</span>
    ) : (
      <Badge tone={TONE[target]}>{t(`target.${target}`, { value })}</Badge>
    );
  const money = (amount: number, currency: string) =>
    formatMoney({ amount: String(amount), currency }, locale);
  return (
    <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
      <table className={CARD_TABLE.table}>
        <caption className="sr-only">{t('caption')}</caption>
        <thead className={CARD_TABLE.head}>
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('col.seller')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.deliveries')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('col.prep-on-time')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.prep')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('col.wait')}
            </th>
            <th scope="col" className="px-4 py-3 font-medium">
              {t('col.not-ready')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.wait-before-ready')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.cold')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.seller-fault')}
            </th>
            <th scope="col" className="px-4 py-3 text-end font-medium">
              {t('col.rating')}
            </th>
          </tr>
        </thead>
        <tbody className={CARD_TABLE.body}>
          {scores.map((score) => {
            const wait = minutesOf(score.avgWaitSeconds);
            return (
              <tr key={score.sellerKey} className={CARD_TABLE.row}>
                <th scope="row" className={`${CARD_TABLE.cell} font-medium`}>
                  <a
                    className="inline-flex min-h-12 items-center break-words font-semibold text-link underline"
                    href={sellerHref(score.sellerKey, 30)}
                  >
                    {score.name}
                  </a>
                </th>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.deliveries')}
                >
                  {score.deliveries}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.prep-on-time')}>
                  {state(
                    t('percent', { value: score.prepOnTimePercent ?? 0 }),
                    score.targets.prepOnTime,
                  )}
                  {score.prepMeasured > 0 ? (
                    <div className="text-xs text-fg-muted">
                      {t('of-measured', { onTime: score.prepOnTime, measured: score.prepMeasured })}
                    </div>
                  ) : null}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.prep')}
                >
                  {score.avgPrepMinutes === null
                    ? dash
                    : score.avgPromisedMinutes === null
                      ? t('minutes', { value: score.avgPrepMinutes })
                      : t('prep-vs-promise', {
                          actual: score.avgPrepMinutes,
                          promised: score.avgPromisedMinutes,
                        })}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.wait')}>
                  {wait === null
                    ? state('', 'no-data')
                    : state(t('minutes', { value: wait }), score.targets.wait)}
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.not-ready')}>
                  {state(
                    t('percent', { value: score.notReadyPercent ?? 0 }),
                    score.targets.notReady,
                  )}
                  {score.pickups > 0 ? (
                    <div className="text-xs text-fg-muted">
                      {t('of-pickups', { notReady: score.notReady, pickups: score.pickups })}
                    </div>
                  ) : null}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.wait-before-ready')}
                >
                  {t('minutes', { value: minutesOf(score.waitBeforeReadySeconds) ?? 0 })}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.cold')}
                >
                  {score.coldBreachesAtPickup > 0 ? (
                    <Badge tone="critical">
                      {t('cold-breaches', { count: score.coldBreachesAtPickup })}
                    </Badge>
                  ) : (
                    0
                  )}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.seller-fault')}
                >
                  {money(score.sellerFaultChargeMinor, score.currency)}
                  <div className="text-xs text-fg-muted">
                    {t('of-charged', { total: money(score.pickupChargeMinor, score.currency) })}
                  </div>
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-end tabular-nums`}
                  data-label={t('col.rating')}
                >
                  {score.pickupRating === null ? dash : score.pickupRating}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
