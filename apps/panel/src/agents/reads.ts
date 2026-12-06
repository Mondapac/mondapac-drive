import 'server-only';
import { serverGet } from '../server/server-fetch.ts';
import type { TeamPage } from '../team/types.ts';
import { agentName } from './agents-table.tsx';
import { UUID, type AgentSummary, type ConversationMessage, type Page } from './types.ts';

/** Pages of 100 read at most for a whole list on one screen. */
const MAX_PAGES = 10;

/**
 * Every agent, page by page (for names and the reassign picker). Null when the first read fails;
 * a later failure keeps the rows read so far.
 */
export async function allAgents(): Promise<readonly AgentSummary[] | null> {
  const rows: AgentSummary[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query: string = cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`;
    const answer = await serverGet<Page<AgentSummary>>(`agents/admin/agents?limit=100${query}`);
    if (answer.kind !== 'ok') return page === 0 ? null : rows;
    rows.push(...answer.body.items);
    cursor = answer.body.nextCursor;
    if (cursor === null) break;
  }
  return rows;
}

/** Agent names by agent id, from the whole list; empty when it cannot be read. */
export function agentNames(agents: readonly AgentSummary[] | null): ReadonlyMap<string, string> {
  return new Map((agents ?? []).map((agent) => [agent.agentId, agentName(agent)] as const));
}

/**
 * Admins' names by account id (who set a rate, who wrote a message), read only with
 * `identity.admin-account.view`; otherwise empty and the screens say "an admin".
 */
export async function adminNames(keys: ReadonlySet<string>): Promise<ReadonlyMap<string, string>> {
  const names = new Map<string, string>();
  if (!keys.has('identity.admin-account.view')) return names;
  let after: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const query: string = after === null ? '' : `?after=${encodeURIComponent(after)}`;
    const answer = await serverGet<TeamPage>(`identity/admin/team${query}`);
    if (answer.kind !== 'ok') break;
    for (const row of answer.body.items) {
      if (row.type === 'account') names.set(row.accountId, row.displayName ?? row.email);
    }
    after = answer.body.next;
    if (after === null) break;
  }
  return names;
}

/** An id from the URL that may go into an API path: a UUID, lower case; else null. */
export function pathId(raw: string): string | null {
  return UUID.test(raw) ? raw.toLowerCase() : null;
}

/** A list cursor from the URL: opaque, but short and URL-safe text only. */
export function cursorParam(raw: string | string[] | undefined): string | null {
  return typeof raw === 'string' && /^[A-Za-z0-9_.~=-]{1,200}$/u.test(raw) ? raw : null;
}

/** Pages of 100 messages read at most for one thread page (the newest past that wait). */
const MAX_MESSAGE_PAGES = 10;

/**
 * A thread's messages, oldest first, page by page with `after` (the page's nextCursor). Null when
 * the first read fails; `signed-out` when the session ended.
 */
export async function threadMessages(
  base: 'agents/admin' | 'agents/me',
  threadId: string,
): Promise<readonly ConversationMessage[] | null | 'signed-out'> {
  const rows: ConversationMessage[] = [];
  let after: string | null = null;
  for (let page = 0; page < MAX_MESSAGE_PAGES; page += 1) {
    const query: string = after === null ? '' : `&after=${encodeURIComponent(after)}`;
    const answer = await serverGet<{
      readonly items: readonly ConversationMessage[];
      readonly nextCursor: string | null;
    }>(`${base}/threads/${threadId}/messages?limit=100${query}`);
    if (answer.kind === 'signed-out') return 'signed-out';
    if (answer.kind !== 'ok') return page === 0 ? null : rows;
    rows.push(...answer.body.items);
    // The API's nextCursor is the `after` of the next page; null on the last page.
    if (answer.body.nextCursor === null || answer.body.items.length === 0) break;
    after = answer.body.nextCursor;
  }
  return rows;
}
