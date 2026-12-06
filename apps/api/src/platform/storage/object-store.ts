import type { Temporal } from '@mondapac-drive/shared-kernel';

/** The port to private object storage (ADR-0029 decision 2, simplified for the first release). */
export const OBJECT_STORE = Symbol('OBJECT_STORE');

/** No object store is configured, or it failed: the caller answers "unavailable". */
export class ObjectStoreUnavailableError extends Error {
  override readonly name = 'ObjectStoreUnavailableError';
  constructor(message = 'object storage is not available') {
    super(message);
  }
}

/**
 * A key is built by code, never taken from a request: `/`-separated segments of letters,
 * digits, `_` and `-`. No dot, no empty segment, so a key can never climb out of its root.
 */
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_SEGMENTS = 6;

export function isValidObjectKey(key: string): boolean {
  const segments = key.split('/');
  return segments.length <= MAX_SEGMENTS && segments.every((segment) => SEGMENT.test(segment));
}

export function assertObjectKey(key: string): void {
  if (!isValidObjectKey(key)) throw new Error('invalid object key');
}

/** The longest a signed read link may live: short, as it is a bearer link to a private file. */
export const MAX_SIGNED_GET_SECONDS = 300;

/** An object a listing found: its key and when it was last written. */
export interface StoredObject {
  readonly key: string;
  readonly writtenAt: Temporal.Instant;
}

export interface ObjectStore {
  /** Writes the bytes under the key, replacing any object there. */
  put(key: string, bytes: Buffer): Promise<void>;
  /** The bytes, or null when the key holds nothing. */
  get(key: string): Promise<Buffer | null>;
  /** Removes the object; a missing key is not an error. */
  delete(key: string): Promise<void>;
  /**
   * Up to `limit` objects whose key starts with the segments of `prefix` (a valid key itself),
   * in key order, after the key `after` when given. For housekeeping, such as a sweep of files
   * no record names.
   */
  list(prefix: string, limit: number, after?: string): Promise<StoredObject[]>;
  /**
   * A link that reads the object directly from the store for `ttlSeconds` (1 to
   * {@link MAX_SIGNED_GET_SECONDS}), or null when the adapter cannot sign one (the local disk
   * store): then the caller streams the bytes itself. The link is a bearer credential to a
   * private file: hand it only to a caller already authorised to read it, and never log it.
   * It cannot be revoked before it expires. A caller (security review of its first use):
   * sends it in a JSON body, never as a redirect (proxies log `Location`); answers with
   * `Cache-Control: no-store` and `Referrer-Policy: no-referrer`; audits each link issued; and
   * keeps the lifetime at 60 seconds or less unless there is a reason.
   */
  signedGetUrl(key: string, ttlSeconds: number): Promise<string | null>;
}
