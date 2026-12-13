// The agent hub's wire shapes as the panel reads them: a copy of package 56's
// `apps/api/src/modules/agents/contracts/http.ts` (the panel may not import apps/api). Money is
// minor units as decimal text with an ISO 4217 currency; instants are ISO 8601 in UTC; a day is
// YYYY-MM-DD and a period YYYY-MM, both in the Market's time zone; a rate is basis points.

import type { MoneyBody } from '../ops/types.ts';

export type Money = MoneyBody;

/** The admin permission keys of the hub (contracts/permissions.ts); the API checks each call. */
export const AGENT_PERMISSION = {
  view: 'agents.agent.view',
  manage: 'agents.agent.manage',
  /** Protected keys: the Platform Administrator, or a custom role it grants. */
  rateSet: 'agents.rate.set',
  codesIssue: 'agents.codes.issue',
  referralManage: 'agents.referral.manage',
  statementSettle: 'agents.statement.settle',
  conversationReply: 'agents.conversation.reply',
} as const;

/** Every admin key of the hub, for the nav and the role editor. */
export const AGENT_ADMIN_KEYS: readonly string[] = Object.values(AGENT_PERMISSION);

export const AGENT_STATUSES = ['active', 'suspended'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];
export type CodeStatus = 'issued' | 'redeemed' | 'revoked' | 'expired';
export type StatementStatus = 'accrued' | 'approved' | 'paid';
/** The agent's Stripe Connect account: none yet, onboarding not finished, or able to be paid. */
export type PayoutAccountStatus = 'none' | 'pending' | 'ready';
/** Where a recruited driver stands in the commission window. */
export type ReferralStatus = 'counting' | 'earning' | 'finished' | 'ended';
export type FlagStatus = 'open' | 'acknowledged' | 'resolved';

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface AgentSummary {
  readonly agentId: string;
  readonly accountId: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly status: AgentStatus;
  readonly rateBps: number;
  /** Drivers with an active (not ended) referral now. */
  readonly referredDrivers: number;
  /** The code drivers type in the courier app. */
  readonly referralCode: string;
  readonly payoutAccount: PayoutAccountStatus;
  readonly accruedThisMonth: Money;
  readonly joinedAt: string;
}

export interface RateChange {
  readonly rateBps: number;
  readonly effectiveFrom: string;
  readonly setAt: string;
  readonly setBy: string | null;
}

export interface Referral {
  readonly referralId: string;
  readonly agentId: string;
  /** The driver's identity account id. */
  readonly courierId: string;
  /** `code`: the driver typed the agent's code; `admin`: an admin linked them. */
  readonly source: 'code' | 'admin';
  readonly startsAt: string;
  readonly deliveries: number;
  readonly qualifyingDeliveries: number;
  readonly qualifiedAt: string | null;
  readonly commissionEndsAt: string | null;
  readonly status: ReferralStatus;
  readonly endedAt: string | null;
  readonly endReason: 'ended' | 'reassigned' | null;
}

export interface StatementSummary {
  readonly statementId: string;
  readonly agentId: string;
  /** YYYY-MM. */
  readonly period: string;
  readonly total: Money;
  readonly lineCount: number;
  readonly status: StatementStatus;
  readonly createdAt: string;
  readonly approvedAt: string | null;
  readonly approvedBy: string | null;
  readonly paidAt: string | null;
  readonly paymentReference: string | null;
  /** Why the last payment attempt failed (an error code), else null. */
  readonly payoutError: string | null;
}

export interface CommissionLine {
  readonly lineId: string;
  readonly deliveryId: string;
  readonly courierId: string;
  /** What the driver earned for the delivery, before tax. */
  readonly driverEarning: Money;
  readonly rateBps: number;
  readonly commission: Money;
  readonly occurredAt: string;
  readonly statementId: string | null;
}

export interface StatementDetail extends StatementSummary {
  readonly lines: readonly CommissionLine[];
}

export interface AgentDetail extends AgentSummary {
  /** Oldest first; includes changes that start in the future. */
  readonly rateHistory: readonly RateChange[];
  readonly referrals: readonly Referral[];
  readonly statements: readonly StatementSummary[];
}

export interface CodeSummary {
  readonly codeId: string;
  readonly contactKind: 'email' | 'phone';
  /** A masked hint of the address or phone. */
  readonly contactHint: string;
  readonly rateBps: number | null;
  readonly status: CodeStatus;
  readonly issuedAt: string;
  readonly issuedBy: string;
  readonly expiresAt: string;
  readonly redeemedAt: string | null;
  readonly agentId: string | null;
}

/** Shown once: the API keeps only its hash. */
export interface IssuedCode extends CodeSummary {
  readonly code: string;
}

/** `GET agents/me`; 404 agents.not-joined when the account has no agent yet. */
export interface MyAgent {
  readonly agentId: string;
  readonly status: AgentStatus;
  readonly rateBps: number;
  readonly nextRate: { readonly rateBps: number; readonly effectiveFrom: string } | null;
  readonly referredDrivers: number;
  readonly accruedThisMonth: Money;
  readonly joinedAt: string;
  readonly referralCode: string;
  readonly payoutAccount: PayoutAccountStatus;
}

/** `POST agents/me/payout-account/link`: a one-time Stripe onboarding link. */
export interface PayoutOnboardingLink {
  readonly url: string;
  readonly expiresAt: string;
}

export interface EarningsPeriod {
  /** YYYY-MM. */
  readonly period: string;
  readonly driverEarnings: Money;
  readonly commission: Money;
  readonly lineCount: number;
}

export interface ConversationThread {
  readonly threadId: string;
  readonly agentId: string;
  /** A thread about one recruited driver, or null for the general thread. */
  readonly courierId: string | null;
  readonly subject: string;
  readonly lastMessageAt: string;
  readonly openFlags: number;
  readonly unread: number;
}

export interface ConversationMessage {
  readonly messageId: string;
  readonly threadId: string;
  readonly author: 'agent' | 'admin';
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

/** A UUID in its canonical text form, as the relay accepts it in a path. */
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
