import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { IntegrityDomainError } from './errors';
import type { SignalKind, SignalMode } from './signals';

// The review queue (handoff 99): one open case per courier gathers the live signals about them,
// and only a person closes it, with one of four decisions and a reason. Nothing is decided by
// the system (handoff 89 rule 5): a decision is a human's, audited, and the effects outside this
// module (a message to the courier, a suspension) are fleet's own audited actions the panel
// takes with it.

/** A recorded signal. */
export interface Signal {
  readonly id: Id<'IntegritySignal'>;
  readonly courierId: string;
  readonly kind: SignalKind;
  /** `shadow` signals are only for tuning: they belong to no case. */
  readonly mode: Exclude<SignalMode, 'off'>;
  readonly score: number;
  readonly deliveryId: string | null;
  /** A delivery id, or the keyed hash of a device, an address or the courier. */
  readonly subject: string;
  readonly evidence: Readonly<Record<string, number | string | boolean>>;
  readonly detectedAt: Temporal.Instant;
  readonly caseId: Id<'IntegrityCase'> | null;
}

export const CASE_STATUSES = ['open', 'decided'] as const;
export type CaseStatus = (typeof CASE_STATUSES)[number];

/**
 * What a reviewer decided: `warn` (the courier gets a message), `require-photo` (photo proof of
 * delivery for a while, no PIN), `suspend` (fleet's suspension, with the reason) or `dismiss`
 * (nothing wrong).
 */
export const DECISIONS = ['warn', 'require-photo', 'suspend', 'dismiss'] as const;
export type Decision = (typeof DECISIONS)[number];

export function isDecision(value: unknown): value is Decision {
  return (DECISIONS as readonly unknown[]).includes(value);
}

export interface IntegrityCase {
  readonly id: Id<'IntegrityCase'>;
  readonly courierId: string;
  readonly status: CaseStatus;
  /** The sum of its signals' scores. */
  readonly score: number;
  readonly signalCount: number;
  readonly openedAt: Temporal.Instant;
  readonly lastSignalAt: Temporal.Instant;
  readonly decision: Decision | null;
  readonly reason: string | null;
  readonly decidedBy: string | null;
  readonly decidedAt: Temporal.Instant | null;
  /** Until when the courier must prove deliveries with a photo (decision `require-photo`). */
  readonly photoProofUntil: Temporal.Instant | null;
  readonly version: number;
}

/** A new open case for a courier's first live signal. */
export function openCase(input: {
  readonly id: Id<'IntegrityCase'>;
  readonly courierId: string;
  readonly score: number;
  readonly at: Temporal.Instant;
}): IntegrityCase {
  return Object.freeze({
    id: input.id,
    courierId: input.courierId,
    status: 'open',
    score: input.score,
    signalCount: 1,
    openedAt: input.at,
    lastSignalAt: input.at,
    decision: null,
    reason: null,
    decidedBy: null,
    decidedAt: null,
    photoProofUntil: null,
    version: 1,
  });
}

/** Another live signal in an open case. */
export function addSignal(open: IntegrityCase, score: number, at: Temporal.Instant): IntegrityCase {
  if (open.status !== 'open') {
    throw new IntegrityDomainError('integrity.case-state', 'The case is already decided');
  }
  return Object.freeze({
    ...open,
    score: open.score + score,
    signalCount: open.signalCount + 1,
    lastSignalAt: Temporal.Instant.compare(at, open.lastSignalAt) > 0 ? at : open.lastSignalAt,
    version: open.version + 1,
  });
}

/** Longest reason, in characters. */
export const MAX_REASON = 500;

/** A reason as given: trimmed, 3 to {@link MAX_REASON} characters, no control characters. */
export function reasonOf(value: unknown): string {
  if (typeof value !== 'string') {
    throw new IntegrityDomainError('validation.failed', 'reason must be text');
  }
  const reason = value.trim();
  const length = [...reason].length;
  if (length < 3 || length > MAX_REASON || /[\p{Cc}\p{Cf}]/u.test(reason.replaceAll('\n', ' '))) {
    throw new IntegrityDomainError(
      'validation.failed',
      `reason must be 3 to ${MAX_REASON} characters`,
    );
  }
  return reason;
}

/** A reviewer's decision closes the case. `require-photo` lasts `photoProofDays`. */
export function decide(
  open: IntegrityCase,
  input: {
    readonly decision: Decision;
    readonly reason: string;
    readonly by: string;
    readonly at: Temporal.Instant;
    readonly photoProofDays: number;
  },
): IntegrityCase {
  if (open.status !== 'open') {
    throw new IntegrityDomainError('integrity.case-state', 'The case is already decided');
  }
  return Object.freeze({
    ...open,
    status: 'decided',
    decision: input.decision,
    reason: input.reason,
    decidedBy: input.by,
    decidedAt: input.at,
    photoProofUntil:
      input.decision === 'require-photo'
        ? input.at.add({ hours: 24 * input.photoProofDays })
        : null,
    version: open.version + 1,
  });
}

/** Whether a decided case still asks the courier for photo proof at `now`. */
export function photoProofActive(found: IntegrityCase, now: Temporal.Instant): boolean {
  return found.photoProofUntil !== null && Temporal.Instant.compare(found.photoProofUntil, now) > 0;
}
