import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

export const REFERRAL_END_REASONS = ['ended', 'reassigned'] as const;
export type ReferralEndReason = (typeof REFERRAL_END_REASONS)[number];

/** A shop (a marketplace seller) an agent referred, from `startsAt` until it ends. */
export interface Referral {
  readonly id: Id<'Referral'>;
  readonly agentId: Id<'Agent'>;
  readonly shopId: string;
  readonly startsAt: Temporal.Instant;
  readonly createdByAccountId: string;
  readonly createdAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly endReason: ReferralEndReason | null;
  readonly endedByAccountId: string | null;
  readonly version: number;
}

const SHOP_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** A marketplace seller id: 1 to 64 letters, digits or `._:-`. */
export function parseShopId(value: unknown, path = 'shopId'): string {
  if (typeof value === 'string' && SHOP_ID.test(value)) return value;
  throw new AgentsDomainError('validation.failed', `${path} must be a marketplace seller id`);
}

/** Whether the referral covers `instant`: started, and not yet ended then. */
export function coversInstant(referral: Referral, instant: Temporal.Instant): boolean {
  return (
    Temporal.Instant.compare(referral.startsAt, instant) <= 0 &&
    (referral.endedAt === null || Temporal.Instant.compare(instant, referral.endedAt) < 0)
  );
}

/** The referral of `shopId` that covers `instant`, if any (they never overlap). */
export function referralAt(
  referrals: readonly Referral[],
  instant: Temporal.Instant,
): Referral | null {
  return referrals.find((referral) => coversInstant(referral, instant)) ?? null;
}

/** Ends an active referral now (an admin's end, or the first half of a reassignment). */
export function endReferral(
  referral: Referral,
  reason: ReferralEndReason,
  byAccountId: string,
  now: Temporal.Instant,
): Referral {
  if (referral.endedAt !== null) {
    throw new AgentsDomainError('agents.referral-ended', 'The referral has already ended');
  }
  // A referral that starts in the future ends at its own start: it never covered a sale.
  const endedAt = Temporal.Instant.compare(now, referral.startsAt) < 0 ? referral.startsAt : now;
  return {
    ...referral,
    endedAt,
    endReason: reason,
    endedByAccountId: byAccountId,
    version: referral.version + 1,
  };
}
