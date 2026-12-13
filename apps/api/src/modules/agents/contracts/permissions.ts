import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of the agent (marketer) hub. An agent acts through the agent system
// role, which holds every `agent`-scope key. Operators act through platform roles; every key that
// moves or attributes money, or lets a new agent in, is protected: only the Platform
// Administrator, or a custom role it grants, holds it.

/** See agents, their rates, recruited drivers, statements and conversations. */
export const AGENT_VIEW = definePermission('agents', {
  key: 'agents.agent.view',
  scope: 'platform',
  protected: false,
});

/** Suspend or reinstate an agent. */
export const AGENT_MANAGE = definePermission('agents', {
  key: 'agents.agent.manage',
  scope: 'platform',
  protected: false,
});

/** Set an agent's commission rate from a future instant. */
export const RATE_SET = definePermission('agents', {
  key: 'agents.rate.set',
  scope: 'platform',
  protected: true,
});

/** Issue, list and revoke the verification codes agents join with (the master admin). */
export const CODES_ISSUE = definePermission('agents', {
  key: 'agents.codes.issue',
  scope: 'platform',
  protected: true,
});

/** Link a driver to an agent, reassign or end the referral. */
export const REFERRAL_MANAGE = definePermission('agents', {
  key: 'agents.referral.manage',
  scope: 'platform',
  protected: true,
});

/** Close a period into statements, approve a statement (which pays it), retry its payment. */
export const STATEMENT_SETTLE = definePermission('agents', {
  key: 'agents.statement.settle',
  scope: 'platform',
  protected: true,
});

/** Read and write agents' conversations and work their issue flags. */
export const CONVERSATION_REPLY = definePermission('agents', {
  key: 'agents.conversation.reply',
  scope: 'platform',
  protected: false,
});

/** An agent: see one's own profile, drivers, earnings and statements; redeem a code; set up payouts. */
export const ME_VIEW = definePermission('agents', {
  key: 'agents.me.view',
  scope: 'agent',
  protected: false,
});

/** An agent: talk with the admins and raise issue flags. */
export const ME_CONVERSE = definePermission('agents', {
  key: 'agents.me.converse',
  scope: 'agent',
  protected: false,
});

/** A courier: link oneself to the agent whose referral code one typed (the courier app). */
export const COURIER_REFER = definePermission('agents', {
  key: 'agents.courier.refer',
  scope: 'courier',
  protected: false,
});

/** Every permission the agents module declares, for its module's registration. */
export const AGENTS_PERMISSIONS = declarePermissions('agents', [
  AGENT_VIEW,
  AGENT_MANAGE,
  RATE_SET,
  CODES_ISSUE,
  REFERRAL_MANAGE,
  COURIER_REFER,
  STATEMENT_SETTLE,
  CONVERSATION_REPLY,
  ME_VIEW,
  ME_CONVERSE,
]);
