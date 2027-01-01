import { ApiError } from '../api/client';
import type { Clock } from '../platform/clock/clock';
import type { ChatApi } from './chat-api';
import {
  REPORT_REASON_MAX,
  type CallAnswer,
  type ChatMessage,
  type Conversation,
} from './chat-schemas';

const QUICK_REPLIES = ["I'm outside", "Can't find the address", 'On my way'];
const MAX_LENGTH = 500;
const CODE_SECONDS = 300;

type Setup = Partial<
  Pick<Conversation, 'calling' | 'open'> & { recipient: boolean; dispatch: boolean }
>;

/**
 * The mock's chat. Calling answers `relay` unless a test says otherwise, so a demo build never
 * dials a number.
 */
export function createMockChat(clock: Clock, requireDelivery: (deliveryId: string) => void) {
  let setup: Required<Setup> = { calling: 'relay', open: true, recipient: true, dispatch: true };
  const messages = new Map<string, ChatMessage[]>();
  const reports: { messageId: string; reason: string }[] = [];
  let count = 0;

  const listOf = (deliveryId: string) => messages.get(deliveryId) ?? [];

  function add(
    deliveryId: string,
    message: Pick<ChatMessage, 'channel' | 'author' | 'body'> & Partial<ChatMessage>,
  ): ChatMessage {
    count += 1;
    const added: ChatMessage = {
      id: `mock-chat-${count}`,
      quickReply: false,
      filtered: false,
      via: 'app',
      createdAt: new Date(clock.now()).toISOString(),
      mine: message.author === 'courier',
      ...message,
    };
    messages.set(deliveryId, [...listOf(deliveryId), added]);
    return added;
  }

  /** Answers as a call to the server would: a refusal rejects. */
  const answer = <T>(build: () => T) => new Promise<T>((resolve) => resolve(build()));

  const api: ChatApi = {
    conversation: (deliveryId) =>
      answer(() => {
        requireDelivery(deliveryId);
        const channel = (name: 'recipient' | 'dispatch') => ({
          enabled: setup[name],
          messages: listOf(deliveryId).filter((message) => message.channel === name),
        });
        return {
          deliveryId,
          calling: setup.calling,
          open: setup.open,
          recipient: channel('recipient'),
          dispatch: channel('dispatch'),
          quickReplies: QUICK_REPLIES.map((text, index) => ({ index, text })),
          maxLength: MAX_LENGTH,
        };
      }),
    sendChatMessage: (deliveryId, message) =>
      answer(() => {
        requireDelivery(deliveryId);
        if (!setup.open || !setup[message.channel]) {
          throw new ApiError(409, 'communications.chat-closed');
        }
        const quick = 'quickReply' in message;
        const body = quick ? QUICK_REPLIES[message.quickReply] : message.body.trim();
        if (!body || body.length > MAX_LENGTH) throw new ApiError(400, 'validation.failed');
        return add(deliveryId, {
          channel: message.channel,
          author: 'courier',
          body,
          quickReply: quick,
        });
      }),
    requestCall: (deliveryId) =>
      answer((): CallAnswer => {
        requireDelivery(deliveryId);
        if (!setup.open || setup.calling === 'off') {
          throw new ApiError(409, 'communications.chat-closed');
        }
        if (setup.calling === 'relay') return { mode: 'relay', relayId: 'mock-relay-1' };
        return {
          mode: 'masked',
          dial: '+000000000',
          code: '4321',
          expiresAt: new Date(clock.now() + CODE_SECONDS * 1000).toISOString(),
        };
      }),
    reportMessage: (messageId, reason) =>
      answer(() => {
        if (!reason.trim() || reason.length > REPORT_REASON_MAX) {
          throw new ApiError(400, 'validation.failed');
        }
        reports.push({ messageId, reason });
        return { reportId: `mock-report-${reports.length}` };
      }),
  };

  const inspect = {
    /** The settings and the delivery's state, as the server would answer them. */
    setChat: (next: Setup) => {
      setup = { ...setup, ...next };
    },
    receiveChat: add,
    reports: () => reports,
  };
  return { api, inspect };
}
