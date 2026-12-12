import { getLocale, getTranslations } from 'next-intl/server';
import type { HistoryEntry } from '../ops/types.ts';
import { formatInstant } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';

/** One cold-box reading of the history. */
export interface Reading {
  readonly at: string;
  readonly celsius: number;
}

/** The cold-box readings of a delivery's history, oldest first. */
export function readingsOf(history: readonly HistoryEntry[]): Reading[] {
  return history
    .filter((entry) => typeof entry.temperatureCelsius === 'number')
    .map((entry) => ({ at: entry.at, celsius: entry.temperatureCelsius as number }));
}

const W = 320;
const H = 110;

/**
 * The chart's geometry: x by time (evenly spread when the times are equal), y from a range that
 * always holds the limit with a margin, so the breach line is always drawn.
 */
export function chartGeometry(readings: readonly Reading[], limit: number) {
  const values = [...readings.map((reading) => reading.celsius), limit];
  const low = Math.floor(Math.min(...values, 0) - 1);
  const high = Math.ceil(Math.max(...values) + 1);
  const times = readings.map((reading) => Date.parse(reading.at));
  const first = Math.min(...times);
  const span = Math.max(...times) - first;
  const x = (index: number) =>
    readings.length < 2
      ? W / 2
      : span > 0
        ? ((times[index]! - first) / span) * W
        : (index / (readings.length - 1)) * W;
  const y = (celsius: number) => H - ((celsius - low) / (high - low)) * H;
  return {
    low,
    high,
    limitY: y(limit),
    points: readings.map((reading, index) => ({
      x: x(index),
      y: y(reading.celsius),
      over: reading.celsius > limit,
    })),
  };
}

/**
 * The cold-box readings as a small line chart with the parcel's limit as a dashed line; a
 * reading over the limit is a filled red dot. The figure caption says the same in words, and a
 * table lists every reading for screen readers.
 */
export async function ColdChainChart({
  history,
  limit,
  zone,
}: {
  readonly history: readonly HistoryEntry[];
  readonly limit: number;
  readonly zone: string;
}) {
  const t = await getTranslations('deliveries.cold');
  const locale = await getLocale();
  const readings = readingsOf(history);
  const degrees = (value: number) =>
    `${numberFormat(locale, { maximumFractionDigits: 1 }).format(value)} °C`;
  if (readings.length === 0) {
    return <p className="text-sm text-fg-muted">{t('none', { limit: degrees(limit) })}</p>;
  }
  const { low, high, limitY, points } = chartGeometry(readings, limit);
  const highest = Math.max(...readings.map((reading) => reading.celsius));
  const breached = highest > limit;
  return (
    <figure className="flex flex-col gap-2">
      <svg
        viewBox={`-40 -10 ${W + 50} ${H + 30}`}
        className="h-auto w-full max-w-md"
        role="img"
        aria-label={t('chart-label', { limit: degrees(limit), highest: degrees(highest) })}
      >
        {[low, high].map((value) => (
          <text
            key={value}
            x={-8}
            y={value === low ? H + 4 : 4}
            textAnchor="end"
            fontSize="11"
            className="fill-fg-muted"
          >
            {`${value}°`}
          </text>
        ))}
        <line x1={0} x2={W} y1={H} y2={H} className="stroke-line" />
        <line
          x1={0}
          x2={W}
          y1={limitY}
          y2={limitY}
          strokeDasharray="4 4"
          className="stroke-critical-fg"
        />
        <text x={W} y={limitY - 5} textAnchor="end" fontSize="11" className="fill-critical-fg">
          {t('limit', { limit: degrees(limit) })}
        </text>
        {points.length > 1 ? (
          <polyline
            fill="none"
            strokeWidth="2.5"
            className="stroke-info-fg"
            points={points.map((point) => `${point.x},${point.y}`).join(' ')}
          />
        ) : null}
        {points.map((point, index) => (
          <circle
            key={index}
            cx={point.x}
            cy={point.y}
            r={point.over ? 5 : 3.5}
            className={point.over ? 'fill-critical-fg' : 'fill-info-fg'}
          />
        ))}
        <text x={0} y={H + 18} fontSize="11" className="fill-fg-muted">
          {t('first')}
        </text>
        <text x={W} y={H + 18} textAnchor="end" fontSize="11" className="fill-fg-muted">
          {t('last')}
        </text>
      </svg>
      <figcaption className={breached ? 'font-medium text-critical-fg' : 'text-sm text-fg-muted'}>
        {breached
          ? t('breached', { highest: degrees(highest), limit: degrees(limit) })
          : t('within', { limit: degrees(limit) })}
      </figcaption>
      <div className="sr-only overflow-x-auto">
        <table>
          <caption>{t('table-caption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('at')}</th>
              <th scope="col">{t('reading')}</th>
            </tr>
          </thead>
          <tbody>
            {readings.map((reading, index) => (
              <tr key={index}>
                <td>{formatInstant(reading.at, locale, zone)}</td>
                <td>{degrees(reading.celsius)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
