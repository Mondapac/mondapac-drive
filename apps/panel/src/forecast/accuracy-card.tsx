import 'server-only';
import { Badge, Card } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../server/server-fetch.ts';
import { FORECAST_KEYS, accuracyPath, accuracyTone, type ForecastAccuracy } from './model.ts';

/**
 * How well the day-ahead forecast matched the bookings (handoff 100): MAPE over the slots that
 * had bookings, WAPE and bias, over the last `accuracyDays` days. Shown on the forecast page and
 * the reports page to holders of `forecasting.forecast.view`; nothing at all for anyone else or
 * while the forecast is off.
 */
export async function ForecastAccuracyCard({
  keys,
  area = null,
}: {
  readonly keys: ReadonlySet<string>;
  readonly area?: string | null;
}) {
  if (!keys.has(FORECAST_KEYS.view)) return null;
  const t = await getTranslations('forecast.accuracy');
  const read = await serverGet<ForecastAccuracy>(accuracyPath(area));
  if (read.kind !== 'ok') {
    return (
      <Card title={t('title')}>
        <p role="alert" className="text-sm text-critical-fg">
          {t('error')}
        </p>
      </Card>
    );
  }
  const { body } = read;
  if (body.state === 'off') return null;
  const { total } = body;
  const figure = (value: number | null) => (value === null ? '–' : `${value}%`);
  const worst = [...body.days]
    .filter((day) => day.mapePercent !== null)
    .sort((a, b) => (b.mapePercent ?? 0) - (a.mapePercent ?? 0))
    .slice(0, 3);
  return (
    <Card title={t('title')}>
      <p className="text-sm text-fg-muted">{t('scope', { from: body.from, to: body.to })}</p>
      {total.slotsWithBookings === 0 ? (
        <p className="text-fg-muted">{t('none')}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t('mape')}</dt>
              <dd className="flex flex-wrap items-center gap-2 text-2xl font-semibold">
                {figure(total.mapePercent)}
                <Badge tone={accuracyTone(total.mapePercent)}>
                  {t(`grade.${accuracyTone(total.mapePercent)}`)}
                </Badge>
              </dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t('wape')}</dt>
              <dd className="text-2xl font-semibold">{figure(total.wapePercent)}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t('bias')}</dt>
              <dd className="text-2xl font-semibold">{figure(total.biasPercent)}</dd>
            </div>
            <div className="flex flex-col gap-1">
              <dt className="text-sm text-fg-muted">{t('volume')}</dt>
              <dd className="text-2xl font-semibold tabular-nums">
                {total.actual} / {total.expected}
              </dd>
            </div>
          </dl>
          {worst.length === 0 ? null : (
            <p className="text-sm text-fg-muted">
              {t('worst', {
                days: worst.map((day) => `${day.date} (${figure(day.mapePercent)})`).join(', '),
              })}
            </p>
          )}
        </>
      )}
      <p className="text-xs text-fg-muted">{t('help')}</p>
    </Card>
  );
}
