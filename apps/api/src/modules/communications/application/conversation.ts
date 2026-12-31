import {
  err,
  ok,
  type CallContext,
  type MarketContext,
  type Result,
} from '@mondapac-drive/shared-kernel';
import type {
  Author,
  Channel,
  Message,
  Relay,
  RelayReason,
  Report,
  Reporter,
  Via,
} from '../domain/chat';
import { MAX_REASON, quickRepliesFor } from '../domain/chat';
import { CommunicationsDomainError } from '../domain/errors';
import { filterText } from '../domain/filter';
import {
  allocateNumber,
  closingTime,
  e164,
  isDialable,
  isOpen,
  type Session,
} from '../domain/session';
import { parseText } from '../domain/text';
import type { CommunicationsDependencies } from './dependencies';
import type { CommunicationsFailure } from './failure';
import type { CommunicationsSettings, DeliveryContactFacts } from './ports';

// What the courier, recipient, dispatcher, webhook and system use cases share.

/** A delivery's facts now, with whether its conversation still takes calls and messages. */
export interface Conversation {
  readonly deliveryId: string;
  readonly contact: DeliveryContactFacts;
  readonly settings: CommunicationsSettings;
  readonly open: boolean;
  /** The recipient's number when the Market may call and text it, else null. */
  readonly recipientNumber: string | null;
}

/** Reads the delivery (outside any unit). */
export async function conversationOf(
  deps: CommunicationsDependencies,
  market: MarketContext,
  deliveryId: string,
): Promise<Conversation | undefined> {
  const contact = await deps.contacts.of(market, deliveryId);
  if (contact === undefined) return undefined;
  const settings = deps.settings.get(market.marketId);
  const now = deps.clock.now();
  const closes = closingTime(contact, settings.masking.sessionMinutesAfterEnd, now);
  const number = e164(contact.dropoffPhone);
  return {
    deliveryId,
    contact,
    settings,
    open: contact.courierId !== null && isOpen(closes, now),
    recipientNumber: isDialable(number, settings.callingCodes, settings.masking.dialablePrefixes)
      ? number
      : null,
  };
}

/** Whether calls can be masked at all now: masking on and the provider configured. */
export const maskingRuns = (
  deps: CommunicationsDependencies,
  settings: CommunicationsSettings,
): boolean =>
  settings.masking.enabled && settings.masking.provider === 'twilio' && deps.voice.available;

/**
 * Brings the delivery's masking session up to date, inside the caller's read-write unit: opened
 * when a courier carries it, closing N minutes after it ends, with a pool number no other open
 * session of the recipient uses. Idempotent, so events may arrive late, twice or out of order.
 */
export async function syncSession(
  deps: CommunicationsDependencies,
  market: MarketContext,
  conversation: Conversation,
): Promise<Session | null> {
  const { contact, settings, deliveryId } = conversation;
  const now = deps.clock.now();
  const existing = await deps.repository.findSession(market, deliveryId);
  if (existing === null && (contact.courierId === null || !conversation.open)) return null;
  const recipientHash = deps.secrets.phoneHash(
    market.marketId,
    e164(contact.dropoffPhone) ?? contact.dropoffPhone,
  );
  const closesAt = closingTime(contact, settings.masking.sessionMinutesAfterEnd, now);
  let poolNumber = existing?.poolNumber ?? null;
  if (conversation.open) {
    const others = await deps.repository.openSessionsOf(market, recipientHash, now);
    const taken = new Set(
      others.flatMap((other) =>
        other.deliveryId === deliveryId || other.poolNumber === null ? [] : [other.poolNumber],
      ),
    );
    poolNumber =
      maskingRuns(deps, settings) && conversation.recipientNumber !== null
        ? allocateNumber(settings.masking.poolNumbers, taken, poolNumber, deliveryId)
        : null;
  }
  const session: Session = {
    deliveryId,
    poolNumber,
    recipientHash,
    courierId: contact.courierId,
    closesAt,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await deps.repository.saveSession(market, session);
  return session;
}

/** Opens a relay request, or answers the open one of the same reason. Inside a unit. */
export async function requestRelay(
  deps: CommunicationsDependencies,
  market: MarketContext,
  deliveryId: string,
  reason: RelayReason,
): Promise<Relay> {
  const found = await deps.repository.openRelayOf(market, deliveryId, reason);
  if (found !== null) return found;
  const relay: Relay = {
    id: deps.ids.next<'Relay'>(),
    deliveryId,
    reason,
    status: 'open',
    createdAt: deps.clock.now(),
    closedAt: null,
    note: null,
  };
  await deps.repository.addRelay(market, relay);
  return relay;
}

/** Refuses a post past the Market's `chat.messagesPer10Minutes`. */
export async function withinPostLimit<T>(
  deps: CommunicationsDependencies,
  context: CallContext,
  subject: string,
  work: () => Promise<Result<T, CommunicationsFailure>>,
): Promise<Result<T, CommunicationsFailure>> {
  const { chat } = deps.settings.get(context.market.marketId);
  const counted = await deps.limiter.count(`${context.market.marketId}:${subject}`);
  if (counted.count > chat.messagesPer10Minutes) {
    return err({ code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds });
  }
  return work();
}

export interface PostInput {
  readonly body?: unknown;
  readonly quickReply?: unknown;
  readonly language?: string | undefined;
}

export interface Composed {
  readonly body: string;
  readonly quickReply: boolean;
  readonly filtered: boolean;
}

/** The text of a post: typed, or a quick reply of the reader's list; then filtered. */
export function compose(
  settings: CommunicationsSettings,
  side: 'courier' | 'recipient',
  input: PostInput,
): Composed {
  const { chat } = settings;
  if ((input.body === undefined) === (input.quickReply === undefined)) {
    throw new CommunicationsDomainError('validation.failed', 'give either body or quickReply');
  }
  let text: string;
  if (input.quickReply === undefined) {
    text = parseText(input.body, chat.maxLength, 'body');
  } else {
    const list = quickRepliesFor(chat.quickReplies[side], input.language, settings.defaultLocale);
    const found = typeof input.quickReply === 'number' ? list[input.quickReply] : undefined;
    if (found === undefined) {
      throw new CommunicationsDomainError('validation.failed', 'quickReply is not in the list');
    }
    text = found;
  }
  const result = filterText(text, chat);
  return {
    body: result.text,
    quickReply: input.quickReply !== undefined,
    filtered: result.filtered,
  };
}

export function newMessage(
  deps: CommunicationsDependencies,
  input: Composed & {
    readonly deliveryId: string;
    readonly courierId: string | null;
    readonly channel: Channel;
    readonly author: Author;
    readonly via: Via;
    readonly providerMessageId?: string;
  },
): Message {
  return {
    ...input,
    id: deps.ids.next<'Message'>(),
    providerMessageId: input.providerMessageId ?? null,
    createdAt: deps.clock.now(),
  };
}

/** Records a report once per message and reporter; a second one answers the first. In a unit. */
export async function report(
  deps: CommunicationsDependencies,
  market: MarketContext,
  message: Message,
  by: Reporter,
  reason: unknown,
): Promise<Result<{ readonly reportId: string }, CommunicationsFailure>> {
  const text = parseText(reason, MAX_REASON, 'reason');
  const found = await deps.repository.reportOf(market, message.id, by);
  if (found !== null) return ok({ reportId: found.id });
  const entry: Report = {
    id: deps.ids.next<'Report'>(),
    deliveryId: message.deliveryId,
    messageId: message.id,
    reportedBy: by,
    reason: text,
    status: 'open',
    createdAt: deps.clock.now(),
    resolvedAt: null,
    note: null,
  };
  await deps.repository.addReport(market, entry);
  return ok({ reportId: entry.id });
}
