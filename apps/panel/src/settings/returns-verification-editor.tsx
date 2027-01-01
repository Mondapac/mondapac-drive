'use client';

import { Button, Card, CheckboxRow, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { exponentOf, scaledText, scaledValue } from './units.ts';

// Package 102: the structured leaves of Settings > Returns and ID checks: the return types with
// their fees, the item categories with their ID and age rule, and the ways a courier may check
// an ID. The scalar leaves are ordinary fields (pages.ts).

export const RETURNS_VERIFICATION_PATHS = {
  types: 'delivery.returns.types',
  categories: 'delivery.verification.categories',
  methods: 'delivery.verification.methods',
} as const;

const CODE = /^[a-z0-9][a-z0-9-]{0,39}$/u;
export const METHODS = ['id-photo', 'id-scan', 'visual'] as const;

export interface ReturnTypeRow {
  readonly enabled: boolean;
  /** Minor units. */
  readonly fee: number;
}
export interface CategoryRow {
  readonly idRequired: boolean;
  readonly minimumAge: number | null;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The return types as rows; anything malformed reads as none. */
export function returnTypesFrom(value: unknown): Readonly<Record<string, ReturnTypeRow>> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([code, row]) => [
      code,
      {
        enabled: isObject(row) && row['enabled'] === true,
        fee: isObject(row) && typeof row['fee'] === 'number' ? row['fee'] : 0,
      },
    ]),
  );
}

/** The categories as rows; anything malformed reads as none. */
export function categoriesFrom(value: unknown): Readonly<Record<string, CategoryRow>> {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).map(([code, row]) => [
      code,
      {
        idRequired: isObject(row) && row['idRequired'] === true,
        minimumAge:
          isObject(row) && typeof row['minimumAge'] === 'number' ? row['minimumAge'] : null,
      },
    ]),
  );
}

export function methodsFrom(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** A rows object with its keys in one order, as the API stores and compares it. */
export function sortedRows<T>(rows: Readonly<Record<string, T>>): Record<string, T> {
  return Object.fromEntries(
    Object.keys(rows)
      .sort()
      .map((key) => [key, rows[key]!]),
  );
}

/** The methods in the catalogue's order. */
export function sortedMethods(methods: readonly string[]): string[] {
  return METHODS.filter((method) => methods.includes(method));
}

function AddCode({
  onAdd,
  taken,
  label,
  disabled,
}: {
  readonly onAdd: (code: string) => void;
  readonly taken: readonly string[];
  readonly label: string;
  readonly disabled: boolean;
}) {
  const t = useTranslations('settings.returns-verification');
  const [code, setCode] = useState('');
  const [bad, setBad] = useState(false);
  if (disabled) return null;
  function add(): void {
    const next = code.trim().toLowerCase();
    const ok = CODE.test(next) && !taken.includes(next);
    setBad(!ok);
    if (!ok) return;
    onAdd(next);
    setCode('');
  }
  return (
    <div className="flex flex-col gap-3 border-t border-line pt-3 sm:flex-row sm:items-end">
      <div className="min-w-0 flex-1">
        <TextField
          label={label}
          value={code}
          autoComplete="off"
          error={bad ? t('code-error') : undefined}
          onChange={(event) => setCode(event.target.value)}
        />
      </div>
      <Button type="button" variant="secondary" onClick={add}>
        {t('add')}
      </Button>
    </div>
  );
}

/** The Market's return types: on or off, and the fee a return of the type adds to the price. */
export function ReturnTypesEditor({
  value,
  onChange,
  disabled,
  currency,
}: {
  readonly value: Readonly<Record<string, ReturnTypeRow>>;
  readonly onChange: (next: Readonly<Record<string, ReturnTypeRow>>) => void;
  readonly disabled: boolean;
  readonly currency: string;
}) {
  const t = useTranslations('settings.returns-verification');
  const places = exponentOf(currency);
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>({});
  const codes = Object.keys(value).sort();
  return (
    <Card title={t('types.title')}>
      <p className="text-sm text-fg-muted">{t('types.help', { currency })}</p>
      {codes.length === 0 ? <p className="text-sm">{t('types.none')}</p> : null}
      {codes.map((code) => {
        const row = value[code]!;
        const shown = texts[code] ?? scaledText(row.fee, places);
        const fee = scaledValue(shown, places);
        return (
          <fieldset key={code} className="border-t border-line pt-3">
            <legend className="pe-2 text-sm font-semibold">{t('types.name', { code })}</legend>
            <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
              <CheckboxRow
                label={t('types.enabled', { code })}
                checked={row.enabled}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...value, [code]: { ...row, enabled: event.target.checked } })
                }
              />
              <TextField
                label={t('types.fee', { code, currency })}
                inputMode="decimal"
                value={shown}
                disabled={disabled}
                error={fee === null || fee < 0 ? t('types.fee-error') : undefined}
                onChange={(event) => {
                  setTexts({ ...texts, [code]: event.target.value });
                  const next = scaledValue(event.target.value, places);
                  if (next !== null && next >= 0)
                    onChange({ ...value, [code]: { ...row, fee: next } });
                }}
              />
            </div>
          </fieldset>
        );
      })}
      <AddCode
        label={t('types.add-label')}
        taken={codes}
        disabled={disabled}
        onAdd={(code) => onChange({ ...value, [code]: { enabled: false, fee: 0 } })}
      />
    </Card>
  );
}

/** The restricted item categories: whether an ID is checked, and the least age. */
export function CategoriesEditor({
  value,
  onChange,
  disabled,
}: {
  readonly value: Readonly<Record<string, CategoryRow>>;
  readonly onChange: (next: Readonly<Record<string, CategoryRow>>) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations('settings.returns-verification');
  const codes = Object.keys(value).sort();
  return (
    <Card title={t('categories.title')}>
      <p className="text-sm text-fg-muted">{t('categories.help')}</p>
      {codes.length === 0 ? <p className="text-sm">{t('categories.none')}</p> : null}
      {codes.map((code) => {
        const row = value[code]!;
        const age = row.minimumAge;
        const ageBad = age !== null && (!Number.isInteger(age) || age < 1 || age > 99);
        return (
          <fieldset key={code} className="border-t border-line pt-3">
            <legend className="pe-2 text-sm font-semibold">{t('categories.name', { code })}</legend>
            <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
              <CheckboxRow
                label={t('categories.id-required', { code })}
                checked={row.idRequired || age !== null}
                disabled={disabled || age !== null}
                onChange={(event) =>
                  onChange({ ...value, [code]: { ...row, idRequired: event.target.checked } })
                }
              />
              <TextField
                label={t('categories.minimum-age', { code })}
                inputMode="numeric"
                value={age === null ? '' : String(age)}
                disabled={disabled}
                error={ageBad ? t('categories.age-error') : undefined}
                onChange={(event) => {
                  const text = event.target.value.trim();
                  const next = text === '' ? null : Number(text);
                  onChange({
                    ...value,
                    [code]: { idRequired: row.idRequired || next !== null, minimumAge: next },
                  });
                }}
              />
            </div>
            {!disabled ? (
              <div className="mt-2">
                <Button
                  type="button"
                  variant="link"
                  onClick={() =>
                    onChange(
                      Object.fromEntries(Object.entries(value).filter(([key]) => key !== code)),
                    )
                  }
                >
                  {t('categories.remove', { code })}
                </Button>
              </div>
            ) : null}
          </fieldset>
        );
      })}
      <AddCode
        label={t('categories.add-label')}
        taken={codes}
        disabled={disabled}
        onAdd={(code) => onChange({ ...value, [code]: { idRequired: true, minimumAge: 18 } })}
      />
    </Card>
  );
}

/** The ways a courier may check an ID; at least one. */
export function MethodsEditor({
  value,
  onChange,
  disabled,
}: {
  readonly value: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
  readonly disabled: boolean;
}) {
  const t = useTranslations('settings.returns-verification');
  return (
    <Card title={t('methods.title')}>
      <p className="text-sm text-fg-muted">{t('methods.help')}</p>
      {METHODS.map((method) => (
        <CheckboxRow
          key={method}
          label={t(`methods.${method}`)}
          checked={value.includes(method)}
          disabled={disabled || (value.length === 1 && value.includes(method))}
          onChange={(event) => {
            const next = event.target.checked
              ? [...value, method]
              : value.filter((item) => item !== method);
            // At least one method stays: the API refuses an empty list.
            if (next.length > 0) onChange(sortedMethods(next));
          }}
        />
      ))}
    </Card>
  );
}
