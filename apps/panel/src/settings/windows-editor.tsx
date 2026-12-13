'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

// The scheduled planner's delivery windows (handoff 65, settings follow-up): start and end times
// of each window in the Market's zone, in order and not overlapping. The API checks the rules
// again (1 to 12 windows, start before end).

export interface WindowRow {
  readonly start: string;
  readonly end: string;
}

const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
/** The most windows a day may have (the Market file's rule). */
export const MAX_WINDOWS = 12;

/** The editor's rows for an API value; anything else is no window. */
export function windowsFrom(value: unknown): readonly WindowRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as { start?: unknown; end?: unknown } | null;
    return row !== null && typeof row?.start === 'string' && typeof row.end === 'string'
      ? [{ start: row.start, end: row.end }]
      : [];
  });
}

/**
 * The API value, or undefined when a time is malformed, a window does not start before it ends,
 * or windows overlap or are out of order.
 */
export function windowsValue(rows: readonly WindowRow[]): readonly WindowRow[] | undefined {
  if (rows.length === 0 || rows.length > MAX_WINDOWS) return undefined;
  for (const [index, row] of rows.entries()) {
    if (!TIME.test(row.start) || !TIME.test(row.end) || row.start >= row.end) return undefined;
    if (index > 0 && (rows[index - 1] as WindowRow).end > row.start) return undefined;
  }
  return rows.map((row) => ({ start: row.start, end: row.end }));
}

export function WindowsEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly WindowRow[];
  readonly onChange: (next: readonly WindowRow[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings.windows');
  const set = (index: number, patch: Partial<WindowRow>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        <ol className="flex flex-col gap-3">
          {value.map((row, index) => (
            <li key={index} className="flex flex-wrap items-end gap-3">
              <TextField
                type="time"
                label={t('start', { position: index + 1 })}
                value={row.start}
                disabled={disabled}
                onChange={(event) => set(index, { start: event.target.value })}
              />
              <TextField
                type="time"
                label={t('end', { position: index + 1 })}
                value={row.end}
                disabled={disabled}
                onChange={(event) => set(index, { end: event.target.value })}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={disabled || value.length <= 1}
                aria-label={t('remove-name', { position: index + 1 })}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                {t('remove')}
              </Button>
            </li>
          ))}
        </ol>
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_WINDOWS}
            onClick={() => {
              const last = value.at(-1);
              const start = last?.end ?? '09:00';
              const hour = Math.min(23, Number(start.slice(0, 2)) + 3);
              onChange([...value, { start, end: `${String(hour).padStart(2, '0')}:00` }]);
            }}
          >
            {t('add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
