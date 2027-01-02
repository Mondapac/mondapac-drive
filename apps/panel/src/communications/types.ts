// The panel's side of apps/api/src/modules/communications/contracts/http.ts (the panel may not
// import the API, so the wire shapes it reads are written again here; keep them the same).

export const COMMS_PERMISSION = {
  transcriptView: 'communications.transcript.view',
  dispatchChat: 'communications.chat.dispatch',
  reportManage: 'communications.report.manage',
  relayManage: 'communications.relay.manage',
} as const;

export type ChatChannel = 'recipient' | 'dispatch';
export type ChatAuthor = 'courier' | 'recipient' | 'dispatcher' | 'system';
export type ChatVia = 'app' | 'web' | 'sms' | 'panel';

export interface ChatMessage {
  readonly id: string;
  readonly channel: ChatChannel;
  readonly author: ChatAuthor;
  /** Plain text, already filtered. Shown as text only. */
  readonly body: string;
  readonly quickReply: boolean;
  readonly filtered: boolean;
  readonly via: ChatVia;
  readonly createdAt: string;
}

export interface CallLogEntry {
  readonly id: string;
  readonly direction: 'courier-to-recipient' | 'recipient-callback';
  readonly status:
    'requested' | 'connected' | 'completed' | 'missed' | 'failed' | 'forwarded' | 'expired';
  readonly requestedAt: string;
  readonly endedAt: string | null;
  readonly durationSeconds: number | null;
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

export interface DeliveryTranscript {
  readonly deliveryId: string;
  /** Drive's own pool number of the delivery's masking session, or null. */
  readonly poolNumber: string | null;
  readonly sessionOpen: boolean;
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
  readonly body: string;
  readonly author: ChatAuthor;
  readonly status: 'open' | 'resolved';
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly note: string | null;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly next: string | null;
}
