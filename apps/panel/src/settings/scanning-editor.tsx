'use client';

import { Button, Card, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

// Package 93: the scan mode of one area or one merchant over the Market's
// (delivery.scanning.areas and .merchants; merchant wins over area, area over Market).

const MODES = ['off', 'optional', 'required'] as const;
const STAGES = ['pickup', 'dropoff'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export const SCANNING_PATHS = {
  areas: 'delivery.scanning.areas',
  merchants: 'delivery.scanning.merchants',
} as const;

export type ScanOverride = Readonly<Partial<Record<(typeof STAGES)[number], string>>>;
export type ScanOverrides = Readonly<Record<string, ScanOverride>>;

/** The leaf's value as editable rows; anything that is not an object of objects is none. */
export function overridesFrom(value: unknown): ScanOverrides {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
      key,
      { ...(typeof entry === 'object' && entry !== null ? (entry as ScanOverride) : {}) },
    ]),
  );
}

/** What the API takes: keys and stages in one order, a row with no override left out. */
export function overridesValue(
  rows: ScanOverrides,
): Record<string, Partial<Record<(typeof STAGES)[number], string>>> {
  return Object.fromEntries(
    Object.keys(rows)
      .sort()
      .flatMap((key) => {
        const entry = Object.fromEntries(
          STAGES.flatMap((stage) => {
            const mode = rows[key]?.[stage];
            return mode === undefined ? [] : [[stage, mode]];
          }),
        );
        return Object.keys(entry).length === 0 ? [] : [[key, entry]];
      }),
  );
}

export function ScanOverridesEditor({
  kind,
  value,
  onChange,
  disabled,
  keys,
  nameOf,
}: {
  readonly kind: 'areas' | 'merchants';
  readonly value: ScanOverrides;
  readonly onChange: (next: ScanOverrides) => void;
  readonly disabled: boolean;
  /** The Market's areas, or the merchants the admin may pick (empty: type the id). */
  readonly keys: readonly string[];
  readonly nameOf: (key: string) => string;
}) {
  const t = useTranslations('settings.scanning');
  const [adding, setAdding] = useState('');
  const [bad, setBad] = useState(false);
  // Areas are all listed; merchants only once added. A stored key is never dropped silently.
  const rows = [...new Set([...(kind === 'areas' ? keys : []), ...Object.keys(value)])];
  const free = keys.filter((key) => !(key in value));

  function set(key: string, stage: (typeof STAGES)[number], mode: string): void {
    const entry = Object.fromEntries(
      Object.entries(value[key] ?? {}).filter(([name]) => name !== stage),
    );
    onChange({ ...value, [key]: mode === '' ? entry : { ...entry, [stage]: mode } });
  }

  function add(): void {
    const key = adding.trim().toLowerCase();
    const ok = keys.length > 0 ? keys.includes(key) : UUID.test(key);
    setBad(!ok);
    if (!ok) return;
    onChange({ ...value, [key]: value[key] ?? {} });
    setAdding('');
  }

  return (
    <Card title={t(`${kind}.title`)}>
      <p className="text-sm text-fg-muted">{t(`${kind}.help`)}</p>
      {rows.length === 0 ? <p className="text-sm">{t(`${kind}.none`)}</p> : null}
      {rows.map((key) => (
        <fieldset key={key} className="border-t border-line pt-3">
          <legend className="pe-2 text-sm font-semibold">{nameOf(key)}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {STAGES.map((stage) => (
              <Select
                key={stage}
                label={t(`${stage}-for`, { name: nameOf(key) })}
                value={value[key]?.[stage] ?? ''}
                disabled={disabled}
                onChange={(event) => set(key, stage, event.target.value)}
                options={[
                  { value: '', label: t('follow') },
                  ...MODES.map((mode) => ({ value: mode, label: t(`mode.${mode}`) })),
                ]}
              />
            ))}
          </div>
        </fieldset>
      ))}
      {kind === 'merchants' && !disabled ? (
        <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            {keys.length > 0 ? (
              <Select
                label={t('merchants.add-label')}
                placeholder={t('merchants.choose')}
                value={adding}
                error={bad ? t('merchants.pick-error') : undefined}
                onChange={(event) => setAdding(event.target.value)}
                options={free.map((key) => ({ value: key, label: nameOf(key) }))}
              />
            ) : (
              <TextField
                label={t('merchants.id-label')}
                value={adding}
                error={bad ? t('merchants.id-error') : undefined}
                autoComplete="off"
                onChange={(event) => setAdding(event.target.value)}
              />
            )}
          </div>
          <Button type="button" variant="secondary" onClick={add}>
            {t('merchants.add')}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}
