import type { Id, Temporal } from '@mondapac-drive/shared-kernel';

export const CHANNELS = ['recipient', 'dispatch'] as const;
export type Channel = (typeof CHANNELS)[number];
export type Author = 'courier' | 'recipient' | 'dispatcher' | 'system';
export type Via = 'app' | 'web' | 'sms' | 'panel';

export interface Message {
  readonly id: Id<'Message'>;
  readonly deliveryId: string;
  /** The courier who carried the delivery when the message was written. */
  readonly courierId: string | null;
  readonly channel: Channel;
  readonly author: Author;
  readonly via: Via;
  /** Already filtered. */
  readonly body: string;
  readonly quickReply: boolean;
  readonly filtered: boolean;
  readonly providerMessageId: string | null;
  readonly createdAt: Temporal.Instant;
}

export type Reporter = 'courier' | 'recipient';

export interface Report {
  readonly id: Id<'Report'>;
  readonly deliveryId: string;
  readonly messageId: string;
  readonly reportedBy: Reporter;
  readonly reason: string;
  readonly status: 'open' | 'resolved';
  readonly createdAt: Temporal.Instant;
  readonly resolvedAt: Temporal.Instant | null;
  readonly note: string | null;
}

export const RELAY_REASONS = ['provider-unavailable', 'masking-off', 'callback-forwarded'] as const;
export type RelayReason = (typeof RELAY_REASONS)[number];

export interface Relay {
  readonly id: Id<'Relay'>;
  readonly deliveryId: string;
  readonly reason: RelayReason;
  readonly status: 'open' | 'closed';
  readonly createdAt: Temporal.Instant;
  readonly closedAt: Temporal.Instant | null;
  readonly note: string | null;
}

export const MAX_REASON = 200;
export const MAX_NOTE = 500;

/**
 * The quick replies of a reader's language: the exact tag, its primary language, the Market's
 * default language, English, then whatever the Market has.
 */
export function quickRepliesFor(
  replies: Readonly<Record<string, readonly string[]>>,
  wanted: string | undefined,
  defaultLocale: string,
): readonly string[] {
  const byTag = new Map(Object.entries(replies).map(([tag, list]) => [tag.toLowerCase(), list]));
  const tags = [wanted, defaultLocale, 'en'].flatMap((tag) =>
    tag === undefined ? [] : [tag.toLowerCase(), tag.toLowerCase().split('-')[0]!],
  );
  for (const tag of tags) {
    const found = byTag.get(tag);
    if (found !== undefined) return found;
  }
  return byTag.values().next().value ?? [];
}
