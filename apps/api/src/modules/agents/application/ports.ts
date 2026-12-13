import type {
  CallContext,
  Id,
  MarketContext,
  MarketId,
  Money,
  Result,
  Temporal,
} from '@mondapac-drive/shared-kernel';
import type { Agent, AgentStatus } from '../domain/agent';
import type { CodeStatus, ContactKind, VerificationCode } from '../domain/codes';
import type { CommissionLine, DriverDelivery } from '../domain/commission';
import type { Flag, FlagStatus, Message, Side, Thread } from '../domain/conversation';
import type { RateChange } from '../domain/rates';
import type { Referral } from '../domain/referral';
import type { Statement, StatementStatus } from '../domain/statement';

/**
 * The persistence ports of the agent hub. Every method runs in the caller's open unit of work
 * and pins the unit's Market; `save*` writes at the version read and throws
 * `StaleAggregateError` when another unit changed the row meanwhile.
 */
export interface AgentRepository {
  add(market: MarketContext, agent: Agent): Promise<void>;
  findById(market: MarketContext, id: Id<'Agent'>): Promise<Agent | null>;
  findByAccount(market: MarketContext, accountId: string): Promise<Agent | null>;
  findByReferralCode(market: MarketContext, referralCode: string): Promise<Agent | null>;
  save(market: MarketContext, agent: Agent, readVersion: number): Promise<void>;
  /** Newest first (ids are UUIDv7), after the id `after`, at most `limit`. */
  list(
    market: MarketContext,
    query: { readonly status?: AgentStatus; readonly after?: string; readonly limit: number },
  ): Promise<Agent[]>;
  addRate(market: MarketContext, rate: RateChange): Promise<void>;
  /** The whole rate history of each agent named. */
  ratesOf(market: MarketContext, agentIds: readonly string[]): Promise<Map<string, RateChange[]>>;
}

export interface CodeRepository {
  add(market: MarketContext, code: VerificationCode): Promise<void>;
  findById(market: MarketContext, id: Id<'VerificationCode'>): Promise<VerificationCode | null>;
  findByHash(market: MarketContext, codeHash: Uint8Array): Promise<VerificationCode | null>;
  save(market: MarketContext, code: VerificationCode, readVersion: number): Promise<void>;
  /**
   * Newest first. `status` filters on the status as an admin sees it (`expired` is an issued
   * code past its expiry at `now`).
   */
  list(
    market: MarketContext,
    query: {
      readonly status?: CodeStatus;
      readonly now: Temporal.Instant;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<VerificationCode[]>;
}

export interface ReferralQuery {
  readonly agentId?: string;
  readonly courierId?: string;
  /** true: only active (not ended); false: only ended; absent: both. */
  readonly active?: boolean;
  readonly after?: string;
  readonly limit: number;
}

export interface ReferralRepository {
  add(market: MarketContext, referral: Referral): Promise<void>;
  findById(market: MarketContext, id: Id<'Referral'>): Promise<Referral | null>;
  save(market: MarketContext, referral: Referral, readVersion: number): Promise<void>;
  /** Every referral of a driver, oldest first. */
  ofCourier(market: MarketContext, courierId: string): Promise<Referral[]>;
  /** Newest first. */
  list(market: MarketContext, query: ReferralQuery): Promise<Referral[]>;
  /**
   * Notes that the courier made a paid delivery (the first one's instant is kept): such a
   * driver can no longer be linked to an agent.
   */
  markDelivered(market: MarketContext, courierId: string, at: Temporal.Instant): Promise<void>;
  /** Whether the courier has made a paid delivery. */
  hasDelivered(market: MarketContext, courierId: string): Promise<boolean>;
  /** How many active referrals each agent named holds. */
  activeCounts(market: MarketContext, agentIds: readonly string[]): Promise<Map<string, number>>;
}

export interface LineQuery {
  readonly agentId?: string;
  readonly statementId?: string;
  /** Only lines on no statement yet. */
  readonly unbilled?: boolean;
  readonly from?: Temporal.Instant;
  readonly before?: Temporal.Instant;
  readonly after?: string;
  readonly limit: number;
}

export interface StatementQuery {
  readonly agentId?: string;
  readonly status?: StatementStatus;
  readonly period?: string;
  readonly after?: string;
  readonly limit: number;
}

export interface CommissionRepository {
  /**
   * Stores a paid delivery of a referred driver once per delivery id: false when it was stored
   * already (a replayed event), and nothing else happens then.
   */
  addDelivery(
    market: MarketContext,
    delivery: DriverDelivery,
    meta: { readonly referralId: Id<'Referral'>; readonly recordedAt: Temporal.Instant },
  ): Promise<boolean>;
  addLine(market: MarketContext, line: CommissionLine): Promise<void>;
  /** Newest first by occurrence, then id. */
  lines(market: MarketContext, query: LineQuery): Promise<CommissionLine[]>;
  /** Every line on no statement that occurred before `before`, grouped by agent. */
  openLinesBefore(
    market: MarketContext,
    before: Temporal.Instant,
  ): Promise<Map<string, CommissionLine[]>>;
  /** Puts the lines on the statement; throws `StaleAggregateError` if one was on one already. */
  attach(
    market: MarketContext,
    lineIds: readonly string[],
    statementId: Id<'Statement'>,
  ): Promise<void>;
  /** The sum of the commission of each agent's lines on no statement, in [from, before). */
  unbilledBetween(
    market: MarketContext,
    agentIds: readonly string[],
    from: Temporal.Instant,
    before: Temporal.Instant,
  ): Promise<Map<string, bigint>>;
  addStatement(market: MarketContext, statement: Statement): Promise<void>;
  findStatement(market: MarketContext, id: Id<'Statement'>): Promise<Statement | null>;
  saveStatement(market: MarketContext, statement: Statement, readVersion: number): Promise<void>;
  /** Newest first. */
  statements(market: MarketContext, query: StatementQuery): Promise<Statement[]>;
}

/** The keyed hashes and the random codes of the hub. Keys never leave the adapter. */
export interface CodeSecrets {
  /** A new random code, `XXXX-XXXX-XXXX`. */
  newCode(): string;
  /** HMAC-SHA256 of a canonical code, bound to the Market. */
  codeHash(marketId: MarketId, canonicalCode: string): Uint8Array;
  /** HMAC-SHA256 of a canonical email or phone, bound to the Market and the kind. */
  contactHash(marketId: MarketId, kind: ContactKind, canonical: string): Uint8Array;
  /** A new random referral code (see `REFERRAL_CODE_ALPHABET`). */
  newReferralCode(): string;
}

/**
 * What the hub needs of payouts: the pay of a delivered delivery, read when delivery reports it
 * delivered, and whether a driver has been recorded for any delivery yet.
 */
export interface DriverEarnings {
  /**
   * `pending` until payouts has recorded the delivery (the caller retries); `unpaid` for an
   * employee (no per-delivery pay, so nothing counts); else the contractor and what they earned
   * before tax.
   */
  earningOf(
    context: CallContext,
    deliveryId: string,
  ): Promise<
    | { readonly status: 'pending' }
    | { readonly status: 'unpaid' }
    | {
        readonly status: 'paid';
        readonly courierId: string;
        readonly earning: Money;
        readonly occurredAt: Temporal.Instant;
      }
  >;
}

/** Why Stripe refused a call. Transient refusals (network, rate limit, 5xx) may be retried. */
export interface PayoutRefusal {
  readonly code: string;
  readonly transient: boolean;
}

/**
 * Stripe Connect for agents (Express accounts): opening an account, its onboarding link, its
 * state, and transfers from the platform balance. Calls run outside any unit of work. Every
 * create carries an idempotency key.
 */
export interface AgentPayoutGateway {
  /** False when Drive has no Stripe key: every call refuses with `agents.payouts-disabled`. */
  readonly enabled: boolean;
  createAccount(request: {
    readonly country: string;
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }): Promise<Result<{ readonly accountId: string }, PayoutRefusal>>;
  createOnboardingLink(request: {
    readonly accountId: string;
    readonly returnUrl: string;
    readonly refreshUrl: string;
  }): Promise<
    Result<{ readonly url: string; readonly expiresAt: Temporal.Instant }, PayoutRefusal>
  >;
  /** Whether the account can receive transfers now. */
  accountReady(accountId: string): Promise<Result<boolean, PayoutRefusal>>;
  createTransfer(request: {
    readonly amount: Money;
    readonly destination: string;
    /** Also the transfer group, so a later attempt can find it. */
    readonly group: string;
    readonly idempotencyKey: string;
    readonly metadata: Readonly<Record<string, string>>;
  }): Promise<Result<{ readonly transferId: string }, PayoutRefusal>>;
  /** The ids of the transfers of one group (none, or the one an earlier attempt made). */
  transfersOfGroup(group: string): Promise<Result<readonly string[], PayoutRefusal>>;
}

/** What the hub needs of identity: opening an agent's account, and agents' names. */
export interface AgentAccounts {
  register(
    context: CallContext,
    input: {
      readonly codeId: string;
      readonly email: string;
      readonly displayName: string;
      readonly password: string;
    },
  ): Promise<
    Result<
      { readonly accountId: string },
      { readonly code: string; readonly [key: string]: unknown }
    >
  >;
  /** The signed-in caller's own sign-in address, or null when it cannot be read. */
  ownEmail(context: CallContext): Promise<string | null>;
  /** Names and addresses by account id; an empty map when the caller may not see them. */
  describe(
    context: CallContext,
    accountIds: readonly string[],
  ): Promise<Map<string, { readonly displayName: string; readonly email: string }>>;
}

/** A Market's agent-hub settings: its `agents` section, currency and time zone. */
/** Threads newest activity first; flags newest first; messages oldest first. */
export interface ConversationRepository {
  addThread(market: MarketContext, thread: Thread): Promise<void>;
  findThread(market: MarketContext, id: Id<'Thread'>): Promise<Thread | null>;
  /** By last message, newest first, after the thread `after` (the cursor), at most `limit`. */
  listThreads(
    market: MarketContext,
    query: {
      readonly agentId?: string;
      readonly withOpenFlags?: boolean;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<Thread[]>;
  /**
   * Adds the message, moves the thread's last activity to it and counts it unread for the
   * other side; the author's side has read the thread then.
   */
  addMessage(market: MarketContext, message: Message): Promise<void>;
  /** Oldest first, after the message `after`, at most `limit`. */
  messages(
    market: MarketContext,
    threadId: Id<'Thread'>,
    query: { readonly after?: string; readonly limit: number },
  ): Promise<Message[]>;
  /**
   * `side` has read the thread at `now`, up to the message of `upTo`: nothing happens when a
   * later message arrived meanwhile.
   */
  markRead(
    market: MarketContext,
    threadId: Id<'Thread'>,
    side: Side,
    now: Temporal.Instant,
    upTo: Temporal.Instant,
  ): Promise<void>;
  /** Adds an open flag and counts it on its thread. */
  addFlag(market: MarketContext, flag: Flag): Promise<void>;
  findFlag(market: MarketContext, id: Id<'Flag'>): Promise<Flag | null>;
  /** Writes the flag at the version read; a flag now resolved is no longer counted open. */
  saveFlag(market: MarketContext, flag: Flag, before: Flag): Promise<void>;
  flagsOf(market: MarketContext, threadId: Id<'Thread'>): Promise<Flag[]>;
  listFlags(
    market: MarketContext,
    query: {
      readonly statuses?: readonly FlagStatus[];
      readonly assigneeAccountId?: string;
      readonly agentId?: string;
      readonly after?: string;
      readonly limit: number;
    },
  ): Promise<Flag[]>;
}

export interface AgentsSettings {
  readonly currency: string;
  readonly timeZone: string;
  readonly defaultRateBps: number;
  readonly maxRateBps: number;
  readonly codeTtlHours: number;
  readonly codeMaxTtlHours: number;
  readonly qualifyingDeliveries: number;
  readonly commissionMonths: number;
  /** Messages one account may post in 10 minutes (Hassan M1 of package 56). */
  readonly messagesPer10Minutes: number;
  /** Referral codes one courier may try in an hour. */
  readonly referralAttemptsPerHour: number;
  /** Stripe Connect account country, and where Stripe's onboarding sends the agent back. */
  readonly payoutAccountCountry: string;
  readonly payoutReturnUrl: string;
  readonly payoutRefreshUrl: string;
}

export interface AgentsSettingsProvider {
  get(marketId: MarketId): AgentsSettings;
}

export const AGENT_REPOSITORY = Symbol('AGENT_REPOSITORY');
export const CODE_REPOSITORY = Symbol('CODE_REPOSITORY');
export const REFERRAL_REPOSITORY = Symbol('REFERRAL_REPOSITORY');
export const COMMISSION_REPOSITORY = Symbol('COMMISSION_REPOSITORY');
export const CODE_SECRETS = Symbol('CODE_SECRETS');
/** What a per-subject counter is for. */
export type LimitedAction = 'message' | 'referral-link';

/**
 * Per-subject counters shared by every API instance (fixed windows: `message` 10 minutes,
 * `referral-link` an hour). Answers the window's count so far, this attempt included. A counter
 * that cannot be read throws; the caller fails closed.
 */
export interface SubjectLimiter {
  count(
    action: LimitedAction,
    subject: string,
  ): Promise<{ readonly count: number; readonly retryAfterSeconds: number }>;
}

export const SUBJECT_LIMITER = Symbol('SUBJECT_LIMITER');
export const DRIVER_EARNINGS = Symbol('DRIVER_EARNINGS');
export const AGENT_PAYOUT_GATEWAY = Symbol('AGENT_PAYOUT_GATEWAY');
export const AGENT_ACCOUNTS = Symbol('AGENT_ACCOUNTS');
export const AGENTS_SETTINGS = Symbol('AGENTS_SETTINGS');
export const CONVERSATION_REPOSITORY = Symbol('CONVERSATION_REPOSITORY');
