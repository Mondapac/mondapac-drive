'use client';

import { Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import type { AiState } from './ai-state.ts';

/**
 * Settings > AI's structured part (handoff 84): each capability's switch and day cap, and the
 * models to try in order from the approved catalogue (the panel never types a model id).
 */
export function AiEditor({
  value,
  onChange,
  families,
  disabled,
  errors,
}: {
  readonly value: AiState;
  readonly onChange: (next: AiState) => void;
  /** The catalogue's model families (from the AI status). */
  readonly families: readonly string[];
  readonly disabled: boolean;
  readonly errors: Readonly<Record<string, string | undefined>>;
}) {
  const t = useTranslations();
  const known = (id: string) =>
    t.has(`settings.ai.capability.${id}`) ? t(`settings.ai.capability.${id}`) : id;
  return (
    <>
      <Card title={t('settings.card.ai-capabilities')}>
        <div className="flex flex-col gap-5">
          <p className="text-sm text-fg-muted">{t('settings.ai.capabilities-help')}</p>
          {Object.keys(value.on).map((id) => (
            <div key={id} className="flex flex-col gap-3 border-b border-line pb-4 last:border-0">
              <CheckboxRow
                label={known(id)}
                {...(t.has(`settings.ai.about.${id}`)
                  ? { help: t(`settings.ai.about.${id}`) }
                  : {})}
                checked={value.on[id] === true}
                disabled={disabled}
                onChange={(event) =>
                  onChange({ ...value, on: { ...value.on, [id]: event.target.checked } })
                }
              />
              <TextField
                label={t('settings.ai.day-cap')}
                help={t('settings.ai.day-cap-help')}
                inputMode="decimal"
                value={value.day[id] ?? ''}
                disabled={disabled}
                error={errors.capabilityDay}
                onChange={(event) =>
                  onChange({ ...value, day: { ...value.day, [id]: event.target.value } })
                }
              />
            </div>
          ))}
        </div>
      </Card>
      <Card title={t('settings.card.ai-models')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('settings.ai.models-help')}</p>
          {value.models.map((model, index) => (
            <Select
              key={index}
              label={t(index === 0 ? 'settings.ai.model-first' : 'settings.ai.model-next', {
                n: String(index + 1),
              })}
              value={model}
              disabled={disabled}
              error={index === 0 ? errors.models : undefined}
              onChange={(event) => {
                const models = [...value.models];
                models[index] = event.target.value;
                onChange({ ...value, models });
              }}
              options={[
                { value: '', label: t('settings.ai.model-none') },
                ...[...new Set([...families, ...(model === '' ? [] : [model])])].map((family) => ({
                  value: family,
                  label: family,
                })),
              ]}
            />
          ))}
        </div>
      </Card>
    </>
  );
}
