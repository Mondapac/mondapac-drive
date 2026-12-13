import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

export const REFERRAL_END_REASONS = ['ended', 'reassigned'] as const;
export type ReferralEndReason = (typeof REFERRAL_END_REASONS)[number];

/** How a driver came to an agent: the driver typed the agent's code, or an admin linked them. */
export const REFERRAL_SOURCES = ['code', 'admin'] as const;
export type ReferralSource = (typeof REFERRAL_SOURCES)[number];

/**
 * Where a recruited driver stands: counting deliveries toward the qualifying number, earning
 * the agent commission inside the window, finished (window over), or ended by an admin.
 */
export type ReferralStatus = 'counting' | 'earning' | 'finished' | 'ended';

/** The Market's rules of a driver referral (`agents` section) as counting needs them. */
export interface ReferralRules {
  /** How long commission accrues after qualifying, in calendar months of the Market's zone. */
  readonly commissionMonths: number;
  readonly timeZone: string;
}

/**
 * A driver (a courier, by identity account id) an agent recruited, from `startsAt` until it
 * ends. A driver is referred at most once: a later agent only takes over by reassignment, which
 * carries the count, the qualification and the window over.
 */
export interface Referral {
  readonly id: Id<'Referral'>;
  readonly agentId: Id<'Agent'>;
  readonly courierId: string;
  readonly source: ReferralSource;
  readonly startsAt: Temporal.Instant;
  /** Paid deliveries of the driver counted while referred (contractors only). */
  readonly deliveries: number;
  /**
   * The delivery that reaches this count qualifies the driver (it earns nothing itself): the
   * Market's `agents.qualifyingDeliveries` when the referral started, kept so a later change of
   * the setting never moves a driver's goal.
   */
  readonly qualifyingDeliveries: number;
  readonly qualifiedAt: Temporal.Instant | null;
  readonly commissionEndsAt: Temporal.Instant | null;
  /** The admin who linked it, or the courier itself for a code. */
  readonly createdByAccountId: string;
  readonly createdAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly endReason: ReferralEndReason | null;
  readonly endedByAccountId: string | null;
  readonly version: number;
}

const COURIER_ID = /^[A-Za-z0-9._:-]{1,64}$/;

/** A courier's identity account id: 1 to 64 letters, digits or `._:-`. */
export function parseCourierId(value: unknown, path = 'courierId'): string {
  if (typeof value === 'string' && COURIER_ID.test(value)) return value;
  throw new AgentsDomainError('validation.failed', `${path} must be a courier id`);
}

/** Whether the referral covers `instant`: started, and not yet ended then. */
export function coversInstant(referral: Referral, instant: Temporal.Instant): boolean {
  return (
    Temporal.Instant.compare(referral.startsAt, instant) <= 0 &&
    (referral.endedAt === null || Temporal.Instant.compare(instant, referral.endedAt) < 0)
  );
}

/** The referral of a driver that covers `instant`, if any (they never overlap). */
export function referralAt(
  referrals: readonly Referral[],
  instant: Temporal.Instant,
): Referral | null {
  return referrals.find((referral) => coversInstant(referral, instant)) ?? null;
}

/** A referral as screens show it: with its status at the time it was read. */
export type ReferralView = Referral & { readonly status: ReferralStatus };

export function viewOf(referral: Referral, now: Temporal.Instant): ReferralView {
  return { ...referral, status: referralStatus(referral, now) };
}

/** The status of a referral at `now`. */
export function referralStatus(referral: Referral, now: Temporal.Instant): ReferralStatus {
  if (referral.endedAt !== null) return 'ended';
  if (referral.qualifiedAt === null || referral.commissionEndsAt === null) return 'counting';
  return Temporal.Instant.compare(now, referral.commissionEndsAt) < 0 ? 'earning' : 'finished';
}

/** What counting one paid delivery did to a referral. */
export interface CountedDelivery {
  readonly referral: Referral;
  /** The delivery earns the agent commission: after qualifying and inside the window. */
  readonly earns: boolean;
}

/**
 * Counts one paid delivery of the referred driver, made at `occurredAt` (covered by the
 * referral). Before qualifying, it adds to the count; the delivery that reaches the referral's
 * `qualifyingDeliveries` qualifies the driver at its own instant and opens the window of
 * `commissionMonths` (it earns nothing itself). After qualifying, a delivery earns when it is
 * inside the window. Counting is once per delivery; the caller stores each delivery once.
 */
export function countDelivery(
  referral: Referral,
  occurredAt: Temporal.Instant,
  rules: ReferralRules,
): CountedDelivery {
  const deliveries = referral.deliveries + 1;
  if (referral.qualifiedAt === null || referral.commissionEndsAt === null) {
    if (deliveries < referral.qualifyingDeliveries) {
      return {
        referral: { ...referral, deliveries, version: referral.version + 1 },
        earns: false,
      };
    }
    const commissionEndsAt = occurredAt
      .toZonedDateTimeISO(rules.timeZone)
      .add({ months: rules.commissionMonths })
      .toInstant();
    return {
      referral: {
        ...referral,
        deliveries,
        qualifiedAt: occurredAt,
        commissionEndsAt,
        version: referral.version + 1,
      },
      earns: false,
    };
  }
  const earns =
    Temporal.Instant.compare(referral.qualifiedAt, occurredAt) < 0 &&
    Temporal.Instant.compare(occurredAt, referral.commissionEndsAt) < 0;
  return { referral: { ...referral, deliveries, version: referral.version + 1 }, earns };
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
  // A referral that starts in the future ends at its own start: it never covered a delivery.
  const endedAt = Temporal.Instant.compare(now, referral.startsAt) < 0 ? referral.startsAt : now;
  return {
    ...referral,
    endedAt,
    endReason: reason,
    endedByAccountId: byAccountId,
    version: referral.version + 1,
  };
}
