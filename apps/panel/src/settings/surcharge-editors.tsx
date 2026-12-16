'use client';

import { Button, Card, CheckboxRow, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { WEEKDAYS } from './hours-editor.tsx';

// The lists of the Surcharges page (panel gaps, 2026-12-16): the peak windows (weekdays and a
// local start and end) and the public-holiday dates. The API checks the rules again (start before
// end, each day and date once, at most 12 windows and 100 dates).

type Weekday = (typeof WEEKDAYS)[number];

export interface PeakWindow {
  readonly days: readonly Weekday[];
  readonly start: string;
  readonly end: string;
}

export interface HolidayDate {
  readonly date: string;
  readonly label: string;
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
/** The most peak windows and holiday dates (the Market file's rules). */
export const MAX_PEAK_WINDOWS = 12;
export const MAX_HOLIDAYS = 100;

/** The editor's rows for an API value; anything malformed is left out. */
export function peakWindowsFrom(value: unknown): readonly PeakWindow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as { days?: unknown; start?: unknown; end?: unknown } | null;
    if (row === null || typeof row !== 'object') return [];
    if (typeof row.start !== 'string' || typeof row.end !== 'string') return [];
    const days = Array.isArray(row.days)
      ? WEEKDAYS.filter((day) => (row.days as unknown[]).includes(day))
      : [];
    return [{ days, start: row.start, end: row.end }];
  });
}

/** The API value, or undefined when a window has no day, a bad time, or ends before it starts. */
export function peakWindowsValue(rows: readonly PeakWindow[]): readonly PeakWindow[] | undefined {
  if (rows.length > MAX_PEAK_WINDOWS) return undefined;
  for (const row of rows) {
    if (row.days.length === 0) return undefined;
    if (!TIME.test(row.start) || !TIME.test(row.end) || row.start >= row.end) return undefined;
  }
  return rows.map((row) => ({
    days: WEEKDAYS.filter((day) => row.days.includes(day)),
    start: row.start,
    end: row.end,
  }));
}

export function holidaysFrom(value: unknown): readonly HolidayDate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as { date?: unknown; label?: unknown } | null;
    return row !== null && typeof row?.date === 'string' && typeof row.label === 'string'
      ? [{ date: row.date, label: row.label }]
      : [];
  });
}

/** The API value, or undefined when a date is malformed, unnamed or listed twice. */
export function holidaysValue(rows: readonly HolidayDate[]): readonly HolidayDate[] | undefined {
  const kept = rows.filter((row) => row.date !== '' || row.label.trim() !== '');
  if (kept.length > MAX_HOLIDAYS) return undefined;
  if (kept.some((row) => !DATE.test(row.date) || row.label.trim() === '')) return undefined;
  if (new Set(kept.map((row) => row.date)).size !== kept.length) return undefined;
  return kept.map((row) => ({ date: row.date, label: row.label.trim() }));
}

export function PeakWindowsEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly PeakWindow[];
  readonly onChange: (next: readonly PeakWindow[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings');
  const set = (index: number, patch: Partial<PeakWindow>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('peak.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('peak.help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        {value.length === 0 ? <p className="text-sm">{t('peak.none')}</p> : null}
        <ol className="flex flex-col gap-4">
          {value.map((row, index) => (
            <li
              key={index}
              className="flex flex-col gap-3 border-t border-line pt-3 first:border-0"
            >
              <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                <legend className="mb-1 text-sm font-medium">
                  {t('peak.days', { position: index + 1 })}
                </legend>
                {WEEKDAYS.map((day) => (
                  <CheckboxRow
                    key={day}
                    label={t(`day.${day}`)}
                    checked={row.days.includes(day)}
                    disabled={disabled}
                    onChange={(event) =>
                      set(index, {
                        days: event.target.checked
                          ? [...row.days, day]
                          : row.days.filter((item) => item !== day),
                      })
                    }
                  />
                ))}
              </fieldset>
              <div className="flex flex-wrap items-end gap-3">
                <TextField
                  type="time"
                  label={t('peak.start', { position: index + 1 })}
                  value={row.start}
                  disabled={disabled}
                  onChange={(event) => set(index, { start: event.target.value })}
                />
                <TextField
                  type="time"
                  label={t('peak.end', { position: index + 1 })}
                  value={row.end}
                  disabled={disabled}
                  onChange={(event) => set(index, { end: event.target.value })}
                />
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled}
                  aria-label={t('peak.remove-name', { position: index + 1 })}
                  onClick={() => onChange(value.filter((_, i) => i !== index))}
                >
                  {t('peak.remove')}
                </Button>
              </div>
            </li>
          ))}
        </ol>
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_PEAK_WINDOWS}
            onClick={() =>
              onChange([
                ...value,
                { days: ['mon', 'tue', 'wed', 'thu', 'fri'], start: '17:00', end: '19:00' },
              ])
            }
          >
            {t('peak.add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}

export function HolidaysEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly HolidayDate[];
  readonly onChange: (next: readonly HolidayDate[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings');
  const set = (index: number, patch: Partial<HolidayDate>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('holidays.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('holidays.help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        {value.map((row, index) => (
          <div key={index} className="grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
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
            disabled={disabled || value.length >= MAX_HOLIDAYS}
            onClick={() => onChange([...value, { date: '', label: '' }])}
          >
            {t('holidays.add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
