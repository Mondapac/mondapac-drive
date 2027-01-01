import 'server-only';
import { Banner } from '@mondapac-drive/ui';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../server/server-fetch.ts';
import { FORECAST_KEYS, forecastPath, totalsOf, type Forecast } from './model.ts';

/**
 * The forecast's gaps above the shift plans (handoff 100): how many courier hours the coming
 * days are short against the forecast, with a link to the forecast page where a gap opens as a
 * shift for gig couriers. Nothing for an admin without `forecasting.forecast.view`, while the
 * forecast is off, or when the read fails (the shift plans stay the page's subject).
 */
export async function ForecastGapStrip({
  keys,
  area,
}: {
  readonly keys: ReadonlySet<string>;
  readonly area: string | null;
}) {
  if (!keys.has(FORECAST_KEYS.view)) return null;
  const read = await serverGet<Forecast>(forecastPath(area));
  if (read.kind !== 'ok' || read.body.state === 'off') return null;
  const t = await getTranslations('forecast.strip');
  const forecast = read.body;
  const short = forecast.days
    .map((day) => ({ date: day.date, ...totalsOf(day, forecast.slotMinutes) }))
    .filter((day) => day.shortSlots > 0);
  const href = `/forecast${area === null ? '' : `?area=${encodeURIComponent(area)}`}`;
  return (
    <div className="mb-4">
      <Banner tone={short.length === 0 ? 'success' : 'attention'}>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>
            {short.length === 0
              ? t('covered', { days: forecast.days.length })
              : t('short', {
                  hours:
                    Math.round(short.reduce((sum, day) => sum + day.missingCourierHours, 0) * 10) /
                    10,
                  days: short.map((day) => day.date).join(', '),
                })}
          </span>
          <a className="font-medium text-link underline" href={href}>
            {t('open')}
          </a>
        </span>
      </Banner>
    </div>
  );
}
