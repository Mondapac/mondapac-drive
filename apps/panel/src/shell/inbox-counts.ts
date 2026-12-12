import 'server-only';
import { COUNT_READS, countReadsFor } from '../ops/home-counts.ts';
import { serverGet } from '../server/server-fetch.ts';

/** A list's count as its first page read it: `hasMore` when a full page had more behind it. */
export interface InboxCount {
  readonly count: number;
  readonly hasMore: boolean;
}

/** Counts by source id (`COUNT_READS` ids, the nav items' `badgeSource`). */
export type InboxCounts = Readonly<Record<string, InboxCount>>;

/** How long one admin's counts are reused across pages, so a click through the menu reads once. */
export const INBOX_COUNTS_TTL_MS = 30_000;
const CACHE_LIMIT = 500;
const cache = new Map<string, { readonly at: number; readonly counts: InboxCounts }>();

/**
 * The Inbox counts of the menu and the alerts bell for one session: the first page of each list
 * the session's keys may read (the dashboard's reads). A read that fails is left out, so the menu
 * shows no number rather than a wrong one. Kept per account and key set for 30 seconds.
 */
export async function inboxCounts(
  accountId: string,
  permissionKeys: readonly string[],
  now: Date,
): Promise<InboxCounts> {
  const reads = countReadsFor(new Set(permissionKeys));
  if (reads.length === 0) return {};
  const key = `${accountId}|${reads.map((read) => read.id).join(',')}`;
  const hit = cache.get(key);
  if (hit !== undefined && now.getTime() - hit.at < INBOX_COUNTS_TTL_MS) return hit.counts;
  const results = await Promise.all(reads.map((read) => serverGet<unknown>(read.path(now))));
  const counts: Record<string, InboxCount> = {};
  reads.forEach((read, index) => {
    const result = results[index];
    if (result?.kind === 'ok') counts[read.id] = read.count(result.body);
  });
  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, { at: now.getTime(), counts });
  return counts;
}

/** Every source the menu can show a count for. */
export const INBOX_SOURCES: readonly string[] = COUNT_READS.map((read) => read.id);
