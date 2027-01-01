'use client';

import { Button, Card, TextField } from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../api/client.ts';

interface PreviewBody {
  readonly articles: readonly {
    readonly id: string;
    readonly topic: string;
    readonly title: string;
    readonly body: string;
  }[];
}

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking' }
  | { readonly kind: 'answer'; readonly body: PreviewBody }
  | { readonly kind: 'failed'; readonly tooLong: boolean };

/**
 * "Try it": what a courier would be shown for a language and a question, from the saved
 * articles (the admin preview ignores the on/off switch). Its own form, outside the settings one.
 */
export function HelpPreview({
  initialLocale,
  helpOn,
  maxQuestionLength,
  csrfToken,
}: {
  readonly initialLocale: string;
  /** Whether couriers have Help at all now (the saved switch). */
  readonly helpOn: boolean;
  readonly maxQuestionLength: number;
  readonly csrfToken: string;
}) {
  const t = useTranslations('assistant.preview');
  const [locale, setLocale] = useState(initialLocale);
  const [question, setQuestion] = useState('');
  const [state, setState] = useState<State>({ kind: 'idle' });
  const inFlight = useRef(false);

  async function ask(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current || locale.trim() === '') return;
    inFlight.current = true;
    setState({ kind: 'asking' });
    const result = await callApi<PreviewBody>(
      'POST',
      'assistant/admin/help-preview',
      { locale: locale.trim(), ...(question.trim() === '' ? {} : { q: question.trim() }) },
      csrfToken,
    );
    inFlight.current = false;
    if (result.ok && Array.isArray(result.body.articles)) {
      setState({ kind: 'answer', body: result.body });
    } else {
      setState({
        kind: 'failed',
        tooLong: !result.ok && result.failure.code === 'assistant.question-too-long',
      });
    }
  }

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-fg-muted">
          {t('help')} {helpOn ? '' : t('off')}
        </p>
        <form
          method="post"
          className="flex flex-col gap-3 md:flex-row md:items-end"
          onSubmit={(event) => void ask(event)}
        >
          <div className="md:w-32">
            <TextField
              label={t('language')}
              dir="ltr"
              maxLength={6}
              value={locale}
              onChange={(event) => setLocale(event.target.value)}
            />
          </div>
          <div className="md:flex-1">
            <TextField
              label={t('question')}
              dir="auto"
              maxLength={maxQuestionLength}
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
          </div>
          <Button type="submit" variant="secondary" loading={state.kind === 'asking'}>
            {t('button')}
          </Button>
        </form>
        <div aria-live="polite">
          {state.kind === 'failed' ? (
            <p className="text-sm text-critical-fg">{t(state.tooLong ? 'too-long' : 'failed')}</p>
          ) : null}
          {state.kind === 'answer' && state.body.articles.length === 0 ? (
            <p className="text-sm text-fg-muted">{t('empty')}</p>
          ) : null}
          {state.kind === 'answer' && state.body.articles.length > 0 ? (
            <ol className="flex flex-col gap-2" aria-label={t('results')}>
              {state.body.articles.map((article) => (
                <li key={article.id} className="rounded-md border border-line p-3">
                  <p className="font-medium" dir="auto">
                    {article.title}
                  </p>
                  <p className="whitespace-pre-line text-sm" dir="auto">
                    {article.body}
                  </p>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </div>
    </Card>
  );
}
