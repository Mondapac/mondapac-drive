import { createHmac, hkdfSync } from 'node:crypto';

const SECRET_BYTES = 32;

/** The HKDF info of the origin key: distinct from every module's rate-counter label. */
const ORIGIN_KEY_INFO = 'platform.rate-limit.origin';

/**
 * The counter key of an origin (identity data design HF3, as the module rate counters): the
 * lowercase hex of HMAC-SHA-256 under a key derived with HKDF-SHA-256 from the stack secret
 * `platform.rate-limit` (platform/subject-keys/stack-secrets.ts), so
 * the shared counter table never holds a client address. The origin is already cut to the IPv4
 * address or the IPv6 /64 by `clientOriginOf`. The secret and the derived key are never logged.
 */
export class RateLimitOriginKeys {
  readonly #key: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) throw new TypeError('The rate-limit secret is 32 bytes');
    this.#key = Buffer.from(
      hkdfSync('sha256', secret, new Uint8Array(0), ORIGIN_KEY_INFO, SECRET_BYTES),
    );
  }

  keyOf(origin: string): string {
    if (typeof origin !== 'string' || origin.length === 0) {
      throw new TypeError('A rate-limit origin is a non-empty string');
    }
    return createHmac('sha256', this.#key).update(origin).digest('hex');
  }
}
