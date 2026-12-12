/**
 * The end of an id, in capitals, as a short reference people can read out and search for
 * ("654165CC"); shown beside a merchant's reference, never a bare UUID (handoff 61).
 */
export function shortId(id: string): string {
  return id.slice(-8).toUpperCase();
}
