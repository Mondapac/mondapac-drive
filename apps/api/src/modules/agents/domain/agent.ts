import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

export const AGENT_STATUSES = ['active', 'suspended'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** An agent (marketer): an identity account of the `agent` population that joined with a code. */
export interface Agent {
  readonly id: Id<'Agent'>;
  readonly accountId: string;
  readonly status: AgentStatus;
  readonly codeId: Id<'VerificationCode'>;
  readonly joinedAt: Temporal.Instant;
  readonly statusChangedAt: Temporal.Instant;
  readonly version: number;
}

/** Suspends or reinstates; the other move from the same state is `agents.agent-state`. */
export function changeStatus(agent: Agent, to: AgentStatus, now: Temporal.Instant): Agent {
  if (agent.status === to) {
    throw new AgentsDomainError('agents.agent-state', `The agent is already ${to}`);
  }
  return { ...agent, status: to, statusChangedAt: now, version: agent.version + 1 };
}
