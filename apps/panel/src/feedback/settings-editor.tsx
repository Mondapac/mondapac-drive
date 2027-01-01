'use client';

import { Banner, Button, Card, CheckboxRow, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import {
  LANGUAGES,
  MAX_PRESETS,
  MAX_TAGS,
  PROBLEM_TYPES,
  TAG_PATHS,
  TRACKING_IDS,
  TRACKING_PATHS,
  type TagRow,
  type TrackingState,
} from './settings-state.ts';

/** Keeps the order the items were switched on in: the first language is the fallback. */
const toggled = (list: readonly string[], item: string, on: boolean): string[] =>
  on ? [...list, item] : list.filter((entry) => entry !== item);

export function TrackingEditor({
  value,
  onChange,
  disabled,
  errors,
  currency,
}: {
  readonly value: TrackingState;
  readonly onChange: (next: TrackingState) => void;
  readonly disabled: boolean;
  /** Messages by leaf path. */
  readonly errors: Readonly<Record<string, string>>;
  readonly currency: string;
}) {
  const t = useTranslations('settings.tracking');
  const problem = (path: string) =>
    errors[path] === undefined ? null : <Banner tone="critical">{errors[path]}</Banner>;
  const setTags = (path: string, rows: readonly TagRow[]) =>
    onChange({ ...value, tags: { ...value.tags, [path]: rows } });

  return (
    <>
      <Card title={t('hours.title')}>
        <div className="grid gap-4 sm:grid-cols-2">
          {(['dayStart', 'dayEnd'] as const).map((id) => (
            <TextField
              key={id}
              type="time"
              label={t(`hours.${id}`)}
              value={value[id]}
              disabled={disabled}
              error={errors[TRACKING_PATHS[id]]}
              onChange={(event) => onChange({ ...value, [id]: event.target.value })}
            />
          ))}
        </div>
      </Card>
      <Card title={t('tags.title')}>
        <p className="text-sm text-fg-muted">{t('tags.help')}</p>
        {TAG_PATHS.map((path) => {
          const rows = value.tags[path] ?? [];
          const group = t(`tags.${TRACKING_IDS[path]}`);
          return (
            <fieldset key={path} className="flex flex-col gap-3">
              <legend className="mb-2 font-medium">{group}</legend>
              {problem(path)}
              {rows.map((row, index) => (
                <div
                  key={index}
                  className="flex flex-col gap-2 sm:flex-row sm:items-end [&>*:not(button)]:flex-1"
                >
                  <TextField
                    label={t('tags.label', { group, position: index + 1 })}
                    value={row.label}
                    maxLength={40}
                    disabled={disabled}
                    onChange={(event) =>
                      setTags(
                        path,
                        rows.map((item, at) =>
                          at === index ? { ...item, label: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <TextField
                    label={t('tags.code', { group, position: index + 1 })}
                    value={row.code}
                    maxLength={40}
                    dir="ltr"
                    disabled={disabled}
                    onChange={(event) =>
                      setTags(
                        path,
                        rows.map((item, at) =>
                          at === index ? { ...item, code: event.target.value } : item,
                        ),
                      )
                    }
                  />
                  <Button
                    variant="secondary"
                    disabled={disabled}
                    aria-label={t('tags.remove-name', { group, position: index + 1 })}
                    onClick={() =>
                      setTags(
                        path,
                        rows.filter((_, at) => at !== index),
                      )
                    }
                  >
                    {t('remove')}
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  variant="secondary"
                  disabled={disabled || rows.length >= MAX_TAGS}
                  aria-label={t('tags.add-name', { group })}
                  onClick={() => setTags(path, [...rows, { code: '', label: '' }])}
                >
                  {t('tags.add')}
                </Button>
              </div>
            </fieldset>
          );
        })}
      </Card>
      <Card title={t('problems.title')}>
        {problem(TRACKING_PATHS.problemTypes)}
        {PROBLEM_TYPES.map((type) => (
          <CheckboxRow
            key={type}
            label={t(`problems.type.${type}`)}
            checked={value.problemTypes.includes(type)}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...value,
                problemTypes: toggled(value.problemTypes, type, event.target.checked),
              })
            }
          />
        ))}
      </Card>
      <Card title={t('presets.title')}>
        <p className="text-sm text-fg-muted">{t('presets.help')}</p>
        {problem(TRACKING_PATHS.presets)}
        {value.presets.map((amount, index) => (
          <div key={index} className="flex items-end gap-2 [&>*:first-child]:flex-1">
            <TextField
              label={t('presets.amount', { position: index + 1, currency })}
              inputMode="decimal"
              value={amount}
              disabled={disabled}
              onChange={(event) =>
                onChange({
                  ...value,
                  presets: value.presets.map((item, at) =>
                    at === index ? event.target.value : item,
                  ),
                })
              }
            />
            <Button
              variant="secondary"
              disabled={disabled}
              aria-label={t('presets.remove-name', { position: index + 1 })}
              onClick={() =>
                onChange({ ...value, presets: value.presets.filter((_, at) => at !== index) })
              }
            >
              {t('remove')}
            </Button>
          </div>
        ))}
        <div>
          <Button
            variant="secondary"
            disabled={disabled || value.presets.length >= MAX_PRESETS}
            onClick={() => onChange({ ...value, presets: [...value.presets, ''] })}
          >
            {t('presets.add')}
          </Button>
        </div>
      </Card>
      <Card title={t('languages.title')}>
        <p className="text-sm text-fg-muted">
          {value.languages[0] === undefined
            ? t('languages.help')
            : `${t('languages.help')} ${t('languages.first', {
                language: t(`languages.name.${value.languages[0]}`),
              })}`}
        </p>
        {problem(TRACKING_PATHS.languages)}
        {LANGUAGES.map((language) => (
          <CheckboxRow
            key={language}
            label={t(`languages.name.${language}`)}
            checked={value.languages.includes(language)}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...value,
                languages: toggled(value.languages, language, event.target.checked),
              })
            }
          />
        ))}
      </Card>
    </>
  );
}
