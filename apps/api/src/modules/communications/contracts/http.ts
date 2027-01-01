/**
 * The HTTP contract of package 90 (number masking and chat), fixed so the API, the panel, the
 * courier app and the tracking page build in parallel. Wire shapes only: every id is a string and
 * every instant an ISO-8601 UTC string.
 *
 * Rule over everything: a real phone number (the recipient's or the courier's) is never in any
 * answer below, in an event, a webhook or a log. Calls go through a Drive pool number; when the
 * provider is not available the dispatcher relays (an alert in the panel), never the number.
 *
 * Populations: `/communications/admin/*` the admin cookie session (`x-csrf-token` on unsafe
 * methods); `/communications/courier/*` the courier bearer session; `/communications/links/*`
 * anonymous, the tracking-link token is the credential (the tracking page's server relays it
 * with the signed client address, as for `/tracking/links/:token`). Errors are the platform's
 * `{ code, message?, details? }`; every route may also answer 400 validation.failed, 403
 * access.denied, 404 (below) and 429 request.throttled (`Retry-After`).
 */

// ---------------------------------------------------------------------------------------------
// Permission keys (platform scope). Seeds: dispatcher all four; operator transcript + reports.

/** Read a delivery's chat transcript and its masked-call log (personal data: role-gated). */
export const TRANSCRIPT_VIEW_KEY = 'communications.transcript.view';
/** Write to the courier in a delivery's dispatch chat. */
export const DISPATCH_CHAT_KEY = 'communications.chat.dispatch';
/** See and resolve reported chat messages. */
export const REPORT_MANAGE_KEY = 'communications.report.manage';
/** See and close relay requests (a courier could not reach the recipient through masking). */
export const RELAY_MANAGE_KEY = 'communications.relay.manage';
// Couriers hold `communications.chat.use` through the courier system role.

// ---------------------------------------------------------------------------------------------
// Shared shapes

/** recipient: courier <-> recipient; dispatch: courier <-> dispatcher. Both per delivery. */
export type ChatChannel = 'recipient' | 'dispatch';
export type ChatAuthor = 'courier' | 'recipient' | 'dispatcher' | 'system';
/** How the message arrived: courier app, tracking page, SMS to the pool number, panel. */
export type ChatVia = 'app' | 'web' | 'sms' | 'panel';

export interface ChatMessage {
  readonly id: string;
  readonly channel: ChatChannel;
  readonly author: ChatAuthor;
  /** Plain text, already filtered (blocked words starred, contact details redacted). Show as text. */
  readonly body: string;
  /** The author picked a quick reply. */
  readonly quickReply: boolean;
  /** The filter changed the text. */
  readonly filtered: boolean;
  readonly via: ChatVia;
  readonly createdAt: string;
  /** Whether the reader wrote it (courier and recipient views; absent in the panel). */
  readonly mine?: boolean;
}

/** `{ body }` (1..chat.maxLength characters after trim) or `{ quickReply: index }` of the reader's list. */
export interface PostMessageBody {
  readonly channel?: ChatChannel; // courier only; required there
  readonly body?: string;
  readonly quickReply?: number;
}

/** `{ reason }` 1..200 characters: why a message is reported. */
export interface ReportBody {
  readonly reason: string;
}

export interface ReportAnswer {
  readonly reportId: string;
}

// ---------------------------------------------------------------------------------------------
// Courier app (courier bearer session)
//
// `GET /communications/courier/deliveries/:deliveryId?lang=<bcp47>` 200 {@link CourierConversation}.
//   Only the courier the delivery is assigned to now (else 404 communications.delivery-not-found).
//   `lang` picks the quick replies' language (else the Market's default language).
// `POST /communications/courier/deliveries/:deliveryId/messages` {@link PostMessageBody} 201 {@link ChatMessage}.
//   409 communications.chat-closed (channel off in settings, or the delivery ended more than
//   masking.sessionMinutesAfterEnd minutes ago). A recipient-channel message is also sent to the
//   recipient by SMS from the pool number when masking.smsRelay is on.
// `POST /communications/courier/deliveries/:deliveryId/calls` {} 201 {@link CallAnswer}.
//   409 communications.chat-closed as above.
// `POST /communications/courier/messages/:messageId/reports` {@link ReportBody} 201 {@link ReportAnswer}.
//
// Polling: the app re-reads the conversation every 10 s while the chat is open (no socket yet).

export interface QuickReply {
  /** Index to send back as `quickReply`. */
  readonly index: number;
  readonly text: string;
}

export interface CourierConversation {
  readonly deliveryId: string;
  /** masked: calls go through the pool number; relay: ask the dispatcher; off: no calls. */
  readonly calling: 'masked' | 'relay' | 'off';
  readonly open: boolean;
  readonly recipient: { readonly enabled: boolean; readonly messages: readonly ChatMessage[] };
  readonly dispatch: { readonly enabled: boolean; readonly messages: readonly ChatMessage[] };
  readonly quickReplies: readonly QuickReply[];
  readonly maxLength: number;
}

/**
 * masked: dial `dial` and, once answered by Drive's line, the app sends `code` as tones
 * (`tel:<dial>,,<code>#`); the code works once and until `expiresAt`. The recipient sees the
 * pool number only. relay: the provider is not available; a dispatcher was alerted and will
 * contact the recipient (`relayId`). The answer never holds the recipient's number.
 */
export type CallAnswer =
  | {
      readonly mode: 'masked';
      readonly dial: string;
      readonly code: string;
      readonly expiresAt: string;
    }
  | { readonly mode: 'relay'; readonly relayId: string };

// ---------------------------------------------------------------------------------------------
// Tracking page (anonymous, token)
//
// `GET /communications/links/:token/chat?lang=` 200 {@link RecipientChat}. Unknown or expired
//   token: 404 communications.link-unavailable (one answer for both).
// `POST /communications/links/:token/chat` {@link PostMessageBody} (no channel) 201 {@link ChatMessage}.
//   409 communications.chat-closed.
// `POST /communications/links/:token/chat/:messageId/reports` {@link ReportBody} 201 {@link ReportAnswer}.

export interface RecipientChat {
  /** chat.recipientEnabled and a courier assigned: the page shows the chat. */
  readonly enabled: boolean;
  /** Messages can be sent now (assigned, not ended past the session minutes). */
  readonly open: boolean;
  /** recipient channel only; `mine` true for the recipient's own. */
  readonly messages: readonly ChatMessage[];
  readonly quickReplies: readonly QuickReply[];
  readonly maxLength: number;
}

// ---------------------------------------------------------------------------------------------
// Panel (admin)
//
// `GET /communications/admin/deliveries/:deliveryId/transcript` (communications.transcript.view)
//   200 {@link DeliveryTranscript}; 404 communications.delivery-not-found. Every read is audited.
// `POST /communications/admin/deliveries/:deliveryId/messages` {body} (communications.chat.dispatch)
//   201 {@link ChatMessage} (dispatch channel).
// `GET /communications/admin/reports?status=open|resolved&after&limit` (communications.report.manage)
//   200 {@link Page}<{@link MessageReport}>.
// `POST /communications/admin/reports/:reportId/resolve` {note?} (communications.report.manage) 200 {@link MessageReport}.
// `GET /communications/admin/relays?status=open|closed&after&limit` (communications.relay.manage)
//   200 {@link Page}<{@link RelayRequest}>.
// `POST /communications/admin/relays/:relayId/close` {note?} (communications.relay.manage) 200 {@link RelayRequest}.

export interface CallLogEntry {
  readonly id: string;
  /** courier-to-recipient (code dialled) or recipient-callback (recipient rang the pool number). */
  readonly direction: 'courier-to-recipient' | 'recipient-callback';
  /** requested: code issued; connected; completed; missed (no answer, busy); failed; forwarded (callback to the dispatcher line); expired (code never used). */
  readonly status:
    'requested' | 'connected' | 'completed' | 'missed' | 'failed' | 'forwarded' | 'expired';
  readonly requestedAt: string;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
}

export interface DeliveryTranscript {
  readonly deliveryId: string;
  /** The pool number of the delivery's masking session (Drive's own number), or null. */
  readonly poolNumber: string | null;
  readonly sessionOpen: boolean;
  /** Both channels, oldest first. */
  readonly messages: readonly ChatMessage[];
  readonly calls: readonly CallLogEntry[];
  readonly relays: readonly RelayRequest[];
}

export interface MessageReport {
  readonly id: string;
  readonly deliveryId: string;
  readonly messageId: string;
  readonly channel: ChatChannel;
  readonly reportedBy: 'courier' | 'recipient';
  readonly reason: string;
  /** The reported message, as filtered. */
  readonly body: string;
  readonly author: ChatAuthor;
  readonly status: 'open' | 'resolved';
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly note: string | null;
}

export interface RelayRequest {
  readonly id: string;
  readonly deliveryId: string;
  /** provider-unavailable | masking-off | callback-forwarded */
  readonly reason: string;
  readonly status: 'open' | 'closed';
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly note: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}

// ---------------------------------------------------------------------------------------------
// Provider webhooks (Twilio, signed with X-Twilio-Signature; Market in the path; form bodies):
// `POST /communications/:market/twilio/voice`, `.../voice/code`, `.../voice/status`, `.../sms`.
// Not for the apps.

// ---------------------------------------------------------------------------------------------
// Settings section `communications` (operations key, one admin, audited). Leaves:
//   communications.masking.enabled (boolean), communications.masking.provider (text: twilio|none),
//   communications.masking.poolNumbers (list of E.164), communications.masking.sessionMinutesAfterEnd
//   (integer), communications.masking.callCodeSeconds (integer), communications.masking.smsRelay
//   (boolean), communications.masking.recipientCallback (text: dispatcher|message),
//   communications.chat.recipientEnabled (boolean), communications.chat.dispatcherEnabled (boolean),
//   communications.chat.maxLength (integer), communications.chat.messagesPer10Minutes (integer),
//   communications.chat.redactContactDetails (boolean), communications.chat.blockedWords (list),
//   communications.chat.quickReplies (json: { courier: { <lang>: string[] }, recipient: { <lang>: string[] } }),
//   communications.transcriptRetentionDays (integer).
