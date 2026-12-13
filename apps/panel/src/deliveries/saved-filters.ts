// Saved filters of the delivery list (owner's mockup, "super list"). A filter is its list URL,
// so a saved filter is a name and that URL. They live in the browser's storage, per panel,
// Market and account, like the pinned pages: nothing personal leaves the browser, and the list
// works the same without storage (the saved filters then last for the page only).

/** How many filters an admin can save. */
export const SAVED_FILTER_LIMIT = 10;
/** The longest name of a saved filter. */
export const SAVED_NAME_MAX = 40;

export interface SavedFilter {
  readonly name: string;
  /** A delivery list URL (`/deliveries` or `/deliveries?…`). */
  readonly href: string;
}

const LIST_URL = /^\/deliveries(\?[A-Za-z0-9%._~=&+-]*)?$/;

/** A filter's name, trimmed and without control characters; null when empty or too long. */
export function savedName(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const name = raw.replace(/[\u0000-\u001f\u007f|]/g, ' ').trim();
  return name === '' || name.length > SAVED_NAME_MAX ? null : name;
}

/** The list URL to save: the filter without its page cursor; null for a URL that is not the list. */
export function savedHref(href: string): string | null {
  const [path, query = ''] = href.split('?', 2);
  if (path !== '/deliveries') return null;
  const params = new URLSearchParams(query);
  params.delete('before');
  const text = params.toString();
  const result = text === '' ? '/deliveries' : `/deliveries?${text}`;
  return LIST_URL.test(result) ? result : null;
}

/** The stored form of the saved filters (`href|name`, the href never holds a bar). */
export function encodeSaved(filters: readonly SavedFilter[]): string[] {
  return filters.map((filter) => `${filter.href}|${filter.name}`);
}

/** The saved filters read back; anything malformed is dropped. */
export function decodeSaved(entries: readonly string[]): SavedFilter[] {
  const filters: SavedFilter[] = [];
  for (const entry of entries) {
    const bar = entry.indexOf('|');
    if (bar < 0) continue;
    const href = savedHref(entry.slice(0, bar));
    const name = savedName(entry.slice(bar + 1));
    if (href === null || name === null) continue;
    if (filters.some((filter) => filter.name === name)) continue;
    filters.push({ name, href });
    if (filters.length === SAVED_FILTER_LIMIT) break;
  }
  return filters;
}

export type SaveOutcome =
  | { readonly kind: 'saved'; readonly filters: readonly SavedFilter[] }
  | { readonly kind: 'invalid' | 'limit' };

/** Saves a filter under a name; the same name replaces its filter. */
export function saveFilter(
  filters: readonly SavedFilter[],
  rawName: string,
  rawHref: string,
): SaveOutcome {
  const name = savedName(rawName);
  const href = savedHref(rawHref);
  if (name === null || href === null) return { kind: 'invalid' };
  const others = filters.filter((filter) => filter.name !== name);
  if (others.length >= SAVED_FILTER_LIMIT) return { kind: 'limit' };
  return { kind: 'saved', filters: [...others, { name, href }] };
}
