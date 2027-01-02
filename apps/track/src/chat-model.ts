// The recipient's side of the delivery chat (package 90): what the API's tracking-link chat
// answers and what a request may carry. Pure, shared by the relay and the browser; only known
// fields are kept (contract: apps/api .../communications/contracts/http.ts, "Tracking page").

export const AUTHORS = ['courier', 'recipient', 'dispatcher', 'system'] as const;

export interface Message {
  readonly id: string;
  readonly author: (typeof AUTHORS)[number];
  /** Plain text, already filtered by the API. */
  readonly body: string;
  readonly createdAt: string;
  readonly mine: boolean;
}

export interface QuickReply {
  readonly index: number;
  readonly text: string;
}

export interface Chat {
  readonly enabled: boolean;
  readonly open: boolean;
  readonly messages: readonly Message[];
  readonly quickReplies: readonly QuickReply[];
  readonly maxLength: number;
}

export type Outgoing = { readonly body: string } | { readonly quickReply: number };

/** A message id as it may appear in a path. */
export const MESSAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const REASON_MAX = 200;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 1000;

export function readMessage(raw: unknown): Message | undefined {
  if (!isRecord(raw)) return undefined;
  const { id, author, body, createdAt, mine } = raw;
  if (typeof id !== 'string' || !MESSAGE_ID.test(id)) return undefined;
  if (!(AUTHORS as readonly unknown[]).includes(author)) return undefined;
  if (typeof body !== 'string' || typeof createdAt !== 'string') return undefined;
  if (Number.isNaN(Date.parse(createdAt))) return undefined;
  return { id, author: author as Message['author'], body, createdAt, mine: mine === true };
}

export function readChat(raw: unknown): Chat | undefined {
  if (!isRecord(raw)) return undefined;
  const { enabled, open, messages, quickReplies, maxLength } = raw;
  if (typeof enabled !== 'boolean' || typeof open !== 'boolean') return undefined;
  if (!Array.isArray(messages) || !Array.isArray(quickReplies)) return undefined;
  if (typeof maxLength !== 'number' || !Number.isInteger(maxLength) || maxLength < 0) {
    return undefined;
  }
  return {
    enabled,
    open,
    maxLength,
    messages: messages.map(readMessage).filter((message) => message !== undefined),
    quickReplies: quickReplies.flatMap((reply: unknown) =>
      isRecord(reply) && isIndex(reply['index']) && typeof reply['text'] === 'string'
        ? [{ index: reply['index'], text: reply['text'] }]
        : [],
    ),
  };
}

/** The body of a new message, rebuilt from the known field alone; undefined when invalid. */
export function readOutgoing(raw: unknown): Outgoing | undefined {
  if (!isRecord(raw)) return undefined;
  const { body, quickReply } = raw;
  if (body !== undefined && quickReply !== undefined) return undefined;
  if (typeof body === 'string' && body.trim() !== '') return { body: body.trim() };
  return isIndex(quickReply) ? { quickReply } : undefined;
}

export function readReason(raw: unknown): { readonly reason: string } | undefined {
  if (!isRecord(raw) || typeof raw['reason'] !== 'string') return undefined;
  const reason = raw['reason'].trim();
  return reason !== '' && [...reason].length <= REASON_MAX ? { reason } : undefined;
}
