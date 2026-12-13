import { auditField, defineAuditAction } from '@mondapac-drive/shared-kernel';
import { AGENT_STATUSES } from './agent';
import { CONTACT_KINDS } from './codes';
import { REFERRAL_END_REASONS, REFERRAL_SOURCES } from './referral';
import { STATEMENT_STATUSES } from './statement';

// What the agent hub audits (platform/audit): who let an agent in, changed what an agent earns
// or linked a driver, and who settled the money. No field holds a name, an address, a
// phone, a courier id or a payment reference.

/** A master admin issued a verification code. Target: the code. */
export const codeIssuedAudit = defineAuditAction({
  action: 'agents.code.issued',
  targetType: 'agents.code',
  actors: ['authenticated'],
  after: {
    contactKind: auditField.enumOf(CONTACT_KINDS),
    rateBps: auditField.optional(auditField.integer()),
    expiresAt: auditField.instant(),
  },
});

/** A master admin revoked an unused code. Target: the code. */
export const codeRevokedAudit = defineAuditAction({
  action: 'agents.code.revoked',
  targetType: 'agents.code',
  actors: ['authenticated'],
  after: { revokedAt: auditField.instant() },
});

/**
 * A code made an agent: at the anonymous join, or when a signed-in agent account redeemed it.
 * Target: the agent. The code is the bound subject of the anonymous row.
 */
export const agentJoinedAudit = defineAuditAction({
  action: 'agents.agent.joined',
  targetType: 'agents.agent',
  actors: ['anonymous', 'authenticated'],
  after: {
    accountId: auditField.id(),
    boundSubjectId: auditField.id(),
    rateBps: auditField.integer(),
  },
});

/** An admin suspended or reinstated an agent. Target: the agent. */
export const agentStatusChangedAudit = defineAuditAction({
  action: 'agents.agent.status-changed',
  targetType: 'agents.agent',
  actors: ['authenticated'],
  before: { status: auditField.enumOf(AGENT_STATUSES) },
  after: { status: auditField.enumOf(AGENT_STATUSES) },
});

/** An admin set an agent's rate from an instant. Target: the agent. */
export const rateSetAudit = defineAuditAction({
  action: 'agents.rate.set',
  targetType: 'agents.agent',
  actors: ['authenticated'],
  before: { rateBps: auditField.optional(auditField.integer()) },
  after: {
    rateId: auditField.id(),
    rateBps: auditField.integer(),
    effectiveFrom: auditField.instant(),
  },
});

/**
 * A driver was linked to an agent: by the driver typing the agent's code (the courier is the
 * actor) or by an admin. Target: the referral.
 */
export const referralStartedAudit = defineAuditAction({
  action: 'agents.referral.started',
  targetType: 'agents.referral',
  actors: ['authenticated'],
  after: {
    agentId: auditField.id(),
    startsAt: auditField.instant(),
    source: auditField.enumOf(REFERRAL_SOURCES),
  },
});

/** An admin ended a referral, or reassigned the driver to another agent. Target: the referral. */
export const referralEndedAudit = defineAuditAction({
  action: 'agents.referral.ended',
  targetType: 'agents.referral',
  actors: ['authenticated'],
  before: { agentId: auditField.id() },
  after: {
    reason: auditField.enumOf(REFERRAL_END_REASONS),
    endedAt: auditField.instant(),
    toReferralId: auditField.optional(auditField.id()),
  },
});

/** A statement was drawn up when an admin closed a period. Target: the statement. */
export const statementCreatedAudit = defineAuditAction({
  action: 'agents.statement.created',
  targetType: 'agents.statement',
  actors: ['authenticated'],
  after: { agentId: auditField.id(), total: auditField.money(), lineCount: auditField.integer() },
});

/** An admin moved a statement on: approved, or paid (by the Stripe transfer the admin started). Target: the statement. */
export const statementSettledAudit = defineAuditAction({
  action: 'agents.statement.settled',
  targetType: 'agents.statement',
  actors: ['authenticated'],
  before: { status: auditField.enumOf(STATEMENT_STATUSES) },
  after: {
    status: auditField.enumOf(STATEMENT_STATUSES),
    agentId: auditField.id(),
    total: auditField.money(),
  },
});

export const AGENTS_AUDIT_ACTIONS = [
  codeIssuedAudit,
  codeRevokedAudit,
  agentJoinedAudit,
  agentStatusChangedAudit,
  rateSetAudit,
  referralStartedAudit,
  referralEndedAudit,
  statementCreatedAudit,
  statementSettledAudit,
] as const;
