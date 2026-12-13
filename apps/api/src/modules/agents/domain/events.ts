import { defineEvent, eventField } from '@mondapac-drive/shared-kernel';
import { AGENT_STATUSES } from './agent';
import { REFERRAL_END_REASONS } from './referral';

// The facts the agent hub publishes through its outbox. Payloads hold ids, codes and a rate:
// never an amount, a name, an address, a phone or a courier id.

/** A person joined as an agent with a verification code. */
export const agentJoined = defineEvent({
  type: 'agents.agent-joined.v1',
  aggregateType: 'agent',
  payload: { agentId: eventField.id(), accountId: eventField.id(), codeId: eventField.id() },
});

/** An admin suspended or reinstated an agent. */
export const agentStatusChanged = defineEvent({
  type: 'agents.agent-status-changed.v1',
  aggregateType: 'agent',
  payload: { agentId: eventField.id(), status: eventField.enumOf(AGENT_STATUSES) },
});

/** An agent's commission rate changes from `effectiveFrom` (one event per rate change). */
export const rateSet = defineEvent({
  type: 'agents.rate-set.v1',
  aggregateType: 'agent-rate',
  payload: {
    rateId: eventField.id(),
    agentId: eventField.id(),
    rateBps: eventField.integer(),
    effectiveFrom: eventField.instant(),
  },
});

/** A driver's referral to an agent started. The courier id stays in the module's own tables. */
export const referralStarted = defineEvent({
  type: 'agents.referral-started.v1',
  aggregateType: 'referral',
  payload: { referralId: eventField.id(), agentId: eventField.id() },
});

/** A driver's referral ended, by an admin or because it was reassigned to another agent. */
export const referralEnded = defineEvent({
  type: 'agents.referral-ended.v1',
  aggregateType: 'referral',
  payload: {
    referralId: eventField.id(),
    agentId: eventField.id(),
    reason: eventField.enumOf(REFERRAL_END_REASONS),
  },
});

/**
 * A recruited driver made the qualifying delivery: the agent's commission window opened.
 */
export const driverQualified = defineEvent({
  type: 'agents.driver-qualified.v1',
  aggregateType: 'referral',
  payload: {
    referralId: eventField.id(),
    agentId: eventField.id(),
    commissionEndsAt: eventField.instant(),
  },
});

/** An admin approved an agent's statement: it is owed, and its Stripe transfer is tried. */
export const statementApproved = defineEvent({
  type: 'agents.statement-approved.v1',
  aggregateType: 'statement',
  payload: { statementId: eventField.id(), agentId: eventField.id() },
});

/** An approved statement was paid by a Stripe Connect transfer to the agent. */
export const statementPaid = defineEvent({
  type: 'agents.statement-paid.v1',
  aggregateType: 'statement',
  payload: { statementId: eventField.id(), agentId: eventField.id() },
});

export const AGENTS_EVENTS = [
  agentJoined,
  agentStatusChanged,
  rateSet,
  referralStarted,
  referralEnded,
  driverQualified,
  statementApproved,
  statementPaid,
] as const;
