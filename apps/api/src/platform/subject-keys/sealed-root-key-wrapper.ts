import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { lengthPrefixed } from './envelope';
import type { KeyBinding, KeyWrapper, WrappedKey } from './key-wrapper';
import { SubjectKeyIntegrityError } from './subject-key-service';

const FORMAT = 'rk1';
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const ID_PREFIX = 'root:';

/** One root key of the keyring: its id (stored with every key it wraps) and its 32 bytes. */
export interface RootKey {
  readonly id: string;
  readonly key: Uint8Array;
}

/**
 * The "sealed local root key" wrapper, for a single-VM pilot without a cloud key service: the
 * regional wrapping key is a 32-byte root key the operator generates and keeps in a secret file
 * (or the environment), never in the database or an image. AES-256-GCM with a random nonce, the
 * binding as associated data, as the local stand-in but under a real key.
 *
 * The keyring's first key wraps; every key unwraps what it wrapped, so a root key is rotated by
 * putting a new one first and keeping the old one until every subject key is re-wrapped.
 */
export class SealedRootKeyWrapper implements KeyWrapper {
  readonly #current: string;
  readonly #keys: ReadonlyMap<string, Buffer>;

  constructor(keyring: readonly RootKey[]) {
    if (keyring.length === 0) throw new TypeError('The keyring holds at least one root key');
    const keys = new Map<string, Buffer>();
    for (const { id, key } of keyring) {
      if (key.length !== KEY_BYTES) throw new TypeError('A root key is 32 bytes');
      if (keys.has(id)) throw new TypeError('Root key ids are unique');
      // The root itself never keys AES: the wrapping key is its own HKDF subkey, apart from
      // the stack secrets derived from the same root (stack-secrets.ts).
      keys.set(id, wrappingSubkey(key));
    }
    this.#keys = keys;
    this.#current = keyring[0]!.id;
  }

  wrap(binding: KeyBinding, dataKey: Uint8Array): Promise<WrappedKey> {
    if (dataKey.length !== KEY_BYTES) throw new TypeError('A data key is 32 bytes');
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#keys.get(this.#current)!, nonce, {
      authTagLength: TAG_BYTES,
    });
    cipher.setAAD(bound(binding, this.#current));
    const body = Buffer.concat([cipher.update(dataKey), cipher.final()]);
    return Promise.resolve({
      wrappedKey: `${FORMAT}.${Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64url')}`,
      wrappingKeyId: `${ID_PREFIX}${this.#current}`,
    });
  }

  unwrap(binding: KeyBinding, wrapped: WrappedKey): Promise<Uint8Array> {
    try {
      const id = wrapped.wrappingKeyId.startsWith(ID_PREFIX)
        ? wrapped.wrappingKeyId.slice(ID_PREFIX.length)
        : undefined;
      const root = id === undefined ? undefined : this.#keys.get(id);
      const prefix = `${FORMAT}.`;
      const encoded = wrapped.wrappedKey.slice(prefix.length);
      if (
        root === undefined ||
        !wrapped.wrappedKey.startsWith(prefix) ||
        !BASE64URL.test(encoded)
      ) {
        throw new Error('format');
      }
      const bytes = Buffer.from(encoded, 'base64url');
      if (bytes.length !== NONCE_BYTES + KEY_BYTES + TAG_BYTES) throw new Error('length');
      const decipher = createDecipheriv('aes-256-gcm', root, bytes.subarray(0, NONCE_BYTES), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(bound(binding, id!));
      decipher.setAuthTag(bytes.subarray(NONCE_BYTES + KEY_BYTES));
      return Promise.resolve(
        Buffer.concat([
          decipher.update(bytes.subarray(NONCE_BYTES, NONCE_BYTES + KEY_BYTES)),
          decipher.final(),
        ]),
      );
    } catch {
      // Never an erasure (PF 4 row 7); the cause is dropped, it may carry input.
      return Promise.reject(new SubjectKeyIntegrityError('unwrap'));
    }
  }
}

const wrappingSubkey = (root: Uint8Array): Buffer =>
  Buffer.from(
    hkdfSync(
      'sha256',
      root,
      new Uint8Array(0),
      lengthPrefixed(['mondapac.root-key.v1', 'wrap']),
      KEY_BYTES,
    ),
  );

const bound = (binding: KeyBinding, rootId: string): Buffer =>
  lengthPrefixed([
    'mondapac.key-wrap.root.v1',
    rootId,
    binding.marketId,
    binding.subjectId,
    String(binding.keyVersion),
  ]);
