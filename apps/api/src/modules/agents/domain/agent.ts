import type { Id, Temporal } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

export const AGENT_STATUSES = ['active', 'suspended'] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** The agent's Stripe Connect account as the hub knows it. */
export type PayoutAccountStatus = 'none' | 'pending' | 'ready';

/**
 * An agent: an identity account of the `agent` population that joined with a verification code
 * and recruits drivers. Drivers link to it by typing its `referralCode` in the courier app.
 */
export interface Agent {
  readonly id: Id<'Agent'>;
  readonly accountId: string;
  readonly status: AgentStatus;
  readonly codeId: Id<'VerificationCode'>;
  readonly referralCode: string;
  /** The Stripe Connect account commission is paid to, once opened. */
  readonly payoutAccountId: string | null;
  /** Stripe said the account can receive transfers (payouts enabled), last time it was read. */
  readonly payoutReady: boolean;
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

/** The payout account's status as screens show it. */
export function payoutAccountStatus(agent: Agent): PayoutAccountStatus {
  if (agent.payoutAccountId === null) return 'none';
  return agent.payoutReady ? 'ready' : 'pending';
}

/**
 * The referral-code alphabet: digits and upper-case letters without 0, 1, I, L and O, which
 * people mistake for each other when reading a code aloud. 8 characters carry about 39 bits:
 * the code is shared openly, so it is an address, not a secret.
 */
export const REFERRAL_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REFERRAL_CODE_LENGTH = 8;

/**
 * A referral code from random bytes, by rejection sampling so every character is equally
 * likely: bytes of 248 and above are skipped. Null when the bytes ran out first (ask for more).
 */
export function referralCodeFrom(random: Uint8Array): string | null {
  const size = REFERRAL_CODE_ALPHABET.length;
  const limit = 256 - (256 % size);
  let code = '';
  for (const byte of random) {
    if (byte >= limit) continue;
    code += REFERRAL_CODE_ALPHABET[byte % size]!;
    if (code.length === REFERRAL_CODE_LENGTH) return code;
  }
  return null;
}

/** A referral code as a driver typed it, upper-cased without spaces or dashes; null if malformed. */
export function canonicalReferralCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 32) return null;
  const compact = typed.toUpperCase().replace(/[\s-]/g, '');
  if (compact.length !== REFERRAL_CODE_LENGTH) return null;
  for (const char of compact) if (!REFERRAL_CODE_ALPHABET.includes(char)) return null;
  return compact;
}
