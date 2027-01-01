export const PLACES_PAGE_SIZE = 50;
export const SEARCH_MAX = 120;
/** The most delivery ids one low-confidence read takes (the API's limit). */
export const LOW_CONFIDENCE_BATCH = 100;

export interface PlaceQuery {
  readonly q: string | null;
  /** The cursor of the page shown; null is the first page. */
  readonly after: string | null;
}

const one = (value: string | string[] | undefined): string =>
  typeof value === 'string' ? value.trim() : '';

export function parsePlaceQuery(raw: Record<string, string | string[] | undefined>): PlaceQuery {
  const q = one(raw['q']).slice(0, SEARCH_MAX);
  const after = one(raw['after']);
  return {
    q: q === '' ? null : q,
    after: after === '' || after.length > 512 ? null : after,
  };
}

/** The panel's own URL of a list page. */
export function placesHref(query: PlaceQuery): string {
  const params = new URLSearchParams();
  if (query.q !== null) params.set('q', query.q);
  if (query.after !== null) params.set('after', query.after);
  const text = params.toString();
  return text === '' ? '/places' : `/places?${text}`;
}

export function placesApiPath(query: PlaceQuery): string {
  const params = new URLSearchParams({ limit: String(PLACES_PAGE_SIZE) });
  if (query.q !== null) params.set('q', query.q);
  if (query.after !== null) params.set('cursor', query.after);
  return `places/admin/places?${params.toString()}`;
}

/** The ids in groups the API accepts. */
export function batchesOf(
  ids: readonly string[],
  size: number = LOW_CONFIDENCE_BATCH,
): readonly (readonly string[])[] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += size)
    batches.push(ids.slice(start, start + size));
  return batches;
}
