import type { z } from 'zod';
import {
  callAnswer,
  chatMessage,
  conversation,
  reportAnswer,
  type CallAnswer,
  type ChatMessage,
  type Conversation,
  type OutgoingMessage,
} from './chat-schemas';

/** The chat and calling part of the app's API (`CourierApi` extends it). */
export interface ChatApi {
  conversation(deliveryId: string, lang: string): Promise<Conversation>;
  sendChatMessage(deliveryId: string, message: OutgoingMessage, lang: string): Promise<ChatMessage>;
  /** Asks for a masked call: a pool number and a code, or a relay through dispatch. */
  requestCall(deliveryId: string): Promise<CallAnswer>;
  reportMessage(messageId: string, reason: string): Promise<{ reportId: string }>;
}

const BASE = '/communications/courier';

type Call = <T>(
  method: string,
  route: () => string,
  schema: z.ZodType<T>,
  body?: unknown,
) => Promise<T>;

/** The HTTP adapter; `segment` refuses an id the API never issued. */
export function chatHttp(call: Call, segment: (id: string) => string): ChatApi {
  const delivery = (id: string) => `${BASE}/deliveries/${segment(id)}`;
  return {
    conversation: (deliveryId, lang) =>
      call('GET', () => `${delivery(deliveryId)}?lang=${encodeURIComponent(lang)}`, conversation),
    sendChatMessage: (deliveryId, message, lang) =>
      call(
        'POST',
        () => `${delivery(deliveryId)}/messages?lang=${encodeURIComponent(lang)}`,
        chatMessage,
        message,
      ),
    requestCall: (deliveryId) =>
      call('POST', () => `${delivery(deliveryId)}/calls`, callAnswer, {}),
    reportMessage: (messageId, reason) =>
      call('POST', () => `${BASE}/messages/${segment(messageId)}/reports`, reportAnswer, {
        reason,
      }),
  };
}
