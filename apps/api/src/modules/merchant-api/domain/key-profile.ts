import type { Temporal } from '@mondapac-drive/shared-kernel';
import { API_SCOPES, normaliseScopes, type ApiScope } from './scopes';

// The profile of one merchant API key (package 104): its scopes and its own request limit.
// Identity keeps the key itself (a session with transport `api-key`); the profile is keyed by
// that session's id and the merchant, and is optional: a key without one holds every scope at
// the Market's default limit.

/** Whether a key acts on real deliveries (`live`) or in a sandbox Market (`test`). */
export type KeyMode = 'live' | 'test';

export interface KeyProfile {
  readonly keyId: string;
  readonly merchantId: string;
  readonly scopes: readonly ApiScope[];
  /** Requests a minute for this key; null: the Market's default. */
  readonly requestsPerMinute: number | null;
  readonly updatedBy: string;
  readonly updatedAt: Temporal.Instant;
}

/** The profile of a key that has none: every scope, the default limit. */
export function defaultProfile(
  keyId: string,
  merchantId: string,
): Omit<KeyProfile, 'updatedBy' | 'updatedAt'> {
  return { keyId, merchantId, scopes: API_SCOPES, requestsPerMinute: null };
}

export type ProfileProblem =
  | { readonly path: 'scopes'; readonly code: 'empty' | 'unknown' }
  | { readonly path: 'requestsPerMinute'; readonly code: 'range' };

/**
 * Checks a profile an admin sets: at least one known scope, and a limit of 1 to the Market's
 * highest (`maxRequestsPerMinute`), or none for the default.
 */
export function checkProfile(
  input: { readonly scopes: readonly string[]; readonly requestsPerMinute: number | null },
  maxRequestsPerMinute: number,
): ProfileProblem[] {
  const problems: ProfileProblem[] = [];
  if (input.scopes.length === 0) problems.push({ path: 'scopes', code: 'empty' });
  else if (input.scopes.some((scope) => !(API_SCOPES as readonly string[]).includes(scope))) {
    problems.push({ path: 'scopes', code: 'unknown' });
  }
  const limit = input.requestsPerMinute;
  if (limit !== null && (!Number.isInteger(limit) || limit < 1 || limit > maxRequestsPerMinute)) {
    problems.push({ path: 'requestsPerMinute', code: 'range' });
  }
  return problems;
}

/** The limit a key runs at: its own, capped at the Market's highest, or the default. */
export function effectiveLimit(
  profileLimit: number | null,
  settings: { readonly defaultRequestsPerMinute: number; readonly maxRequestsPerMinute: number },
): number {
  if (profileLimit === null) return settings.defaultRequestsPerMinute;
  return Math.min(profileLimit, settings.maxRequestsPerMinute);
}

export { normaliseScopes };
