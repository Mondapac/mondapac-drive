'use client';

import { Badge, Button, Card, CheckboxRow, Select, TextField } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import {
  LIMITS,
  PLACEHOLDERS,
  TOPICS,
  blankArticle,
  groupArticles,
  languageName,
  nextKey,
  problemsOf,
  sizeOf,
  slugOf,
  unknownPlaceholders,
  type ArticleRow,
} from './state.ts';

// The two structured leaves of Settings > Assistant: the copilot's reply languages and the
// courier knowledge base. One article is open at a time, so 200 of them stay a readable list.

export function ReplyLanguagesEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly disabled: boolean;
  readonly error: string | undefined;
}) {
  const t = useTranslations('assistant.languages');
  return (
    <Card title={t('title')}>
      <TextField
        label={t('label')}
        help={t('help', { max: LIMITS.languages })}
        dir="ltr"
        value={value}
        disabled={disabled}
        error={error}
        onChange={(event) => onChange(event.target.value)}
      />
    </Card>
  );
}

function TextArea({
  label,
  value,
  help,
  error,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly help: string;
  readonly error: string | undefined;
  readonly disabled: boolean;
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
        rows={7}
        dir="auto"
        maxLength={LIMITS.body}
        value={value}
        disabled={disabled}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.target.value)}
        className={`w-full rounded-md border bg-surface px-3 py-2 text-fg ${
          error === undefined ? 'border-line-input' : 'border-critical-solid'
        }`}
      />
      <p id={`${id}-help`} className="text-sm text-fg-muted">
        {help}
      </p>
      {error === undefined ? null : <p className="text-sm text-critical-fg">{error}</p>}
    </div>
  );
}

interface Held {
  readonly key: number;
  readonly locale: string;
  readonly topic: string;
}

export function ArticlesEditor({
  value,
  onChange,
  disabled,
  error,
}: {
  readonly value: readonly ArticleRow[];
  readonly onChange: (next: readonly ArticleRow[]) => void;
  readonly disabled: boolean;
  /** Set once a save was refused here: every problem then shows. */
  readonly error: string | undefined;
}) {
  const t = useTranslations('assistant.articles');
  const uiLocale = useLocale();
  const [open, setOpen] = useState<Held | null>(null);
  const set = (key: number, patch: Partial<ArticleRow>) =>
    onChange(value.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  const hold = (row: ArticleRow) =>
    setOpen({ key: row.key, locale: row.locale.trim(), topic: row.topic });
  const add = (row: ArticleRow) => {
    onChange([...value, row]);
    hold(row);
  };
  const full = value.length >= LIMITS.articles;
  const bytesUsed = sizeOf(value);
  const topicName = (topic: string) =>
    (TOPICS as readonly string[]).includes(topic) ? t(`topic.${topic}`) : topic;

  function editor(row: ArticleRow) {
    const problems = problemsOf(row, value);
    // A field still empty is an error only after a refused save.
    const problem = (field: keyof typeof problems): string | undefined => {
      const code = problems[field];
      if (code === undefined || (code === 'required' && error === undefined)) return undefined;
      return t(`problem.${code}`);
    };
    const unknown = unknownPlaceholders(`${row.title}\n${row.body}`);
    return (
      <div className="flex flex-col gap-3 border-t border-line pt-3">
        <div className="grid gap-3 md:grid-cols-2">
          <TextField
            label={t('field.locale')}
            help={t('field.locale-help')}
            dir="ltr"
            maxLength={6}
            value={row.locale}
            disabled={disabled}
            error={problem('locale')}
            onChange={(event) => set(row.key, { locale: event.target.value })}
          />
          <Select
            label={t('field.topic')}
            value={row.topic}
            disabled={disabled}
            error={problem('topic')}
            onChange={(event) => set(row.key, { topic: event.target.value })}
            options={TOPICS.map((topic) => ({ value: topic, label: t(`topic.${topic}`) }))}
          />
        </div>
        <TextField
          label={t('field.title')}
          dir="auto"
          maxLength={LIMITS.title}
          value={row.title}
          disabled={disabled}
          error={problem('title')}
          onChange={(event) => set(row.key, { title: event.target.value })}
          onBlur={() => {
            if (row.id === '' && slugOf(row.title) !== '') set(row.key, { id: slugOf(row.title) });
          }}
        />
        <TextField
          label={t('field.id')}
          help={t('field.id-help')}
          dir="ltr"
          maxLength={LIMITS.id}
          value={row.id}
          disabled={disabled}
          error={problem('id')}
          onChange={(event) => set(row.key, { id: event.target.value })}
        />
        <TextArea
          label={t('field.body')}
          help={t('field.body-help', { count: row.body.length, max: LIMITS.body })}
          value={row.body}
          disabled={disabled}
          error={problem('body')}
          onChange={(body) => set(row.key, { body })}
        />
        {unknown.length === 0 ? null : (
          <p role="status" className="text-sm font-medium text-fg">
            {t('unknown-placeholders', { names: unknown.join(', ') })}
          </p>
        )}
        <TextField
          label={t('field.keywords')}
          help={t('field.keywords-help', { max: LIMITS.keywords, length: LIMITS.keyword })}
          dir="auto"
          value={row.keywords}
          disabled={disabled}
          error={problem('keywords')}
          onChange={(event) => set(row.key, { keywords: event.target.value })}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || full}
            onClick={() =>
              add({
                ...row,
                key: nextKey(value),
                locale: '',
                title: '',
                body: '',
                keywords: '',
                published: false,
              })
            }
          >
            {t('translate')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => {
              setOpen(null);
              onChange(value.filter((other) => other.key !== row.key));
            }}
          >
            {t('remove')}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card title={t('title')}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        <details className="rounded-md border border-line px-3 py-2">
          <summary className="cursor-pointer text-sm font-medium text-fg">
            {t('placeholders.title')}
          </summary>
          <p className="mt-2 text-sm text-fg-muted">{t('placeholders.help')}</p>
          <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
            {PLACEHOLDERS.map((name) => (
              <div key={name} className="contents">
                <dt>
                  <code dir="ltr">{`{{${name}}}`}</code>
                </dt>
                <dd className="text-fg-muted">{t(`placeholders.${name}`)}</dd>
              </div>
            ))}
          </dl>
        </details>
        {error === undefined ? null : (
          <p role="alert" className="text-sm font-medium text-critical-fg">
            {error}
          </p>
        )}
        {value.length === 0 ? <p className="text-sm text-fg-muted">{t('none')}</p> : null}
        {groupArticles(value, open).map((group) => {
          const language =
            group.locale === '' ? t('new-language') : languageName(group.locale, uiLocale);
          return (
            <section key={group.locale} aria-label={language} className="flex flex-col gap-3">
              <h3 className="text-base font-semibold text-fg">{language}</h3>
              {group.topics.map((topic) => (
                <div key={topic.topic} className="flex flex-col gap-2">
                  <h4 className="text-sm font-medium text-fg-muted">{topicName(topic.topic)}</h4>
                  <ul className="flex flex-col gap-2">
                    {topic.rows.map((row) => {
                      const name = row.title.trim() === '' ? t('untitled') : row.title.trim();
                      const expanded = open?.key === row.key;
                      const broken =
                        error !== undefined && Object.keys(problemsOf(row, value)).length > 0;
                      return (
                        <li
                          key={row.key}
                          className="flex flex-col gap-3 rounded-md border border-line p-3"
                        >
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                            <span className="min-w-0 flex-1 break-words font-medium" dir="auto">
                              {name}
                            </span>
                            {broken ? <Badge tone="critical">{t('needs-fixing')}</Badge> : null}
                            <CheckboxRow
                              label={t('published')}
                              aria-label={t('published-name', { title: name })}
                              checked={row.published}
                              disabled={disabled}
                              onChange={(event) =>
                                set(row.key, { published: event.target.checked })
                              }
                            />
                            <Button
                              type="button"
                              variant="secondary"
                              aria-expanded={expanded}
                              aria-label={t(expanded ? 'close-name' : 'edit-name', {
                                title: name,
                              })}
                              onClick={() => (expanded ? setOpen(null) : hold(row))}
                            >
                              {t(expanded ? 'close' : 'edit')}
                            </Button>
                          </div>
                          {expanded ? editor(row) : null}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          );
        })}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || full}
            onClick={() => add(blankArticle(nextKey(value), value[0]?.locale ?? 'en'))}
          >
            {t('add')}
          </Button>
          <span className="text-sm text-fg-muted">
            {t('count', { count: value.length, max: LIMITS.articles })}
          </span>
          <span
            className={
              bytesUsed > LIMITS.totalBytes ? 'text-sm text-critical' : 'text-sm text-fg-muted'
            }
          >
            {t('size', {
              used: Math.ceil(bytesUsed / 1000),
              max: LIMITS.totalBytes / 1000,
            })}
          </span>
        </div>
      </div>
    </Card>
  );
}
