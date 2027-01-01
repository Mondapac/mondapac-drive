import { z } from 'zod';

/**
 * Wire shapes of the courier routes of `modules/communications` (contracts/http.ts). No answer
 * ever holds the recipient's real number: calls go through a Drive pool number.
 */
export const CHAT_CHANNELS = ['recipient', 'dispatch'] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

export const chatMessage = z.object({
  id: z.string().min(1),
  channel: z.enum(CHAT_CHANNELS),
  author: z.enum(['courier', 'recipient', 'dispatcher', 'system']),
  body: z.string(),
  quickReply: z.boolean(),
  filtered: z.boolean(),
  via: z.enum(['app', 'web', 'sms', 'panel']),
  createdAt: z.iso.datetime({ offset: true }),
  mine: z.boolean().optional(),
});
export type ChatMessage = z.infer<typeof chatMessage>;

const channelView = z.object({ enabled: z.boolean(), messages: z.array(chatMessage) });

export const conversation = z.object({
  deliveryId: z.string().min(1),
  calling: z.enum(['masked', 'relay', 'off']),
  open: z.boolean(),
  recipient: channelView,
  dispatch: channelView,
  quickReplies: z.array(z.object({ index: z.number().int().nonnegative(), text: z.string() })),
  maxLength: z.number().int().positive(),
});
export type Conversation = z.infer<typeof conversation>;

export const callAnswer = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('masked'),
    // Both go into a `tel:` URL: digits only, so nothing else can be slipped into it.
    dial: z.string().regex(/^\+?[0-9]{3,15}$/),
    code: z.string().regex(/^[0-9]{1,12}$/),
    expiresAt: z.iso.datetime({ offset: true }),
  }),
  z.object({ mode: z.literal('relay'), relayId: z.string().min(1) }),
]);
export type CallAnswer = z.infer<typeof callAnswer>;

export const reportAnswer = z.object({ reportId: z.string().min(1) });

/** Either text or one of the quick replies, never both. */
export type OutgoingMessage =
  | { readonly channel: ChatChannel; readonly body: string }
  | { readonly channel: ChatChannel; readonly quickReply: number };

/** The longest reason the API takes for a report. */
export const REPORT_REASON_MAX = 200;
