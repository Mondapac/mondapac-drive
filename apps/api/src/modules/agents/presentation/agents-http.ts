import { HttpException } from '@nestjs/common';
import {
  parseId,
  type Id,
  type Money,
  type Result,
  type Temporal,
} from '@mondapac-drive/shared-kernel';
import { z, ZodError } from 'zod';
import type { AgentDetail, AgentOverview } from '../application/use-cases/agents-admin.use-case';
import type { ThreadDetail, ThreadView } from '../application/use-cases/conversation.use-case';
import type { StatementWithLines } from '../application/use-cases/statements.use-case';
import type * as Wire from '../contracts/http';
import { payoutAccountStatus } from '../domain/agent';
import { statusOf, type VerificationCode } from '../domain/codes';
import type { CommissionLine } from '../domain/commission';
import type { Flag, Message } from '../domain/conversation';
import type { RateChange } from '../domain/rates';
import type { ReferralView } from '../domain/referral';
import type { Statement } from '../domain/statement';

/** The status of each refusal; any other code is a broken domain rule (422). */
const STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'password.rejected': 400,
  'access.unauthenticated': 401,
  'access.denied': 403,
  'agents.suspended': 403,
  'agents.agent-not-found': 404,
  'agents.code-not-found': 404,
  'agents.referral-not-found': 404,
  'agents.statement-not-found': 404,
  'agents.thread-not-found': 404,
  'agents.flag-not-found': 404,
  'agents.not-joined': 404,
  'agents.conflict': 409,
  'agents.agent-state': 409,
  'agents.code-state': 409,
  'agents.referral-ended': 409,
  'agents.statement-state': 409,
  'agents.flag-state': 409,
  'agents.courier-already-referred': 409,
  'agents.courier-has-deliveries': 409,
  'agents.already-joined': 409,
  'agents.join-email-taken': 409,
  'agents.period-open': 409,
  'agents.code-rejected': 422,
  'agents.referral-code-rejected': 422,
  'request.throttled': 429,
  'agents.payout-provider': 502,
  'agents.payouts-disabled': 503,
  'agents.too-many-lines': 422,
  'access.unavailable': 503,
});

interface Refusal {
  readonly code: string;
  readonly message?: string;
  readonly [detail: string]: unknown;
}

export function fail(status: number, code: string, details?: object): HttpException {
  return new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);
}

/** Parses a body or query with zod; a refusal names the fields and issues, never the values. */
export function parsed<T>(parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ZodError) {
      throw fail(400, 'validation.failed', {
        fields: error.issues
          .slice(0, 10)
          .map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      });
    }
    throw error;
  }
}

/** The value, or the refusal as its HTTP status with the code and its details (never values). */
export function answer<T>(result: Result<T, Refusal>): T {
  if (result.ok) return result.value;
  const { code, ...details } = result.error;
  throw fail(STATUS[code] ?? 422, code, Object.keys(details).length > 0 ? details : undefined);
}

/** A path id, or 404 with the resource's not-found code (a malformed id names nothing). */
export function pathId<B extends string>(value: string, code: string): Id<B> {
  const parsed = parseId(value);
  if (!parsed.ok) throw fail(404, code);
  return parsed.value as Id<B>;
}

// ---------------------------------------------------------------------------------------------
// queries and bodies: the shape only; the use cases check the values.

const limit = z.coerce.number().int().min(1).max(100).optional();
const cursor = z.string().max(64).optional();
const flag = z
  .enum(['true', 'false'])
  .transform((text) => text === 'true')
  .optional();

export const pageQuery = z.strictObject({ cursor, limit });
export const agentsQuery = z.strictObject({ status: z.string().max(20).optional(), cursor, limit });
export const codesQuery = agentsQuery;
export const referralsQuery = z.strictObject({
  agentId: z.string().max(64).optional(),
  courierId: z.string().max(64).optional(),
  active: flag,
  cursor,
  limit,
});
export const statementsQuery = z.strictObject({
  agentId: z.string().max(64).optional(),
  status: z.string().max(20).optional(),
  period: z.string().max(7).optional(),
  cursor,
  limit,
});
export const myDriversQuery = z.strictObject({ active: flag });
export const earningsQuery = z.strictObject({ from: z.string().max(7), to: z.string().max(7) });
export const myLinesQuery = z.strictObject({
  statementId: z.string().max(64).optional(),
  unbilled: flag,
  cursor,
  limit,
});

const text = (max: number) => z.string().max(max);

export const joinBody = z.strictObject({
  code: text(40),
  email: text(320),
  phone: text(20).optional(),
  displayName: text(200),
  password: text(1024),
});
export const redeemBody = z.strictObject({ code: text(40), phone: text(20).optional() });
export const setRateBody = z.strictObject({
  rateBps: z.number(),
  effectiveFrom: text(40).optional(),
});
/** `reason` is accepted for the panel's sake and not stored: the audit row records who and when. */
export const statusBody = z.strictObject({ reason: text(500).optional() });
export const issueCodeBody = z.strictObject({
  email: text(320).optional(),
  phone: text(20).optional(),
  expiresInHours: z.number().optional(),
  rateBps: z.number().optional(),
});
export const createReferralBody = z.strictObject({ courierId: text(64) });
export const linkReferralBody = z.strictObject({ code: text(32) });
export const reassignBody = z.strictObject({ agentId: text(64), reason: text(500).optional() });
export const endReferralBody = statusBody;
export const closePeriodBody = z.strictObject({ period: text(7) });
export const approveBody = z.strictObject({});
export const payBody = approveBody;
export const emptyBody = approveBody;
export const threadsQuery = z.strictObject({
  agentId: z.string().max(64).optional(),
  flag: z.literal('open').optional(),
  cursor,
  limit,
});
export const myThreadsQuery = z.strictObject({ flag: z.literal('open').optional(), cursor, limit });
export const messagesQuery = z.strictObject({ after: z.string().max(64).optional(), limit });
export const flagsQuery = z.strictObject({
  status: z.string().max(40).optional(),
  assignee: z.string().max(64).optional(),
  cursor,
  limit,
});
export const myFlagsQuery = z.strictObject({
  status: z.string().max(40).optional(),
  cursor,
  limit,
});
export const startThreadBody = z.strictObject({
  subject: z.string().max(1000),
  courierId: text(64).optional(),
  body: z.string().max(20_000),
});
export const messageBody = z.strictObject({ body: z.string().max(20_000) });
export const flagBody = z.strictObject({ title: z.string().max(1000) });
export const acknowledgeBody = z.strictObject({ assigneeAccountId: text(64).optional() });
export const resolveBody = z.strictObject({ note: z.string().max(5000).optional() });

// ---------------------------------------------------------------------------------------------
// wire shapes (contracts/http.ts)

const instant = (value: Temporal.Instant): string => value.toString();
const instantOrNull = (value: Temporal.Instant | null): string | null =>
  value === null ? null : value.toString();

/** Money on the wire: minor units as decimal text. */
export const moneyBody = (value: Money): Wire.Money => ({
  amount: value.amount.toString(),
  currency: value.currency,
});

export const rateBody = (rate: RateChange): Wire.RateChange => ({
  rateBps: rate.rateBps,
  effectiveFrom: instant(rate.effectiveFrom),
  setAt: instant(rate.setAt),
  setBy: rate.setByAccountId,
});

export const summaryBody = (overview: AgentOverview): Wire.AgentSummary => ({
  agentId: overview.agent.id,
  accountId: overview.agent.accountId,
  displayName: overview.displayName,
  email: overview.email,
  status: overview.agent.status,
  rateBps: overview.rateBps,
  referredDrivers: overview.referredDrivers,
  referralCode: overview.agent.referralCode,
  payoutAccount: payoutAccountStatus(overview.agent),
  accruedThisMonth: moneyBody(overview.accruedThisMonth),
  joinedAt: instant(overview.agent.joinedAt),
});

export const detailBody = (detail: AgentDetail): Wire.AgentDetail => ({
  ...summaryBody(detail),
  rateHistory: detail.history.map(rateBody),
  referrals: detail.referrals.map(referralBody),
  statements: detail.statements.map(statementBody),
});

export const myAgentBody = (overview: AgentOverview): Wire.MyAgent => ({
  agentId: overview.agent.id,
  status: overview.agent.status,
  rateBps: overview.rateBps,
  nextRate:
    overview.nextRate === null
      ? null
      : {
          rateBps: overview.nextRate.rateBps,
          effectiveFrom: instant(overview.nextRate.effectiveFrom),
        },
  referredDrivers: overview.referredDrivers,
  accruedThisMonth: moneyBody(overview.accruedThisMonth),
  joinedAt: instant(overview.agent.joinedAt),
  referralCode: overview.agent.referralCode,
  payoutAccount: payoutAccountStatus(overview.agent),
});

/** A code for admins: never its hash, the contact's hash or the reservation. */
export const codeBody = (code: VerificationCode, now: Temporal.Instant): Wire.CodeSummary => ({
  codeId: code.id,
  contactKind: code.contactKind,
  contactHint: code.contactHint,
  rateBps: code.rateBps,
  status: statusOf(code, now),
  issuedAt: instant(code.issuedAt),
  issuedBy: code.issuedByAccountId,
  expiresAt: instant(code.expiresAt),
  redeemedAt: instantOrNull(code.redeemedAt),
  agentId: code.agentId,
});

export const referralBody = (referral: ReferralView): Wire.Referral => ({
  referralId: referral.id,
  agentId: referral.agentId,
  courierId: referral.courierId,
  source: referral.source,
  startsAt: instant(referral.startsAt),
  deliveries: referral.deliveries,
  qualifyingDeliveries: referral.qualifyingDeliveries,
  qualifiedAt: instantOrNull(referral.qualifiedAt),
  commissionEndsAt: instantOrNull(referral.commissionEndsAt),
  status: referral.status,
  endedAt: instantOrNull(referral.endedAt),
  endReason: referral.endReason,
});

export const lineBody = (line: CommissionLine): Wire.CommissionLine => ({
  lineId: line.id,
  deliveryId: line.deliveryId,
  courierId: line.courierId,
  driverEarning: moneyBody(line.driverEarning),
  rateBps: line.rateBps,
  commission: moneyBody(line.commission),
  occurredAt: instant(line.occurredAt),
  statementId: line.statementId,
});

export const statementBody = (statement: Statement): Wire.StatementSummary => ({
  statementId: statement.id,
  agentId: statement.agentId,
  period: statement.period,
  total: moneyBody(statement.total),
  lineCount: statement.lineCount,
  status: statement.status,
  createdAt: instant(statement.createdAt),
  approvedAt: instantOrNull(statement.approvedAt),
  approvedBy: statement.approvedByAccountId,
  paidAt: instantOrNull(statement.paidAt),
  paymentReference: statement.paymentReference,
  payoutError: statement.payoutError,
});

export const statementDetailBody = (found: StatementWithLines): Wire.StatementDetail => ({
  ...statementBody(found.statement),
  lines: found.lines.map(lineBody),
});

export const threadBody = (view: ThreadView): Wire.ConversationThread => ({
  threadId: view.thread.id,
  agentId: view.thread.agentId,
  courierId: view.thread.courierId,
  subject: view.thread.subject,
  lastMessageAt: instant(view.thread.lastMessageAt),
  openFlags: view.thread.openFlags,
  unread: view.unread,
});

export const messageWire = (message: Message): Wire.ConversationMessage => ({
  messageId: message.id,
  threadId: message.threadId,
  author: message.author,
  authorAccountId: message.authorAccountId,
  body: message.body,
  createdAt: instant(message.createdAt),
});

export const flagWire = (flag: Flag): Wire.IssueFlag => ({
  flagId: flag.id,
  threadId: flag.threadId,
  agentId: flag.agentId,
  title: flag.title,
  status: flag.status,
  raisedBy: flag.raisedBy,
  raisedAt: instant(flag.raisedAt),
  assigneeAccountId: flag.assigneeAccountId,
  resolutionNote: flag.resolutionNote,
  updatedAt: instant(flag.updatedAt),
});

export const threadDetailBody = (detail: ThreadDetail): Wire.ThreadDetail => ({
  thread: threadBody(detail),
  flags: detail.flags.map(flagWire),
});

export function pageBody<T, W>(
  page: { readonly items: readonly T[]; readonly nextCursor: string | null },
  view: (item: T) => W,
): Wire.Page<W> {
  return { items: page.items.map(view), nextCursor: page.nextCursor };
}

/** Drops the keys whose value is undefined (zod leaves them absent; the use cases read `?:`). */
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}
