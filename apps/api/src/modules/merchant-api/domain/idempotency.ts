import { Temporal } from '@mondapac-drive/shared-kernel';

// Idempotency keys of the public API (package 104), as Stripe and the IETF draft
// "The Idempotency-Key HTTP Header Field" use them: a client sends `Idempotency-Key` on an
// unsafe request; the first answer is kept for the Market's `idempotencyHours`, and a retry with
// the same key and the same request answers it again. The same key with another request is a
// client error (422 `idempotency.key-reused`); a retry while the first is still running answers
// 409 `idempotency.in-progress`.

/** A key: 1 to 255 visible ASCII characters (a UUID is the usual choice). */
const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/u;

export function isIdempotencyKey(value: unknown): value is string {
  return typeof value === 'string' && KEY_PATTERN.test(value);
}

/** A stored first answer: its status and body. */
export interface StoredAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface IdempotencyRecord {
  readonly merchantId: string;
  readonly key: string;
  /** SHA-256 hex of the method, the route and the canonical body: what makes it the same request. */
  readonly fingerprint: string;
  /** Absent while the first request runs. */
  readonly answer?: StoredAnswer;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

/** What to do with a request that carries a key, given the record kept for it (if any). */
export type IdempotencyDecision =
  | { readonly kind: 'run' }
  | { readonly kind: 'replay'; readonly answer: StoredAnswer }
  | { readonly kind: 'in-progress' }
  | { readonly kind: 'reused' };

export function decide(
  record: IdempotencyRecord | undefined,
  fingerprint: string,
  now: Temporal.Instant,
): IdempotencyDecision {
  if (record === undefined || Temporal.Instant.compare(record.expiresAt, now) <= 0) {
    return { kind: 'run' };
  }
  if (record.fingerprint !== fingerprint) return { kind: 'reused' };
  if (record.answer === undefined) return { kind: 'in-progress' };
  return { kind: 'replay', answer: record.answer };
}

/**
 * Whether an answer is kept for replay: a success or a client error that the same request would
 * meet again (4xx except 409 and 429, which a retry may pass). A 5xx is never kept: the client
 * retries with the same key and the request runs again.
 */
export function isReplayable(status: number): boolean {
  if (status >= 200 && status < 300) return true;
  return status >= 400 && status < 500 && status !== 409 && status !== 429;
}

/**
 * The JSON of `value` with object keys sorted at every level, so two bodies that differ only in
 * key order fingerprint the same. Arrays keep their order.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** What is hashed into a fingerprint: method, route (with its ids) and canonical body. */
export function fingerprintInput(method: string, route: string, body: unknown): string {
  return `${method.toUpperCase()} ${route}\n${canonicalJson(body ?? null)}`;
}
