'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

// Settings > Demand forecast (handoff 100): promotions and holidays that change the expected
// deliveries of one day. Percent is of the usual day: 150 means half as many again, 0 a closed
// day. The API checks the rules again (date, a label of at most 60, 0..1000, each date once).

export interface ForecastEvent {
  readonly date: string;
  readonly label: string;
  readonly percent: string;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const WHOLE = /^\d{1,4}$/u;
export const FORECAST_EVENTS_PATH = 'forecasting.events';
export const MAX_FORECAST_EVENTS = 100;

/** The editor's rows for an API value; anything malformed is left out. */
export function forecastEventsFrom(value: unknown): readonly ForecastEvent[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as { date?: unknown; label?: unknown; percent?: unknown } | null;
    return row !== null &&
      typeof row?.date === 'string' &&
      typeof row.label === 'string' &&
      typeof row.percent === 'number'
      ? [{ date: row.date, label: row.label, percent: String(row.percent) }]
      : [];
  });
}

/** The API value, or undefined when a row is malformed or a date is listed twice. */
export function forecastEventsValue(
  rows: readonly ForecastEvent[],
): readonly { date: string; label: string; percent: number }[] | undefined {
  const kept = rows.filter(
    (row) => row.date !== '' || row.label.trim() !== '' || row.percent.trim() !== '',
  );
  if (kept.length > MAX_FORECAST_EVENTS) return undefined;
  const bad = (row: ForecastEvent) =>
    !DATE.test(row.date) ||
    row.label.trim() === '' ||
    row.label.trim().length > 60 ||
    !WHOLE.test(row.percent.trim()) ||
    Number(row.percent) > 1000;
  if (kept.some(bad)) return undefined;
  if (new Set(kept.map((row) => row.date)).size !== kept.length) return undefined;
  return kept.map((row) => ({
    date: row.date,
    label: row.label.trim(),
    percent: Number(row.percent.trim()),
  }));
}

export function ForecastEventsEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly ForecastEvent[];
  readonly onChange: (next: readonly ForecastEvent[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings');
  const set = (index: number, patch: Partial<ForecastEvent>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('forecast-events.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('forecast-events.help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        {value.map((row, index) => (
          <div key={index} className="grid gap-3 sm:grid-cols-[12rem_1fr_8rem_auto] sm:items-end">
            <TextField
              type="date"
              label={t('hours.date')}
              value={row.date}
              disabled={disabled}
              onChange={(event) => set(index, { date: event.target.value })}
            />
            <TextField
              label={t('hours.label')}
              maxLength={60}
              value={row.label}
              disabled={disabled}
              onChange={(event) => set(index, { label: event.target.value })}
            />
            <TextField
              label={t('forecast-events.percent')}
              inputMode="numeric"
              value={row.percent}
              disabled={disabled}
              onChange={(event) => set(index, { percent: event.target.value })}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              {t('hours.remove-date')}
            </Button>
          </div>
        ))}
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_FORECAST_EVENTS}
            onClick={() => onChange([...value, { date: '', label: '', percent: '100' }])}
          >
            {t('forecast-events.add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
