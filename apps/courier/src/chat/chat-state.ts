import { ApiError } from '../api/client';
import { t } from '../i18n';
import { errorMessage } from '../ui/errors';
import type { ChatChannel, ChatMessage, Conversation, OutgoingMessage } from './chat-schemas';

/** How often an open chat is read again (contracts/http.ts: no socket yet). */
export const CHAT_POLL_MS = 10_000;

export const chatKey = (deliveryId: string) => ['chat', deliveryId] as const;

/** The next poll, in milliseconds; a closed chat is not read again. */
export function pollInterval(conversation: Conversation | undefined): number | false {
  return conversation?.open === false ? false : CHAT_POLL_MS;
}

/** The tab shown: the one the courier picked while it is enabled, else the first enabled one. */
export function activeChannel(
  conversation: Conversation,
  picked: ChatChannel | null,
): ChatChannel | null {
  if (picked && conversation[picked].enabled) return picked;
  if (conversation.recipient.enabled) return 'recipient';
  return conversation.dispatch.enabled ? 'dispatch' : null;
}

/** The typed message ready to send, or null while it is empty or too long. */
export function textMessage(
  channel: ChatChannel,
  draft: string,
  maxLength: number,
): OutgoingMessage | null {
  const body = draft.trim();
  return body && body.length <= maxLength ? { channel, body } : null;
}

/** A sent message added to the conversation at once, before the next poll confirms it. */
export function withSent(conversation: Conversation, sent: ChatMessage): Conversation {
  const view = conversation[sent.channel];
  if (view.messages.some((message) => message.id === sent.id)) return conversation;
  return { ...conversation, [sent.channel]: { ...view, messages: [...view.messages, sent] } };
}

/** `tel:` URL that dials the pool number, pauses, then sends the code and `#` as tones. */
export function telUrl(dial: string, code: string): string {
  return `tel:${dial},,${code}%23`;
}

export function chatErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'communications.chat-closed') return t('chat.errors.closed');
    if (error.code === 'communications.delivery-not-found') return t('chat.errors.gone');
    if (error.code === 'request.throttled') return t('chat.errors.throttled');
  }
  return errorMessage(error);
}
