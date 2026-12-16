'use client';

import { Button, Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import {
  DAY_KEYS,
  DECLINE_REASONS,
  ETA_SOURCES,
  ISO_DAYS,
  MAX_MODE_WINDOWS,
  MODES,
  type ColdState,
  type EscalationState,
  type EtaState,
  type ModeWindow,
} from './smart-state.ts';

// The structured cards of the Smart dispatch page (package 80). Each takes the editor's state
// and reports the next one; `smart-state.ts` turns it into the API's value and checks the rules.

interface EditorProps<T> {
  readonly value: T;
  readonly onChange: (next: T) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}

function Problem({ error }: { readonly error: string | undefined }) {
  return error === undefined ? null : (
    <p role="alert" className="text-sm font-medium text-critical">
      {error}
    </p>
  );
}

export function EtaEditor({ value, onChange, disabled, error }: EditorProps<EtaState>) {
  const t = useTranslations('settings.smart');
  const set = (patch: Partial<EtaState>) => onChange({ ...value, ...patch });
  return (
    <Card title={t('eta.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('eta.help')}</p>
        <Problem error={error} />
        <Select
          label={t('eta.source')}
          help={t(
            `eta.source-help.${ETA_SOURCES.includes(value.source as 'osrm') ? value.source : 'hybrid'}`,
          )}
          value={value.source}
          disabled={disabled}
          onChange={(event) => set({ source: event.target.value })}
          options={ETA_SOURCES.map((source) => ({
            value: source,
            label: t(`eta.source-name.${source}`),
          }))}
        />
        <TextField
          label={t('eta.top-k')}
          help={t('eta.top-k-help')}
          inputMode="numeric"
          value={value.topK}
          disabled={disabled}
          onChange={(event) => set({ topK: event.target.value })}
        />
        <TextField
          label={t('eta.google-top')}
          help={t('eta.google-top-help')}
          inputMode="numeric"
          value={value.googleTop}
          disabled={disabled}
          onChange={(event) => set({ googleTop: event.target.value })}
        />
        <TextField
          label={t('eta.google-cap')}
          help={t('eta.google-cap-help')}
          inputMode="numeric"
          value={value.googleMonthlyCap}
          disabled={disabled}
          onChange={(event) => set({ googleMonthlyCap: event.target.value })}
        />
      </div>
    </Card>
  );
}

export function ColdChainEditor({ value, onChange, disabled, error }: EditorProps<ColdState>) {
  const t = useTranslations('settings.smart');
  const set = (patch: Partial<ColdState>) => onChange({ ...value, ...patch });
  return (
    <Card title={t('cold.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('cold.help')}</p>
        <Problem error={error} />
        <CheckboxRow
          label={t('cold.priority')}
          help={t('cold.priority-help')}
          checked={value.priority}
          disabled={disabled}
          onChange={(event) => set({ priority: event.target.checked })}
        />
        <TextField
          label={t('cold.chilled')}
          help={t('cold.max-help')}
          inputMode="numeric"
          value={value.chilled}
          disabled={disabled}
          onChange={(event) => set({ chilled: event.target.value })}
        />
        <TextField
          label={t('cold.frozen')}
          help={t('cold.max-help')}
          inputMode="numeric"
          value={value.frozen}
          disabled={disabled}
          onChange={(event) => set({ frozen: event.target.value })}
        />
      </div>
    </Card>
  );
}

export function EscalationEditor({
  value,
  onChange,
  disabled,
  error,
}: EditorProps<EscalationState>) {
  const t = useTranslations('settings.smart');
  return (
    <Card title={t('escalation.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('escalation.help')}</p>
        <Problem error={error} />
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-medium">{t('escalation.radius')}</legend>
          <CheckboxRow
            label={t('escalation.radius-on')}
            help={t('escalation.radius-help')}
            checked={value.radius.enabled}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, radius: { ...value.radius, enabled: event.target.checked } })
            }
          />
          <TextField
            label={t('escalation.radius-round')}
            inputMode="numeric"
            value={value.radius.fromRound}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, radius: { ...value.radius, fromRound: event.target.value } })
            }
          />
          <TextField
            label={t('escalation.radius-factor')}
            help={t('escalation.radius-factor-help')}
            inputMode="decimal"
            value={value.radius.factor}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, radius: { ...value.radius, factor: event.target.value } })
            }
          />
        </fieldset>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-medium">{t('escalation.wave')}</legend>
          <CheckboxRow
            label={t('escalation.wave-on')}
            help={t('escalation.wave-help')}
            checked={value.wave.enabled}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, wave: { ...value.wave, enabled: event.target.checked } })
            }
          />
          <TextField
            label={t('escalation.wave-round')}
            inputMode="numeric"
            value={value.wave.fromRound}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, wave: { ...value.wave, fromRound: event.target.value } })
            }
          />
          <TextField
            label={t('escalation.wave-size')}
            help={t('escalation.wave-size-help')}
            inputMode="numeric"
            value={value.wave.size}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...value, wave: { ...value.wave, size: event.target.value } })
            }
          />
        </fieldset>
      </div>
    </Card>
  );
}

export function DeclineReasonsEditor({
  value,
  onChange,
  disabled,
  error,
}: EditorProps<readonly string[]>) {
  const t = useTranslations('settings.smart');
  return (
    <Card title={t('reasons.title')}>
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm text-fg-muted">{t('reasons.help')}</legend>
        <Problem error={error} />
        {DECLINE_REASONS.map((reason) => (
          <CheckboxRow
            key={reason}
            label={t(`reasons.name.${reason}`)}
            checked={value.includes(reason)}
            disabled={disabled}
            onChange={(event) =>
              onChange(
                event.target.checked ? [...value, reason] : value.filter((item) => item !== reason),
              )
            }
          />
        ))}
      </fieldset>
    </Card>
  );
}

export function AreaModesEditor({
  value,
  onChange,
  disabled,
  error,
  areas,
}: EditorProps<Readonly<Record<string, string>>> & { readonly areas: readonly string[] }) {
  const t = useTranslations('settings.smart');
  // An area the Market no longer lists but still has a mode stays editable, never dropped silently.
  const codes = [...new Set([...areas, ...Object.keys(value)])];
  return (
    <Card title={t('area-modes.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('area-modes.help')}</p>
        <Problem error={error} />
        {codes.length === 0 ? <p className="text-sm">{t('area-modes.none')}</p> : null}
        {codes.map((code) => (
          <Select
            key={code}
            label={t('area-modes.area', { area: code })}
            value={value[code] ?? ''}
            disabled={disabled}
            onChange={(event) => {
              const rest = Object.entries(value).filter(([key]) => key !== code);
              if (event.target.value !== '') rest.push([code, event.target.value]);
              onChange(Object.fromEntries(rest));
            }}
            options={[
              { value: '', label: t('area-modes.follow') },
              ...MODES.map((mode) => ({ value: mode, label: t(`mode.${mode}`) })),
            ]}
          />
        ))}
      </div>
    </Card>
  );
}

export function ModeWindowsEditor({
  value,
  onChange,
  disabled,
  error,
  areas,
}: EditorProps<readonly ModeWindow[]> & { readonly areas: readonly string[] }) {
  const t = useTranslations('settings.smart');
  const day = useTranslations('settings.day');
  const set = (index: number, patch: Partial<ModeWindow>) =>
    onChange(value.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <Card title={t('windows.title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('windows.help')}</p>
        <Problem error={error} />
        {value.length === 0 ? <p className="text-sm">{t('windows.none')}</p> : null}
        <ol className="flex flex-col gap-4">
          {value.map((row, index) => {
            const position = index + 1;
            return (
              <li
                key={index}
                className="flex flex-col gap-3 border-t border-line pt-3 first:border-0"
              >
                <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                  <legend className="mb-1 text-sm font-medium">
                    {t('windows.days', { position })}
                  </legend>
                  {ISO_DAYS.map((iso) => (
                    <CheckboxRow
                      key={iso}
                      label={day(DAY_KEYS[iso - 1] as string)}
                      checked={row.days.includes(iso)}
                      disabled={disabled}
                      onChange={(event) =>
                        set(index, {
                          days: event.target.checked
                            ? [...row.days, iso]
                            : row.days.filter((item) => item !== iso),
                        })
                      }
                    />
                  ))}
                </fieldset>
                <div className="flex flex-wrap items-end gap-3">
                  <TextField
                    type="time"
                    label={t('windows.start', { position })}
                    value={row.start}
                    disabled={disabled}
                    onChange={(event) => set(index, { start: event.target.value })}
                  />
                  <TextField
                    type="time"
                    label={t('windows.end', { position })}
                    value={row.end}
                    disabled={disabled}
                    onChange={(event) => set(index, { end: event.target.value })}
                  />
                  <Select
                    label={t('windows.mode', { position })}
                    placeholder={t('windows.choose-mode')}
                    value={row.mode}
                    disabled={disabled}
                    onChange={(event) => set(index, { mode: event.target.value })}
                    options={MODES.map((mode) => ({ value: mode, label: t(`mode.${mode}`) }))}
                  />
                </div>
                {areas.length === 0 ? null : (
                  <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
                    <legend className="mb-1 text-sm font-medium">
                      {t('windows.areas', { position })}
                    </legend>
                    {areas.map((code) => (
                      <CheckboxRow
                        key={code}
                        label={code}
                        checked={row.areas.includes(code)}
                        disabled={disabled}
                        onChange={(event) =>
                          set(index, {
                            areas: event.target.checked
                              ? [...row.areas, code]
                              : row.areas.filter((item) => item !== code),
                          })
                        }
                      />
                    ))}
                    <p className="basis-full text-sm text-fg-muted">{t('windows.areas-help')}</p>
                  </fieldset>
                )}
                <span>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={disabled}
                    aria-label={t('windows.remove-name', { position })}
                    onClick={() => onChange(value.filter((_, i) => i !== index))}
                  >
                    {t('windows.remove')}
                  </Button>
                </span>
              </li>
            );
          })}
        </ol>
        <span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || value.length >= MAX_MODE_WINDOWS}
            onClick={() =>
              onChange([
                ...value,
                {
                  days: [1, 2, 3, 4, 5],
                  start: '17:00',
                  end: '19:00',
                  mode: 'assisted',
                  areas: [],
                },
              ])
            }
          >
            {t('windows.add')}
          </Button>
        </span>
      </div>
    </Card>
  );
}
