import { Banner, CARD_TABLE, Card } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { CourierLink, useCodeLabel, type Names } from './parts.tsx';
import {
  RATING_TARGETS,
  type RatingSummary,
  type RatingTarget,
  type ScoreSummary,
} from './types.ts';

const STARS = [5, 4, 3, 2, 1] as const;

function useAverage(): (value: number | null) => string {
  const t = useTranslations('feedback.summary');
  const locale = useLocale();
  return (value) =>
    value === null
      ? t('no-average')
      : new Intl.NumberFormat(locale, { minimumFractionDigits: 1 }).format(value);
}

/** One kind of rating: its average, and how many gave each number of stars. */
function Target({
  target,
  score,
  tags,
}: {
  readonly target: RatingTarget;
  readonly score: ScoreSummary;
  readonly tags: Readonly<Record<string, number>>;
}) {
  const t = useTranslations('feedback.summary');
  const average = useAverage();
  const tagLabel = useCodeLabel('tag');
  const most = Math.max(1, ...score.distribution);
  const popular = Object.entries(tags)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  return (
    <Card title={t(`target.${target}`)}>
      <p className="flex flex-wrap items-baseline gap-2">
        <span className="text-3xl font-semibold tabular-nums">{average(score.average)}</span>
        <span className="text-sm text-fg-muted">{t('ratings', { count: score.count })}</span>
      </p>
      <ul className="flex flex-col gap-1.5" aria-label={t('distribution')}>
        {STARS.map((stars) => {
          const count = score.distribution[stars - 1] ?? 0;
          return (
            <li key={stars} className="flex items-center gap-2 text-sm">
              <span className="w-14 shrink-0">{t('stars', { stars })}</span>
              <span aria-hidden="true" className="h-2 flex-1 rounded-full bg-muted">
                <span
                  className="block h-2 rounded-full bg-accent"
                  style={{ width: `${(count / most) * 100}%` }}
                />
              </span>
              <span className="w-8 shrink-0 text-end tabular-nums">{count}</span>
            </li>
          );
        })}
      </ul>
      {popular.length === 0 ? null : (
        <p className="text-sm text-fg-muted">
          {t('top-tags', {
            tags: popular.map(([tag, count]) => `${tagLabel(tag)} (${count})`).join(', '),
          })}
        </p>
      )}
    </Card>
  );
}

function Averages({
  title,
  about,
  column,
  empty,
  rows,
}: {
  readonly title: string;
  readonly about: string;
  readonly column: string;
  readonly empty: string;
  readonly rows: readonly (ScoreSummary & {
    readonly key: string;
    readonly name: React.ReactNode;
  })[];
}) {
  const t = useTranslations('feedback.summary');
  const average = useAverage();
  return (
    <Card title={title} flush>
      <p className="px-5 py-3 text-sm text-fg-muted">{about}</p>
      {rows.length === 0 ? (
        <p className="px-5 pb-5">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{title}</caption>
            <thead className="bg-subtle text-fg-muted">
              <tr>
                <th scope="col" className="px-5 py-2 text-start font-medium">
                  {column}
                </th>
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('average')}
                </th>
                <th scope="col" className="px-5 py-2 text-end font-medium">
                  {t('count')}
                </th>
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {rows.map((row) => (
                <tr key={row.key} className="border-t border-line">
                  <th scope="row" className="break-words px-5 py-3 text-start font-normal">
                    {row.name}
                  </th>
                  <td className="px-3 py-3 text-end font-semibold tabular-nums">
                    {average(row.average)}
                  </td>
                  <td className="px-5 py-3 text-end tabular-nums">{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** The ratings of a period. Rows come fewest stars first from the API; nothing is done with them. */
export function SummaryView({
  summary,
  courierNames,
}: {
  readonly summary: RatingSummary;
  readonly courierNames: Names;
}) {
  const t = useTranslations('feedback.summary');
  return (
    <div className="flex flex-col gap-4">
      {summary.capped ? <Banner tone="info">{t('capped')}</Banner> : null}
      <div className="grid gap-4 md:grid-cols-3">
        {RATING_TARGETS.map((target) => (
          <Target
            key={target}
            target={target}
            score={summary.targets[target]}
            tags={summary.tags[target]}
          />
        ))}
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Averages
          title={t('couriers.title')}
          about={t('couriers.about')}
          column={t('couriers.column')}
          empty={t('couriers.empty')}
          rows={summary.couriers.map((row) => ({
            ...row,
            key: row.courierId,
            name: <CourierLink id={row.courierId} names={courierNames} />,
          }))}
        />
        <Averages
          title={t('sellers.title')}
          about={t('sellers.about')}
          column={t('sellers.column')}
          empty={t('sellers.empty')}
          rows={summary.sellers.map((row) => ({
            ...row,
            key: row.sellerKey,
            name: row.sellerName,
          }))}
        />
      </div>
    </div>
  );
}
