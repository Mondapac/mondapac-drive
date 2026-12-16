'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { COLUMNS_COOKIE, OPTIONAL_COLUMNS, columnsValue, type ColumnId } from './columns.ts';

/** A year, in seconds: the choice is this browser's until changed. */
const COOKIE_AGE = 365 * 24 * 60 * 60;

/**
 * The delivery list's column picker (panel gaps, 2026-12-16): a checkbox per optional column.
 * A change is kept in a cookie of this browser and the list is drawn again by the server.
 */
export function ColumnPicker({ shown }: { readonly shown: readonly ColumnId[] }) {
  const t = useTranslations('deliveries.columns');
  const router = useRouter();
  const current = new Set(shown);
  function toggle(id: ColumnId, on: boolean): void {
    const next = new Set(current);
    if (on) next.add(id);
    else next.delete(id);
    document.cookie = `${COLUMNS_COOKIE}=${columnsValue(next)}; path=/deliveries; max-age=${COOKIE_AGE}; samesite=lax; secure`;
    router.refresh();
  }
  return (
    <details className="relative">
      <summary className="flex min-h-12 cursor-pointer items-center rounded-md border border-line-input bg-surface px-3 font-medium">
        {t('button')}
      </summary>
      <fieldset className="absolute end-0 z-10 mt-1 flex w-64 flex-col gap-1 rounded-lg border border-line bg-surface p-3 shadow-lg">
        <legend className="sr-only">{t('legend')}</legend>
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {OPTIONAL_COLUMNS.map((id) => (
          <label key={id} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              className="size-5"
              checked={current.has(id)}
              onChange={(event) => toggle(id, event.target.checked)}
            />
            {t(`name.${id}`)}
          </label>
        ))}
      </fieldset>
    </details>
  );
}
