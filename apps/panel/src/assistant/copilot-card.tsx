'use client';

import { Badge, Button, Card, Select } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import type { AiSuggestionBody } from '../ai/ai-suggestion.tsx';
import { callApi } from '../api/client.ts';
import { languageName } from './state.ts';

const AUDIENCES = ['merchant', 'recipient'] as const;

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking' }
  | { readonly kind: 'answer'; readonly body: AiSuggestionBody }
  | {
      readonly kind: 'failed';
      readonly code: 'not-available' | 'failed' | 'invalid' | 'not-found';
    };

const ERRORS: Readonly<Record<string, 'not-available' | 'invalid' | 'not-found'>> = {
  'ai.not-available': 'not-available',
  'assistant.invalid-input': 'invalid',
  'delivery.not-found': 'not-found',
};

/** One suggestion: asked on a click, shown as plain text, copied by hand. Nothing is sent. */
function useSuggestion(csrfToken: string) {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const inFlight = useRef(false);
  async function ask(path: string, body?: unknown): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setState({ kind: 'asking' });
    const result = await callApi<AiSuggestionBody>('POST', path, body, csrfToken);
    inFlight.current = false;
    if (result.ok && typeof result.body.text === 'string') {
      setState({ kind: 'answer', body: result.body });
    } else {
      const code = result.ok ? 'ai.failed' : result.failure.code;
      setState({ kind: 'failed', code: ERRORS[code] ?? 'failed' });
    }
  }
  return { state, ask, clear: () => setState({ kind: 'idle' }) };
}

function Answer({ state, language }: { readonly state: State; readonly language?: string }) {
  const t = useTranslations('assistant.copilot');
  const root = useTranslations('ai');
  const [copied, setCopied] = useState<{ readonly text: string; readonly ok: boolean } | null>(
    null,
  );
  if (state.kind === 'failed') {
    return (
      <p role="status" className="text-sm text-fg-muted">
        {t(`error.${state.code}`)}
      </p>
    );
  }
  if (state.kind !== 'answer') return null;
  const { text, model } = state.body;
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ text, ok: true });
    } catch {
      setCopied({ text, ok: false });
    }
  }
  return (
    <div className="flex w-full flex-col gap-2 rounded-md border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="info">{root('label')}</Badge>
        <span className="text-xs text-fg-muted">{root('model', { model })}</span>
      </div>
      <p className="whitespace-pre-line break-words text-sm" dir="auto" lang={language}>
        {text}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => void copy()}>
          {t('copy')}
        </Button>
        <span role="status" className="text-sm text-fg-muted">
          {copied?.text === text ? t(copied.ok ? 'copied' : 'copy-failed') : ''}
        </span>
      </div>
    </div>
  );
}

export function CopilotCard({
  deliveryId,
  summary,
  replyDraft,
  languages,
  csrfToken,
}: {
  readonly deliveryId: string;
  readonly summary: boolean;
  readonly replyDraft: boolean;
  /** The languages a reply may be drafted in (at least one). */
  readonly languages: readonly string[];
  readonly csrfToken: string;
}) {
  const t = useTranslations('assistant.copilot');
  const root = useTranslations('ai');
  const uiLocale = useLocale();
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>('merchant');
  const [language, setLanguage] = useState(languages[0] ?? 'en');
  const summarised = useSuggestion(csrfToken);
  const drafted = useSuggestion(csrfToken);
  if (!summary && !replyDraft) return null;
  const base = `assistant/admin/deliveries/${deliveryId}`;
  const drafting = drafted.state.kind === 'asking';
  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {summary ? (
          <div className="flex flex-col items-start gap-3">
            <Button
              variant="secondary"
              disabled={summarised.state.kind === 'asking'}
              onClick={() => void summarised.ask(`${base}/summary`)}
            >
              {summarised.state.kind === 'asking' ? root('asking') : t('summarise')}
            </Button>
            <Answer state={summarised.state} />
          </div>
        ) : null}
        {replyDraft ? (
          <div
            className={`flex flex-col items-start gap-3 ${summary ? 'border-t border-line pt-4' : ''}`}
          >
            <div className="grid w-full gap-3 sm:grid-cols-2">
              <Select
                label={t('audience')}
                value={audience}
                disabled={drafting}
                onChange={(event) => {
                  setAudience(event.target.value as (typeof AUDIENCES)[number]);
                  drafted.clear();
                }}
                options={AUDIENCES.map((value) => ({ value, label: t(`to.${value}`) }))}
              />
              <Select
                label={t('language')}
                value={language}
                disabled={drafting}
                onChange={(event) => {
                  setLanguage(event.target.value);
                  drafted.clear();
                }}
                options={languages.map((value) => ({
                  value,
                  label: languageName(value, uiLocale),
                }))}
              />
            </div>
            <Button
              variant="secondary"
              disabled={drafting}
              onClick={() => void drafted.ask(`${base}/reply-draft`, { audience, language })}
            >
              {drafting ? root('asking') : t('draft')}
            </Button>
            <Answer state={drafted.state} language={language} />
          </div>
        ) : null}
      </div>
    </Card>
  );
}
