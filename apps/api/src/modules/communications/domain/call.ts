import type { Id, Temporal } from '@mondapac-drive/shared-kernel';

// One masked call. A courier asks for a one-time code, rings the pool number and types it; the
// recipient ringing the pool number back is logged as a callback.

export type CallDirection = 'courier-to-recipient' | 'recipient-callback';
export type CallStatus =
  'requested' | 'connected' | 'completed' | 'missed' | 'failed' | 'forwarded' | 'expired';

export interface Call {
  readonly id: Id<'Call'>;
  readonly deliveryId: string;
  readonly courierId: string | null;
  readonly direction: CallDirection;
  readonly status: CallStatus;
  readonly requestedAt: Temporal.Instant;
  readonly endedAt: Temporal.Instant | null;
  readonly durationSeconds: number | null;
  readonly poolNumber: string;
  readonly codeHash: string | null;
  readonly codeExpiresAt: Temporal.Instant | null;
  readonly codeUsedAt: Temporal.Instant | null;
  /** The provider's id of the phone call (Twilio CallSid): a repeated webhook changes nothing. */
  readonly providerCallId: string | null;
}

export const CODE_DIGITS = 6;
export const MAX_CODE_TRIES = 3;
/** The window of `masking.wrongCodesPerMinute`. */
export const WRONG_CODE_WINDOW_SECONDS = 60;

/** A provider's call or message id, or null for anything else. */
export function providerId(value: string | undefined): string | null {
  return value !== undefined && /^[A-Za-z0-9]{1,64}$/.test(value) ? value : null;
}

/** A code works once, on the number it was issued for, until it expires. */
export function codeUsable(call: Call, poolNumber: string, now: Temporal.Instant): boolean {
  return (
    call.codeHash !== null &&
    call.codeUsedAt === null &&
    call.codeExpiresAt !== null &&
    call.poolNumber === poolNumber &&
    now.epochNanoseconds < call.codeExpiresAt.epochNanoseconds
  );
}

/** The status as read now: a code never used reads as expired once its time passed. */
export function statusAt(call: Call, now: Temporal.Instant): CallStatus {
  return call.status === 'requested' &&
    call.codeExpiresAt !== null &&
    now.epochNanoseconds >= call.codeExpiresAt.epochNanoseconds
    ? 'expired'
    : call.status;
}

/** The outcome of the second leg, from the provider's `DialCallStatus`. */
export function outcomeOf(dialStatus: string): 'completed' | 'missed' | 'failed' {
  if (dialStatus === 'completed' || dialStatus === 'answered') return 'completed';
  if (dialStatus === 'busy' || dialStatus === 'no-answer') return 'missed';
  return 'failed';
}
