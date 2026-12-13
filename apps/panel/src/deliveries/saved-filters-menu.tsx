'use client';

import {
  Button,
  Icon,
  TextField,
  browserStorage,
  prefsKey,
  readIds,
  writeIds,
} from '@mondapac-drive/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState, type FormEvent } from 'react';
import {
  SAVED_NAME_MAX,
  decodeSaved,
  encodeSaved,
  saveFilter,
  type SavedFilter,
} from './saved-filters.ts';

const LINK = 'inline-flex min-h-12 items-center text-link underline';

/**
 * The saved filters of the delivery list: a link per saved filter, a remove button each, and a
 * form that saves the current filter under a name. Kept in this browser only.
 */
export function SavedFiltersMenu({
  market,
  accountId,
  current,
}: {
  readonly market: string;
  readonly accountId: string;
  /** The list URL of the filter in view. */
  readonly current: string;
}) {
  const t = useTranslations('deliveries.saved');
  const key = prefsKey('admin', market, accountId, 'deliveries-saved-filters');
  const [filters, setFilters] = useState<readonly SavedFilter[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setFilters(decodeSaved(readIds(browserStorage(), key) ?? []));
  }, [key]);

  const keep = (next: readonly SavedFilter[]) => {
    setFilters(next);
    writeIds(browserStorage(), key, encodeSaved(next));
  };

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const outcome = saveFilter(filters, name, current);
    if (outcome.kind !== 'saved') {
      setError(t(outcome.kind === 'limit' ? 'limit' : 'invalid'));
      return;
    }
    setError(null);
    setName('');
    keep(outcome.filters);
  };

  return (
    <details className="mb-3 rounded-lg border border-line bg-surface p-4">
      <summary className="flex min-h-12 cursor-pointer items-center gap-2 font-medium">
        <Icon name="star" />
        {filters.length === 0 ? t('title') : t('title-count', { count: filters.length })}
      </summary>
      {filters.length === 0 ? (
        <p className="mt-2 text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1" aria-label={t('title')}>
          {filters.map((filter) => (
            <li key={filter.name} className="flex items-center gap-1">
              <a className={LINK} href={filter.href}>
                {filter.name}
              </a>
              <button
                type="button"
                className="inline-flex min-h-12 min-w-12 items-center justify-center text-fg-muted"
                aria-label={t('remove', { name: filter.name })}
                onClick={() => keep(filters.filter((other) => other.name !== filter.name))}
              >
                <Icon name="x" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        method="post"
        className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-end"
        onSubmit={onSave}
      >
        <div className="sm:flex-1">
          <TextField
            name="saved-name"
            label={t('name')}
            help={t('help')}
            value={name}
            maxLength={SAVED_NAME_MAX}
            onChange={(event) => setName(event.target.value)}
            {...(error === null ? {} : { error })}
          />
        </div>
        <Button type="submit" variant="secondary">
          {t('save')}
        </Button>
      </form>
    </details>
  );
}
