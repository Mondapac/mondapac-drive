'use client';

import { Badge, Button, Card } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';

/** What the API answers for an AI suggestion (handoff 84). */
export interface AiSuggestionBody {
  readonly text: string;
  readonly model: string;
  readonly generatedAt: string;
  readonly label: 'ai-suggestion';
}

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking' }
  | { readonly kind: 'answer'; readonly body: AiSuggestionBody }
  | { readonly kind: 'failed'; readonly code: 'not-available' | 'failed' };

/**
 * An AI suggestion on a click (AI gateway lite, handoff 84): the page shows this card only when
 * the API says the capability is available. The answer is plain text labelled "AI suggestion",
 * never stored, and changes nothing: the page and every manual action work as before. Plain
 * text only: React escapes it, no Markdown or link is rendered.
 */
export function AiSuggestion({
  kind,
  path,
  body,
  csrfToken,
}: {
  /** Which capability: its title, button and help texts. */
  readonly kind: 'report-summary' | 'delay-explanation';
  /** The relay path of the POST. */
  readonly path: string;
  readonly body: unknown;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const [state, setState] = useState<State>({ kind: 'idle' });
  const inFlight = useRef(false);

  async function ask(): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setState({ kind: 'asking' });
    const result = await callApi<AiSuggestionBody>('POST', path, body, csrfToken);
    inFlight.current = false;
    if (result.ok && typeof result.body.text === 'string') {
      setState({ kind: 'answer', body: result.body });
      return;
    }
    const code = result.ok ? 'ai.failed' : result.failure.code;
    setState({ kind: 'failed', code: code === 'ai.not-available' ? 'not-available' : 'failed' });
  }

  return (
    <Card title={t(`ai.${kind}.title`)}>
      <div className="flex flex-col items-start gap-3">
        <p className="text-sm text-fg-muted">{t(`ai.${kind}.help`)}</p>
        <Button variant="secondary" onClick={() => void ask()} disabled={state.kind === 'asking'}>
          {state.kind === 'asking' ? t('ai.asking') : t(`ai.${kind}.button`)}
        </Button>
        {state.kind === 'answer' ? (
          <div className="flex w-full flex-col gap-2 rounded-md border border-line p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">{t('ai.label')}</Badge>
              <span className="text-xs text-fg-muted">
                {t('ai.model', { model: state.body.model })}
              </span>
            </div>
            <p className="whitespace-pre-line text-sm">{state.body.text}</p>
            <p className="text-xs text-fg-muted">{t('ai.check')}</p>
          </div>
        ) : null}
        {state.kind === 'failed' ? (
          <p role="status" className="text-sm text-fg-muted">
            {t(`ai.error.${state.code}`)}
          </p>
        ) : null}
      </div>
    </Card>
  );
}
