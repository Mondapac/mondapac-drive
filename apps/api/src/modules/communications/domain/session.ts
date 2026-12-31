import type { Temporal } from '@mondapac-drive/shared-kernel';

// The masking session of a delivery: how long it stays open after the delivery ends, and which
// pool number it gets. Two running deliveries of one recipient never share a number, so an
// inbound SMS or callback from that recipient names exactly one delivery.

export interface Session {
  readonly deliveryId: string;
  /** Null: no number is free or masking cannot run; calls are relayed by a dispatcher. */
  readonly poolNumber: string | null;
  /** A keyed hash of the recipient's number; the number is never stored. */
  readonly recipientHash: string;
  readonly courierId: string | null;
  readonly closesAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Whether a session (or a conversation) closing at `closesAt` still takes calls and messages. */
export function isOpen(closesAt: Temporal.Instant | null, now: Temporal.Instant): boolean {
  return closesAt === null || now.epochNanoseconds < closesAt.epochNanoseconds;
}

/**
 * When a delivery's conversation closes: null while it runs, `minutesAfterEnd` after it ended,
 * and at once while no courier carries it.
 */
export function closingTime(
  delivery: { readonly courierId: string | null; readonly endedAt: Temporal.Instant | null },
  minutesAfterEnd: number,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (delivery.courierId === null) return delivery.endedAt ?? now;
  return delivery.endedAt === null ? null : delivery.endedAt.add({ minutes: minutesAfterEnd });
}

/**
 * The pool number of a session: the one it has while that stays usable, else the first of the
 * pool that no other open session of the same recipient uses, else none.
 */
export function allocateNumber(
  pool: readonly string[],
  taken: ReadonlySet<string>,
  current: string | null,
): string | null {
  if (current !== null && pool.includes(current) && !taken.has(current)) return current;
  return pool.find((number) => !taken.has(number)) ?? null;
}

/** A recipient number in E.164 form, or null when it cannot be masked. */
export function e164(raw: string): string | null {
  const compact = raw.replace(/[\s-]/g, '');
  return /^\+[1-9][0-9]{6,14}$/.test(compact) ? compact : null;
}

/** Whether the Market calls and texts this number at all (toll-fraud bound, as for SMS). */
export function isDialable(number: string | null, callingCodes: readonly string[]): boolean {
  return number !== null && callingCodes.some((code) => number.startsWith(`+${code}`));
}
