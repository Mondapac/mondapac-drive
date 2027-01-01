'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';

// Settings > Incentives: the tier levels. The first level is where everyone starts (0
// deliveries, 0 minutes); each later one needs more completed deliveries and never gets fewer
// minutes. The API checks the rules again.

export const TIER_LEVELS_PATH = 'incentives.tiers.levels';
export const MAX_TIER_LEVELS = 6;

export interface TierRow {
  readonly code: string;
  readonly minDeliveries: string;
  readonly earlyBookingMinutes: string;
}

const CODE = /^[a-z][a-z0-9-]{1,19}$/u;
const WHOLE = /^\d{1,5}$/u;

/** The editor's rows for an API value; anything malformed is left out. */
export function tierRowsFrom(value: unknown): readonly TierRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    const row = item as {
      code?: unknown;
      minDeliveries?: unknown;
      earlyBookingMinutes?: unknown;
    } | null;
    return row !== null &&
      typeof row?.code === 'string' &&
      typeof row.minDeliveries === 'number' &&
      typeof row.earlyBookingMinutes === 'number'
      ? [
          {
            code: row.code,
            minDeliveries: String(row.minDeliveries),
            earlyBookingMinutes: String(row.earlyBookingMinutes),
          },
        ]
      : [];
  });
}

/** The API value, or undefined when the levels break a rule. */
export function tierRowsValue(
  rows: readonly TierRow[],
): readonly { code: string; minDeliveries: number; earlyBookingMinutes: number }[] | undefined {
  if (rows.length === 0 || rows.length > MAX_TIER_LEVELS) return undefined;
  if (
    rows.some(
      (row) =>
        !CODE.test(row.code) ||
        !WHOLE.test(row.minDeliveries) ||
        !WHOLE.test(row.earlyBookingMinutes),
    )
  ) {
    return undefined;
  }
  const levels = rows.map((row) => ({
    code: row.code,
    minDeliveries: Number(row.minDeliveries),
    earlyBookingMinutes: Number(row.earlyBookingMinutes),
  }));
  const bad = levels.some((level, index) => {
    if (level.minDeliveries > 10_000 || level.earlyBookingMinutes > 1_440) return true;
    const before = levels[index - 1];
    return before === undefined
      ? level.minDeliveries !== 0 || level.earlyBookingMinutes !== 0
      : level.minDeliveries <= before.minDeliveries ||
          level.earlyBookingMinutes < before.earlyBookingMinutes;
  });
  if (bad || new Set(levels.map((level) => level.code)).size !== levels.length) return undefined;
  return levels;
}

export function TierLevelsEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly TierRow[];
  readonly onChange: (next: readonly TierRow[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings.incentive-tiers');
  const set = (index: number, patch: Partial<TierRow>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical-fg">
            {error}
          </p>
        )}
        {value.map((row, index) => (
          <fieldset key={index} className="grid gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
            <legend className="sr-only">{t('level', { number: index + 1 })}</legend>
            <TextField
              label={t('code')}
              maxLength={20}
              value={row.code}
              disabled={disabled}
              onChange={(event) => set(index, { code: event.target.value })}
            />
            <TextField
              label={t('min')}
              inputMode="numeric"
              value={row.minDeliveries}
              disabled={disabled || index === 0}
              onChange={(event) => set(index, { minDeliveries: event.target.value })}
            />
            <TextField
              label={t('early')}
              inputMode="numeric"
              value={row.earlyBookingMinutes}
              disabled={disabled || index === 0}
              onChange={(event) => set(index, { earlyBookingMinutes: event.target.value })}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={disabled || index === 0}
              aria-label={t('remove-level', { number: index + 1 })}
              onClick={() => onChange(value.filter((_, i) => i !== index))}
            >
              {t('remove')}
            </Button>
          </fieldset>
        ))}
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_TIER_LEVELS}
            onClick={() =>
              onChange([...value, { code: '', minDeliveries: '', earlyBookingMinutes: '' }])
            }
          >
            {t('add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
