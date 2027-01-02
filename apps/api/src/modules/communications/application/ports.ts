import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { CommunicationsMarketConfig } from '../../../platform/market-config/communications-config';
import type { Call, CallStatus } from '../domain/call';
import type { Message, Relay, RelayReason, Report, Reporter } from '../domain/chat';
import type { Session } from '../domain/session';

export interface CommunicationsRepository {
  findSession(market: MarketContext, deliveryId: string): Promise<Session | null>;
  saveSession(market: MarketContext, session: Session): Promise<void>;
  /** The sessions of one recipient that are still open at `now`. */
  openSessionsOf(
    market: MarketContext,
    recipientHash: string,
    now: Temporal.Instant,
  ): Promise<Session[]>;

  addMessage(market: MarketContext, message: Message): Promise<void>;
  findMessage(market: MarketContext, id: string): Promise<Message | null>;
  hasProviderMessage(market: MarketContext, providerMessageId: string): Promise<boolean>;
  /** A delivery's messages, oldest first (at most the newest 500). */
  messagesOf(market: MarketContext, deliveryId: string): Promise<Message[]>;

  addCall(market: MarketContext, call: Call): Promise<void>;
  findCall(market: MarketContext, id: string): Promise<Call | null>;
  /** The unused call of this code on this number, newest first. */
  findByCode(market: MarketContext, codeHash: string, poolNumber: string): Promise<Call | null>;
  /** Marks the code used by this phone call; false when another request used it first. */
  useCode(
    market: MarketContext,
    callId: string,
    at: Temporal.Instant,
    providerCallId: string | null,
  ): Promise<boolean>;
  findByProviderCall(market: MarketContext, providerCallId: string): Promise<Call | null>;
  /** Wrong codes typed on this pool number since `since`. */
  countCodeFailures(
    market: MarketContext,
    poolNumber: string,
    since: Temporal.Instant,
  ): Promise<number>;
  addCodeFailure(
    market: MarketContext,
    failure: { readonly id: string; readonly poolNumber: string; readonly at: Temporal.Instant },
  ): Promise<void>;
  setCallOutcome(
    market: MarketContext,
    callId: string,
    outcome: {
      readonly status: CallStatus;
      readonly endedAt: Temporal.Instant | null;
      readonly durationSeconds: number | null;
    },
  ): Promise<void>;
  callsOf(market: MarketContext, deliveryId: string): Promise<Call[]>;

  findReport(market: MarketContext, id: string): Promise<Report | null>;
  reportOf(market: MarketContext, messageId: string, by: Reporter): Promise<Report | null>;
  addReport(market: MarketContext, report: Report): Promise<void>;
  saveReport(market: MarketContext, report: Report): Promise<void>;
  /** Newest first, after the cursor. */
  listReports(
    market: MarketContext,
    query: {
      readonly status: 'open' | 'resolved';
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<{ readonly report: Report; readonly message: Message | null }[]>;

  findRelay(market: MarketContext, id: string): Promise<Relay | null>;
  openRelayOf(
    market: MarketContext,
    deliveryId: string,
    reason: RelayReason,
  ): Promise<Relay | null>;
  addRelay(market: MarketContext, relay: Relay): Promise<void>;
  saveRelay(market: MarketContext, relay: Relay): Promise<void>;
  relaysOf(market: MarketContext, deliveryId: string): Promise<Relay[]>;
  listRelays(
    market: MarketContext,
    query: { readonly status: 'open' | 'closed'; readonly after?: string; readonly limit: number },
  ): Promise<Relay[]>;

  /**
   * Deletes what is older than `before`, messages at most one batch at a time (`more` asks for
   * another); codes unused past `now` are marked expired.
   */
  purge(
    market: MarketContext,
    before: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<{
    readonly messages: number;
    readonly calls: number;
    readonly reports: number;
    readonly more: boolean;
  }>;
}

/** A delivery as communications reads it. `dropoffPhone` stays in memory: never stored or sent. */
export interface DeliveryContactFacts {
  readonly courierId: string | null;
  readonly endedAt: Temporal.Instant | null;
  readonly dropoffPhone: string;
}

export interface DeliveryContactReader {
  of(market: MarketContext, deliveryId: string): Promise<DeliveryContactFacts | undefined>;
}

/** The delivery a tracking-link token names, or undefined for an unknown or expired link. */
export interface RecipientLinks {
  resolve(context: CallContext, token: string): Promise<string | undefined>;
}

/** The calling and texting provider (Twilio). `available` is false while it is not configured. */
export interface MaskedVoice {
  readonly available: boolean;
  /** False when the provider refused or did not answer. Never logs a number or the text. */
  sendSms(from: string, to: string, body: string): Promise<boolean>;
}

/** Whether a webhook request carries the provider's signature over its public URL and fields. */
export interface WebhookVerifier {
  verify(
    pathAndQuery: string,
    params: Readonly<Record<string, string>>,
    signature: string | undefined,
  ): boolean;
}

export interface CommunicationsSecrets {
  /** A fresh code of six digits from a secure generator. */
  newCode(): string;
  codeHash(marketId: MarketId, code: string): string;
  phoneHash(marketId: MarketId, e164: string): string;
}

export interface CommunicationsSettings extends CommunicationsMarketConfig {
  readonly callingCodes: readonly string[];
  readonly supportPhone: string;
  readonly defaultLocale: string;
}

export interface CommunicationsSettingsProvider {
  get(marketId: MarketId): CommunicationsSettings;
}

export interface PostLimiter {
  count(subject: string): Promise<{ readonly count: number; readonly retryAfterSeconds: number }>;
}

export type MessageId = Id<'Message'>;

export const COMMUNICATIONS_REPOSITORY = Symbol('COMMUNICATIONS_REPOSITORY');
export const DELIVERY_CONTACT_READER = Symbol('DELIVERY_CONTACT_READER');
export const RECIPIENT_LINKS = Symbol('RECIPIENT_LINKS');
export const MASKED_VOICE = Symbol('MASKED_VOICE');
export const WEBHOOK_VERIFIER = Symbol('WEBHOOK_VERIFIER');
export const COMMUNICATIONS_SECRETS = Symbol('COMMUNICATIONS_SECRETS');
export const COMMUNICATIONS_SETTINGS = Symbol('COMMUNICATIONS_SETTINGS');
export const POST_LIMITER = Symbol('POST_LIMITER');
