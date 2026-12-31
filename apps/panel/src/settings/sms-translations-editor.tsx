'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import {
  MAX_TRANSLATIONS,
  SMS_KINDS,
  blankTranslation,
  type SmsKind,
  type TranslationRow,
} from './sms-translations.ts';

// The recipient SMS in more languages (package 81): one block per language with its tag, every
// template (running late may stay empty), the PIN sentence and the opt-out text. A recipient whose booking names one of these
// languages gets it; anyone else gets the Market's own texts above.

const KIND_IDS: Readonly<Record<SmsKind, string>> = {
  booked: 'sms-booked',
  on_the_way: 'sms-on-the-way',
  arriving: 'sms-arriving',
  delayed: 'sms-delayed',
  delivered: 'sms-delivered',
  failed: 'sms-failed',
};

function TextArea({
  id,
  label,
  value,
  maxLength,
  help,
  disabled,
  onChange,
}: {
  readonly help?: string | undefined;
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly maxLength: number;
  readonly disabled: boolean;
  readonly onChange: (next: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {label}
      </label>
      <textarea
        id={id}
        rows={2}
        dir="auto"
        maxLength={maxLength}
        value={value}
        disabled={disabled}
        aria-describedby={help === undefined ? undefined : `${id}-help`}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
      />
      {help === undefined ? null : (
        <p id={`${id}-help`} className="text-sm text-fg-muted">
          {help}
        </p>
      )}
    </div>
  );
}

export function SmsTranslationsEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly TranslationRow[];
  readonly onChange: (next: readonly TranslationRow[]) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('settings.sms-translations');
  const root = useTranslations();
  const baseId = useId();
  const set = (index: number, patch: Partial<TranslationRow>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical">
            {error}
          </p>
        )}
        {value.length === 0 ? <p className="text-sm text-fg-muted">{t('none')}</p> : null}
        <ol className="flex flex-col gap-4">
          {value.map((row, index) => {
            const name = row.language.trim() === '' ? String(index + 1) : row.language.trim();
            return (
              <li key={index}>
                <fieldset className="flex flex-col gap-3 rounded-md border border-line p-4">
                  <legend className="px-1 text-sm font-semibold text-fg">
                    {t('language-name', { language: name })}
                  </legend>
                  <TextField
                    label={t('language')}
                    help={t('language-help')}
                    maxLength={12}
                    value={row.language}
                    disabled={disabled}
                    onChange={(event) => set(index, { language: event.target.value })}
                  />
                  {SMS_KINDS.map((kind) => (
                    <TextArea
                      key={kind}
                      id={`${baseId}-${index}-${kind}`}
                      label={root(`settings.field.${KIND_IDS[kind]}`)}
                      value={row.templates[kind]}
                      maxLength={400}
                      help={kind === 'delayed' ? t('delayed-optional') : undefined}
                      disabled={disabled}
                      onChange={(next) =>
                        set(index, { templates: { ...row.templates, [kind]: next } })
                      }
                    />
                  ))}
                  <TextArea
                    id={`${baseId}-${index}-pin`}
                    label={t('pin-text')}
                    value={row.pinText}
                    maxLength={80}
                    disabled={disabled}
                    onChange={(next) => set(index, { pinText: next })}
                  />
                  <TextArea
                    id={`${baseId}-${index}-opt-out`}
                    label={t('opt-out-text')}
                    value={row.optOutText}
                    maxLength={60}
                    disabled={disabled}
                    onChange={(next) => set(index, { optOutText: next })}
                  />
                  <span>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={disabled}
                      aria-label={t('remove-name', { language: name })}
                      onClick={() => onChange(value.filter((_, i) => i !== index))}
                    >
                      {t('remove')}
                    </Button>
                  </span>
                </fieldset>
              </li>
            );
          })}
        </ol>
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_TRANSLATIONS}
            onClick={() => onChange([...value, blankTranslation()])}
          >
            {t('add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
