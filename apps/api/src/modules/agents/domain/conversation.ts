import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

// The conversation between an agent and the admins (handoff 56, PR 2): threads, their messages
// and the issue flags raised on them. Admins act as one side: they share one read marker.

export const SIDES = ['agent', 'admin'] as const;
export type Side = (typeof SIDES)[number];

export const FLAG_STATUSES = ['open', 'acknowledged', 'resolved'] as const;
export type FlagStatus = (typeof FLAG_STATUSES)[number];

export interface Thread {
  readonly id: Id<'Thread'>;
  readonly agentId: Id<'Agent'>;
  readonly courierId: string | null;
  readonly subject: string;
  readonly startedBy: Side;
  readonly startedByAccountId: string;
  readonly createdAt: Temporal.Instant;
  readonly lastMessageAt: Temporal.Instant;
  readonly unreadByAdmin: number;
  readonly unreadByAgent: number;
  readonly openFlags: number;
}

export interface Message {
  readonly id: Id<'Message'>;
  readonly threadId: Id<'Thread'>;
  readonly author: Side;
  readonly authorAccountId: string;
  readonly body: string;
  readonly createdAt: Temporal.Instant;
}

export interface Flag {
  readonly id: Id<'Flag'>;
  readonly threadId: Id<'Thread'>;
  readonly agentId: Id<'Agent'>;
  readonly title: string;
  readonly status: FlagStatus;
  readonly raisedBy: Side;
  readonly raisedByAccountId: string;
  readonly raisedAt: Temporal.Instant;
  readonly assigneeAccountId: string | null;
  readonly resolvedAt: Temporal.Instant | null;
  readonly resolutionNote: string | null;
  readonly updatedAt: Temporal.Instant;
  readonly version: number;
}

export const MAX_SUBJECT = 200;
export const MAX_BODY = 4000;
export const MAX_NOTE = 1000;

/**
 * A character with no place in a person's message: C0 and C1 controls other than tab and line
 * feed, bidirectional overrides and isolates, zero-width characters and the line and paragraph
 * separators (they spoof or hide text).
 */
function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a) return true;
    if (code >= 0x7f && code <= 0x9f) return true;
    if ((code >= 0x200b && code <= 0x200f) || (code >= 0x2028 && code <= 0x202e)) return true;
    if ((code >= 0x2066 && code <= 0x2069) || code === 0xfeff) return true;
  }
  return false;
}

/** Whether every surrogate is paired (a lone one cannot be stored as UTF-8). */
function wellFormed(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

/**
 * Plain text a person wrote: trimmed, 1 to `max` characters, no control characters but tab and
 * line breaks. Shown as text, never as markup. Throws `validation.failed`.
 */
export function parseText(value: unknown, max: number, path: string): string {
  if (typeof value === 'string') {
    const text = value.replace(/\r\n/g, '\n').trim();
    if (text.length >= 1 && text.length <= max && !hasControl(text) && wellFormed(text))
      return text;
  }
  throw new AgentsDomainError(
    'validation.failed',
    `${path} must be 1 to ${max} characters of text`,
  );
}

/** The unread count of `side` in a thread. */
export const unreadFor = (thread: Thread, side: Side): number =>
  side === 'admin' ? thread.unreadByAdmin : thread.unreadByAgent;

/** A flag raised now on a thread. */
export function raiseFlag(input: {
  readonly id: Id<'Flag'>;
  readonly thread: Thread;
  readonly title: string;
  readonly by: Side;
  readonly byAccountId: string;
  readonly now: Temporal.Instant;
}): Flag {
  return {
    id: input.id,
    threadId: input.thread.id,
    agentId: input.thread.agentId,
    title: input.title,
    status: 'open',
    raisedBy: input.by,
    raisedByAccountId: input.byAccountId,
    raisedAt: input.now,
    assigneeAccountId: null,
    resolvedAt: null,
    resolutionNote: null,
    updatedAt: input.now,
    version: 1,
  };
}

/** open -> acknowledged, optionally taken on by an admin. */
export function acknowledgeFlag(
  flag: Flag,
  assigneeAccountId: string | null,
  now: Temporal.Instant,
): Flag {
  if (flag.status !== 'open') {
    throw new AgentsDomainError('agents.flag-state', 'Only an open flag is acknowledged');
  }
  return {
    ...flag,
    status: 'acknowledged',
    assigneeAccountId: assigneeAccountId ?? flag.assigneeAccountId,
    updatedAt: now,
    version: flag.version + 1,
  };
}

/** open or acknowledged -> resolved, with an optional note. */
export function resolveFlag(flag: Flag, note: string | null, now: Temporal.Instant): Flag {
  if (flag.status === 'resolved') {
    throw new AgentsDomainError('agents.flag-state', 'The flag is already resolved');
  }
  return {
    ...flag,
    status: 'resolved',
    resolvedAt: now,
    resolutionNote: note,
    updatedAt: now,
    version: flag.version + 1,
  };
}
