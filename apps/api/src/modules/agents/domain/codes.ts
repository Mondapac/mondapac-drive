import { Temporal, type Id } from '@mondapac-drive/shared-kernel';
import { AgentsDomainError } from './errors';

/** How a verification code was bound to its person. */
export const CONTACT_KINDS = ['email', 'phone'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** The stored states of a code; `expired` is read from the clock, never stored. */
export const STORED_CODE_STATUSES = ['issued', 'redeemed', 'revoked'] as const;
export type StoredCodeStatus = (typeof STORED_CODE_STATUSES)[number];
export const CODE_STATUSES = ['issued', 'redeemed', 'revoked', 'expired'] as const;
export type CodeStatus = (typeof CODE_STATUSES)[number];

/** A verification code as stored: its hash, never the code. */
export interface VerificationCode {
  readonly id: Id<'VerificationCode'>;
  readonly codeHash: Uint8Array;
  readonly contactKind: ContactKind;
  readonly contactHash: Uint8Array;
  readonly contactHint: string;
  readonly rateBps: number | null;
  readonly status: StoredCodeStatus;
  readonly issuedByAccountId: string;
  readonly issuedAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
  readonly reservedUntil: Temporal.Instant | null;
  readonly reservationId: string | null;
  readonly redeemedAt: Temporal.Instant | null;
  readonly agentId: Id<'Agent'> | null;
  readonly revokedAt: Temporal.Instant | null;
  readonly revokedByAccountId: string | null;
  readonly version: number;
}

/**
 * The code alphabet: Crockford base32 without the look-alikes I, L, O and U. 12 characters
 * carry 60 bits, shown as `XXXX-XXXX-XXXX`.
 */
export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const CODE_LENGTH = 12;

/** Turns 12 random bytes into a code (each byte's low 5 bits pick a character). */
export function formatCode(random: Uint8Array): string {
  if (random.length !== CODE_LENGTH) throw new TypeError('formatCode: 12 random bytes');
  const chars = [...random].map((byte) => CODE_ALPHABET[byte & 31]!).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/**
 * A code as a person typed it, in its one canonical form: upper case, separators and spaces
 * dropped, the look-alikes read as Crockford reads them (I and L as 1, O as 0). Null when it
 * cannot be a code, so nothing is hashed for garbage.
 */
export function canonicalCode(typed: unknown): string | null {
  if (typeof typed !== 'string' || typed.length > 40) return null;
  const compact = typed
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  if (compact.length !== CODE_LENGTH) return null;
  for (const char of compact) if (!CODE_ALPHABET.includes(char)) return null;
  return compact;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,189}\.[^\s@]{2,63}$/;
const PHONE = /^\+[1-9][0-9]{6,14}$/;

/**
 * The contact a code is bound to, in its canonical form: an email lower-cased and trimmed, or a
 * phone in E.164 (spaces, dashes and brackets dropped). Throws `validation.failed`.
 */
export function canonicalContact(kind: ContactKind, value: unknown, path: string): string {
  if (typeof value === 'string' && value.length <= 254) {
    if (kind === 'email') {
      const email = value.trim().toLowerCase();
      if (EMAIL.test(email)) return email;
    } else {
      const phone = value.replace(/[\s().-]/g, '');
      if (PHONE.test(phone)) return phone;
    }
  }
  throw new AgentsDomainError(
    'validation.failed',
    kind === 'email' ? `${path} must be an email address` : `${path} must be a phone in E.164`,
  );
}

/**
 * A masked hint an admin can recognise and nobody can reverse: `ja…@ex…com` for an email, the
 * country code and last three digits for a phone (`+61…678`).
 */
export function contactHint(kind: ContactKind, canonical: string): string {
  if (kind === 'phone') return `${canonical.slice(0, 3)}…${canonical.slice(-3)}`;
  const at = canonical.lastIndexOf('@');
  const local = canonical.slice(0, at);
  const domain = canonical.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = domain.slice(dot + 1);
  return `${local.slice(0, 2)}…@${domain.slice(0, 2)}…${tld}`.slice(0, 40);
}

/** The status of a code as an admin sees it: `issued` past its expiry reads `expired`. */
export function statusOf(code: VerificationCode, now: Temporal.Instant): CodeStatus {
  if (code.status === 'issued' && Temporal.Instant.compare(now, code.expiresAt) >= 0) {
    return 'expired';
  }
  return code.status;
}

/**
 * Whether a join may take the code now: issued, not expired, and not held by another join's
 * reservation that is still running. `reservationId` names the caller's own reservation.
 */
export function usableAt(
  code: VerificationCode,
  now: Temporal.Instant,
  reservationId: string | null = null,
): boolean {
  if (statusOf(code, now) !== 'issued') return false;
  if (code.reservedUntil === null || code.reservationId === reservationId) return true;
  return Temporal.Instant.compare(now, code.reservedUntil) >= 0;
}

/** How long a join holds a code while it opens the account. */
export const RESERVATION_SECONDS = 600;

/** The code reserved for one join, until `now` + {@link RESERVATION_SECONDS}. */
export function reserve(
  code: VerificationCode,
  reservationId: string,
  now: Temporal.Instant,
): VerificationCode {
  if (!usableAt(code, now)) throw new AgentsDomainError('agents.code-rejected', 'Not usable');
  return {
    ...code,
    reservationId,
    reservedUntil: now.add({ seconds: RESERVATION_SECONDS }),
    version: code.version + 1,
  };
}

/** Gives a join's reservation back (its account could not be opened); others' stay. */
export function release(code: VerificationCode, reservationId: string): VerificationCode {
  if (code.reservationId !== reservationId) return code;
  return { ...code, reservationId: null, reservedUntil: null, version: code.version + 1 };
}

/** The code used: it made `agentId`. Only the join holding the reservation may, or none held. */
export function redeem(
  code: VerificationCode,
  agentId: Id<'Agent'>,
  reservationId: string | null,
  now: Temporal.Instant,
): VerificationCode {
  if (!usableAt(code, now, reservationId)) {
    throw new AgentsDomainError('agents.code-rejected', 'Not usable');
  }
  return {
    ...code,
    status: 'redeemed',
    redeemedAt: now,
    agentId,
    reservationId: null,
    reservedUntil: null,
    version: code.version + 1,
  };
}

/** The code withdrawn by an admin before use. */
export function revoke(
  code: VerificationCode,
  byAccountId: string,
  now: Temporal.Instant,
): VerificationCode {
  if (code.status !== 'issued') {
    throw new AgentsDomainError('agents.code-state', 'Only an unused code can be revoked');
  }
  return {
    ...code,
    status: 'revoked',
    revokedAt: now,
    revokedByAccountId: byAccountId,
    reservationId: null,
    reservedUntil: null,
    version: code.version + 1,
  };
}
