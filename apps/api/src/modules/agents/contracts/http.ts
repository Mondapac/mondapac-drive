/**
 * The HTTP contract of the agent (marketer) hub, fixed for the panel and agent portal (handoff
 * 57). Wire shapes only: every id is a string, every instant an ISO-8601 UTC string, every date
 * `YYYY-MM-DD` in the Market's time zone, every period `YYYY-MM` in the Market's time zone.
 *
 * Populations and transports:
 * - Admin routes `/agents/admin/*`: the admin cookie session, `x-csrf-token` on unsafe methods.
 * - Agent routes `/agents/me/*`: the agent cookie session `__Host-session-agent-<MARKET>`,
 *   `x-csrf-token` on unsafe methods. Sign-in, sign-out and the session read are identity's:
 *   `POST /identity/agent/sign-in {email, password}` -> {@link AgentSignedIn} and the cookie;
 *   `GET /identity/agent/session` -> {@link AgentSession}; `POST /identity/agent/sign-out` -> 204.
 * - Join `/agents/join` is anonymous (rate-limited): a verification code creates the account and
 *   the agent at once and signs nothing in; the new agent then signs in.
 * - Webhook `/agents/webhooks/net-sales`: the marketplace, signed like Drive's own webhooks.
 *
 * Errors are the platform's `{ code, message?, details? }`; the codes each route can answer are
 * listed beside it. Every route may also answer 409 agents.conflict (changed meanwhile: read and
 * retry), and 403 access.denied without the route's key. Lists are newest first unless said otherwise and page with an opaque
 * `cursor` -> `nextCursor` (null at the end), `limit` 1..100, default 50.
 */

/** Integer minor units as a string, plus ISO 4217: the payouts wire shape. */
export interface Money {
  readonly amount: string;
  readonly currency: string;
}

export type AgentStatus = 'active' | 'suspended';
export type CodeStatus = 'issued' | 'redeemed' | 'revoked' | 'expired';
export type StatementStatus = 'accrued' | 'approved' | 'paid';
export type FlagStatus = 'open' | 'acknowledged' | 'resolved';

// ---------------------------------------------------------------------------------------------
// identity (agent population)

/** `POST /identity/agent/sign-in` 200. Errors: 400 validation.failed, 401 credentials.invalid, 403 account.disabled, 429 request.throttled. */
export interface AgentSignedIn {
  readonly code: 'signed-in';
  /** Send as `x-csrf-token` on every unsafe method of the agent session. */
  readonly csrfToken: string;
}

/** `GET /identity/agent/session` 200. 401 session.invalid / access.unauthenticated. */
export interface AgentSession {
  readonly accountId: string;
  readonly displayName: string;
  readonly email: string;
  readonly timezone: string | null;
  readonly locale: string | null;
  readonly csrfToken: string;
}

// ---------------------------------------------------------------------------------------------
// join

/**
 * `POST /agents/join` (anonymous). `email` is the sign-in address; `phone` (E.164) is needed
 * only when the code was issued to a phone. Answers 201 {@link AgentJoined}. Errors: 400
 * validation.failed or password.* (identity's password rules), 409 agents.join-email-taken (an
 * agent account already uses the address: sign in and redeem instead), 422
 * agents.code-rejected (unknown, used, revoked, expired, or for another address or phone: one
 * answer for all), 429 request.throttled.
 */
export interface JoinRequest {
  readonly code: string;
  readonly email: string;
  readonly phone?: string;
  readonly displayName: string;
  readonly password: string;
}
export interface AgentJoined {
  readonly code: 'agents.joined';
  readonly agentId: string;
}

/**
 * `POST /agents/me/redeem {code, phone?}` for a signed-in agent account that is not an agent yet
 * (a join that stopped half-way). The code must have been issued to the account's own address
 * (or to `phone`). 201 {@link AgentJoined}; 422 agents.code-rejected; 409 agents.already-joined;
 * 429 request.throttled (the same per-address limit as join). Codes are 60 random bits bound to
 * one address or phone, so guessing one is not a practical attack.
 */
export interface RedeemRequest {
  readonly code: string;
  readonly phone?: string;
}

// ---------------------------------------------------------------------------------------------
// admin: agents (key agents.agent.view unless said otherwise)

/** `GET /agents/admin/agents?status&cursor&limit` -> {@link Page}<{@link AgentSummary}>. */
export interface AgentSummary {
  readonly agentId: string;
  readonly accountId: string;
  /** From identity; null when the account is gone or unreadable. */
  readonly displayName: string | null;
  readonly email: string | null;
  readonly status: AgentStatus;
  /** The rate in force now, in basis points (100 = 1 %). */
  readonly rateBps: number;
  /** Shops with an active referral now. */
  readonly referredShops: number;
  /** Commission accrued this calendar month (Market time zone), not yet on a statement. */
  readonly accruedThisMonth: Money;
  readonly joinedAt: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface RateChange {
  readonly rateBps: number;
  readonly effectiveFrom: string;
  readonly setAt: string;
  /** Account id of the admin; null for the rate given at join. */
  readonly setBy: string | null;
}

/** `GET /agents/admin/agents/:agentId` 200; 404 agents.agent-not-found. */
export interface AgentDetail extends AgentSummary {
  /** Oldest first; includes changes that start in the future. */
  readonly rateHistory: readonly RateChange[];
  /** Active first, then ended, newest first. */
  readonly referrals: readonly Referral[];
  /** Newest first, at most the last 24. */
  readonly statements: readonly StatementSummary[];
}

/**
 * `POST /agents/admin/agents/:agentId/rate` (key agents.rate.set, protected) 200
 * {@link AgentDetail}. `effectiveFrom` is an ISO instant or a day `YYYY-MM-DD` (its start in the
 * Market's time zone; today means now), not in the past; absent = now. A change never rewrites
 * accruals already made. 400 validation.failed (rate outside 0..Market `agents.maxRateBps`,
 * effectiveFrom in the past); 404 agents.agent-not-found.
 */
export interface SetRateRequest {
  readonly rateBps: number;
  readonly effectiveFrom?: string;
}

/**
 * `POST /agents/admin/agents/:agentId/suspend` and `/reinstate` (key agents.agent.manage) 200
 * {@link AgentDetail}; body `{ reason?: string }` (<= 500 chars, accepted but not stored: the
 * audit row records who and when). A suspended agent gets 403 agents.suspended on `/agents/me/*`
 * except `GET /agents/me`; accruals continue until the referrals end. 409 agents.agent-state.
 */
export interface SuspendRequest {
  readonly reason?: string;
}

// ---------------------------------------------------------------------------------------------
// admin: verification codes (key agents.codes.issue, protected)

/**
 * `POST /agents/admin/codes` 201 {@link IssuedCode}. Exactly one of `email` / `phone` (E.164).
 * `expiresInHours` 1..Market `agents.codeMaxTtlHours`, default `agents.codeTtlHours`.
 * `rateBps` (optional) is the agent's starting rate; absent = Market `agents.defaultRateBps`.
 */
export interface IssueCodeRequest {
  readonly email?: string;
  readonly phone?: string;
  readonly expiresInHours?: number;
  readonly rateBps?: number;
}

/** The code itself is answered once, here, and never again; only its hash is stored. */
export interface IssuedCode extends CodeSummary {
  readonly code: string;
}

/** `GET /agents/admin/codes?status&cursor&limit` -> {@link Page}<{@link CodeSummary}>. */
export interface CodeSummary {
  readonly codeId: string;
  readonly contactKind: 'email' | 'phone';
  /** A masked hint of the address or phone, e.g. `ja…@ex…com`, `+61…678`. */
  readonly contactHint: string;
  readonly rateBps: number | null;
  readonly status: CodeStatus;
  readonly issuedAt: string;
  readonly issuedBy: string;
  readonly expiresAt: string;
  readonly redeemedAt: string | null;
  readonly agentId: string | null;
}

/**
 * `POST /agents/admin/codes/:codeId/revoke` 200 {@link CodeSummary}; 404 agents.code-not-found;
 * 409 agents.code-state.
 */

// ---------------------------------------------------------------------------------------------
// admin: referrals (key agents.referral.manage, protected; reads need agents.agent.view)

export interface Referral {
  readonly referralId: string;
  readonly agentId: string;
  /** The marketplace seller id. */
  readonly shopId: string;
  readonly startsAt: string;
  readonly endedAt: string | null;
  /** Why it ended: `ended` by an admin or `reassigned` to another agent. */
  readonly endReason: 'ended' | 'reassigned' | null;
}

/**
 * `POST /agents/admin/agents/:agentId/referrals` 201 {@link Referral}. `startsAt` is an ISO
 * instant or a day `YYYY-MM-DD` (its start in the Market's time zone); absent = now; not before
 * now minus Market `agents.referralBackdateDays`, not in the future. 409 agents.shop-already-referred
 * (another active referral holds the shop: reassign it instead); 409 agents.agent-state.
 */
export interface CreateReferralRequest {
  readonly shopId: string;
  readonly startsAt?: string;
}

/**
 * `POST /agents/admin/referrals/:referralId/reassign` 201 {@link Referral} (the new one): ends
 * this referral now and starts one for `agentId` now. Audited. `reason` is accepted, not stored.
 * 404 agents.referral-not-found; 409 agents.referral-ended.
 */
export interface ReassignReferralRequest {
  readonly agentId: string;
  readonly reason?: string;
}

/** `POST /agents/admin/referrals/:referralId/end` `{ reason? }` (not stored) 200 {@link Referral}. */

/** `GET /agents/admin/referrals?shopId&agentId&active&cursor&limit` -> {@link Page}<{@link Referral}>. */

// ---------------------------------------------------------------------------------------------
// net sales and commission

/**
 * One fact of a shop's net sales: net = after discounts and refunds, without GST. A refund is a
 * negative `netSales` under a new `id`. Sent by the marketplace to
 * `POST /agents/webhooks/net-sales` (headers `Drive-Timestamp`, `Drive-Signature: v1=<hex>` =
 * HMAC-SHA256 over `<timestamp>.<raw body>` with the shared secret, `Drive-Event-Id` = `id`,
 * 300 s window, `x-market-id`) -> 200 `{ recorded: boolean }` (false = seen before, same
 * content), 409 agents.sale-conflict (same id, other content), 401 webhook.signature-invalid,
 * 422 agents.sale-currency (not the Market's currency), 503 agents.webhook-disabled (no secret
 * configured).
 */
export interface NetSalesFact {
  readonly id: string;
  readonly type: 'marketplace.shop-net-sales.v1';
  /** The Market code, equal to `x-market-id`: the signature covers the body, not the header. */
  readonly market: string;
  readonly shopId: string;
  /** One of `orderId` (a seller order) or `period` (`YYYY-MM-DD/YYYY-MM-DD`, a summary). */
  readonly orderId?: string;
  readonly period?: string;
  readonly netSales: Money;
  readonly occurredAt: string;
}

/**
 * `POST /agents/admin/sales/import` (key agents.sales.import, protected), JSON body `{ csv }`:
 * the CSV text with header `id,shopId,orderId,netSalesMinor,currency,occurredAt`, at most 1000
 * rows (and the 64 KiB JSON body limit). The rows go through the same rules as the webhook. 200
 * {@link SalesImportResult}: bad rows are listed in `rejected`, the good ones recorded; 400
 * validation.failed for a wrong header or too many rows.
 */
export interface SalesImportResult {
  readonly recorded: number;
  readonly duplicates: number;
  readonly rejected: readonly { readonly row: number; readonly code: string }[];
}

/** One commission line: one per sale fact that had a referred shop. */
export interface CommissionLine {
  readonly lineId: string;
  readonly saleId: string;
  readonly shopId: string;
  readonly orderId: string | null;
  readonly netSales: Money;
  readonly rateBps: number;
  /** round-half-away-from-zero(netSales x rateBps / 10000), so a full refund cancels exactly. */
  readonly commission: Money;
  readonly occurredAt: string;
  readonly statementId: string | null;
}

/**
 * Statements: closing a period gathers, per agent, every line not yet on a statement that
 * occurred before the period's end. An agent whose total would be zero or less gets none; the
 * lines wait for the next period.
 */
export interface StatementSummary {
  readonly statementId: string;
  readonly agentId: string;
  readonly period: string;
  readonly total: Money;
  readonly lineCount: number;
  readonly status: StatementStatus;
  readonly createdAt: string;
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
  readonly paidAt: string | null;
  readonly paymentReference: string | null;
}

export interface StatementDetail extends StatementSummary {
  readonly lines: readonly CommissionLine[];
}

/**
 * Admin statements (reads: agents.agent.view; writes: agents.statement.settle, protected, audited):
 * - `GET /agents/admin/statements?status&agentId&period&cursor&limit` -> Page<StatementSummary>
 * - `GET /agents/admin/statements/:statementId` -> StatementDetail
 * - `POST /agents/admin/statements/close { period: 'YYYY-MM' }` -> `{ created: number }`; the
 *   period must have ended; closing again only adds statements for lines that arrived since.
 * - `POST /agents/admin/statements/:statementId/approve {}` -> StatementSummary (accrued -> approved)
 * - `POST /agents/admin/statements/:statementId/mark-paid { paymentReference }` -> StatementSummary
 *   (approved -> paid; the money moves outside Drive until payouts takes agents). 409
 *   agents.statement-state.
 */
export interface ClosePeriodRequest {
  readonly period: string;
}
export interface MarkPaidRequest {
  readonly paymentReference: string;
}

// ---------------------------------------------------------------------------------------------
// agent self (key agents.me.view)

/** `GET /agents/me` 200; 404 agents.not-joined (the account has no agent: redeem a code). */
export interface MyAgent {
  readonly agentId: string;
  readonly status: AgentStatus;
  readonly rateBps: number;
  /** A change already set for the future, if any. */
  readonly nextRate: { readonly rateBps: number; readonly effectiveFrom: string } | null;
  readonly referredShops: number;
  readonly accruedThisMonth: Money;
  readonly joinedAt: string;
}

/** `GET /agents/me/shops?active` -> `{ items: Referral[] }` (all of them; an agent has few). */

/**
 * `GET /agents/me/earnings?from=YYYY-MM&to=YYYY-MM` (at most 24 months) ->
 * `{ periods: EarningsPeriod[] }`, oldest first, one per month, zeros included.
 */
export interface EarningsPeriod {
  readonly period: string;
  readonly netSales: Money;
  readonly commission: Money;
  readonly lineCount: number;
}

/**
 * `GET /agents/me/statements?cursor&limit` -> Page<StatementSummary>;
 * `GET /agents/me/statements/:statementId` -> StatementDetail (own only, else 404).
 * `GET /agents/me/lines?statementId|unbilled&cursor&limit` -> Page<CommissionLine>.
 */

// ---------------------------------------------------------------------------------------------
// conversation (admin: agents.conversation.reply; agent: agents.me.converse)

export interface ConversationThread {
  readonly threadId: string;
  readonly agentId: string;
  /** A thread about one shop, or null for the agent's general thread. */
  readonly shopId: string | null;
  readonly subject: string;
  readonly lastMessageAt: string;
  readonly openFlags: number;
  /** Messages the reader has not read (by the reader's side: admins share one marker). */
  readonly unread: number;
}

export interface ConversationMessage {
  readonly messageId: string;
  readonly threadId: string;
  readonly author: 'agent' | 'admin';
  /** The admin's account id for an admin message; the agent's account id otherwise. */
  readonly authorAccountId: string;
  readonly body: string;
  readonly createdAt: string;
}

export interface IssueFlag {
  readonly flagId: string;
  readonly threadId: string;
  readonly agentId: string;
  readonly title: string;
  readonly status: FlagStatus;
  readonly raisedBy: 'agent' | 'admin';
  readonly raisedAt: string;
  readonly assigneeAccountId: string | null;
  /** The admin's note when resolving it; the agent sees it too. */
  readonly resolutionNote: string | null;
  readonly updatedAt: string;
}

/**
 * Admin conversation routes (key agents.conversation.reply):
 * - `GET /agents/admin/threads?agentId&flag=open&cursor&limit` -> Page<ConversationThread>, by
 *   last message, newest first; `flag=open` keeps threads with an open or acknowledged flag.
 * - `POST /agents/admin/agents/:agentId/threads { subject, shopId?, body }` 201 ->
 *   ConversationThread (subject 1..200, body 1..4000 characters of plain text: no control,
 *   bidi or zero-width characters; render it as text, never as markup); 404
 *   agents.agent-not-found.
 * - `GET /agents/admin/threads/:threadId` -> {@link ThreadDetail}; 404 agents.thread-not-found.
 * - `GET /agents/admin/threads/:threadId/messages?after&limit` -> Page<ConversationMessage>,
 *   oldest first, after the message id `after` (`nextCursor` is the `after` of the next page);
 *   reading the last page marks the thread read for the admins.
 * - `POST /agents/admin/threads/:threadId/messages { body }` 201 -> ConversationMessage.
 * - `GET /agents/admin/flags?status=open,acknowledged&assignee&cursor&limit` -> Page<IssueFlag>.
 * - `POST /agents/admin/threads/:threadId/flags { title }` 201 -> IssueFlag.
 * - `POST /agents/admin/flags/:flagId/acknowledge { assigneeAccountId? }` -> IssueFlag: the
 *   calling admin takes it on (`assigneeAccountId`, if sent, must be the caller's own account,
 *   else 400); open only, 409 agents.flag-state; 404 agents.flag-not-found.
 * - `POST /agents/admin/flags/:flagId/resolve { note? }` -> IssueFlag (note 1..1000; 409
 *   agents.flag-state when already resolved).
 * Agent routes (key agents.me.converse), scoped to the agent's own threads (another agent's
 * thread answers 404); a suspended agent gets 403 agents.suspended:
 * - `GET /agents/me/threads?flag&cursor&limit`, `POST /agents/me/threads { subject, shopId?, body }`
 *   (`shopId` must be a shop the agent referred, now or before), `GET /agents/me/threads/:threadId`,
 *   `GET|POST /agents/me/threads/:threadId/messages`, `POST /agents/me/threads/:threadId/flags`,
 *   `GET /agents/me/flags?status&cursor&limit`. An agent raises flags; only admins acknowledge or
 *   resolve them.
 * No push stream yet: poll `messages?after=<last id>` and the thread list's `unread`.
 */
export interface ThreadDetail {
  readonly thread: ConversationThread;
  readonly flags: readonly IssueFlag[];
}

export interface StartThreadRequest {
  readonly subject: string;
  readonly shopId?: string;
  readonly body: string;
}
