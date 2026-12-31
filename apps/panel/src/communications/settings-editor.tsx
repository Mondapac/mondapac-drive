'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { AUDIENCES, type CommsState, type ReplyRow } from './settings-state.ts';

function Lines({
  label,
  help,
  value,
  disabled,
  error,
  ltr = false,
  onChange,
}: {
  readonly label: string;
  readonly help: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly error?: string | undefined;
  readonly ltr?: boolean;
  readonly onChange: (next: string) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-fg">
        {label}
      </label>
      <textarea
        id={id}
        rows={5}
        dir={ltr ? 'ltr' : 'auto'}
        value={value}
        disabled={disabled}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-fg"
      />
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {help}
      </p>
      {error === undefined ? null : (
        <p role="alert" className="text-sm font-medium text-critical">
          {error}
        </p>
      )}
    </div>
  );
}

/** Pool numbers, dialable prefixes, blocked words and quick replies of Settings > Calls and chat. */
export function CommunicationsEditor({
  value,
  onChange,
  disabled,
  errors,
}: {
  readonly value: CommsState;
  readonly onChange: (next: CommsState) => void;
  readonly disabled: boolean;
  readonly errors: {
    readonly poolNumbers?: string | undefined;
    readonly dialablePrefixes?: string | undefined;
    readonly blockedWords?: string | undefined;
    readonly quickReplies?: string | undefined;
  };
}) {
  const t = useTranslations('settings.comms');
  return (
    <>
      <Card title={t('label.pool-numbers')}>
        <Lines
          label={t('pool.label')}
          help={t('pool.help')}
          ltr
          value={value.poolNumbers}
          disabled={disabled}
          error={errors.poolNumbers}
          onChange={(poolNumbers) => onChange({ ...value, poolNumbers })}
        />
      </Card>
      <Card title={t('label.dialable-prefixes')}>
        <Lines
          label={t('prefixes.label')}
          help={t('prefixes.help')}
          ltr
          value={value.dialablePrefixes}
          disabled={disabled}
          error={errors.dialablePrefixes}
          onChange={(dialablePrefixes) => onChange({ ...value, dialablePrefixes })}
        />
      </Card>
      <Card title={t('label.blocked-words')}>
        <Lines
          label={t('blocked.label')}
          help={t('blocked.help')}
          value={value.blockedWords}
          disabled={disabled}
          error={errors.blockedWords}
          onChange={(blockedWords) => onChange({ ...value, blockedWords })}
        />
      </Card>
      <Card title={t('label.quick-replies')}>
        <div className="flex flex-col gap-4">
          <p className="text-sm text-fg-muted">{t('quick.help')}</p>
          {errors.quickReplies === undefined ? null : (
            <p role="alert" className="text-sm font-medium text-critical">
              {errors.quickReplies}
            </p>
          )}
          {AUDIENCES.map((audience) => {
            const rows = value.quickReplies[audience];
            const set = (next: readonly ReplyRow[]) =>
              onChange({ ...value, quickReplies: { ...value.quickReplies, [audience]: next } });
            const patch = (index: number, change: Partial<ReplyRow>) =>
              set(rows.map((row, i) => (i === index ? { ...row, ...change } : row)));
            return (
              <fieldset key={audience} className="flex flex-col gap-3">
                <legend className="mb-2 font-semibold text-fg">{t(`quick.${audience}`)}</legend>
                {rows.length === 0 ? (
                  <p className="text-sm text-fg-muted">{t('quick.none')}</p>
                ) : null}
                {rows.map((row, index) => {
                  const language = row.language.trim() || String(index + 1);
                  return (
                    <div
                      key={index}
                      className="flex flex-col gap-3 rounded-md border border-line p-4"
                    >
                      <TextField
                        label={t('quick.language')}
                        help={t('quick.language-help')}
                        maxLength={12}
                        value={row.language}
                        disabled={disabled}
                        onChange={(event) => patch(index, { language: event.target.value })}
                      />
                      <Lines
                        label={t('quick.replies', { language })}
                        help={t('quick.replies-help')}
                        value={row.text}
                        disabled={disabled}
                        onChange={(text) => patch(index, { text })}
                      />
                      <span>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={disabled}
                          aria-label={t('quick.remove-name', {
                            language,
                            audience: t(`quick.${audience}`),
                          })}
                          onClick={() => set(rows.filter((_, i) => i !== index))}
                        >
                          {t('quick.remove')}
                        </Button>
                      </span>
                    </div>
                  );
                })}
                <span>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={disabled}
                    aria-label={t('quick.add-name', { audience: t(`quick.${audience}`) })}
                    onClick={() => set([...rows, { language: '', text: '' }])}
                  >
                    {t('quick.add')}
                  </Button>
                </span>
              </fieldset>
            );
          })}
        </div>
      </Card>
    </>
  );
}
