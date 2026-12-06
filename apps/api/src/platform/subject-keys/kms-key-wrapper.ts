import { hkdfSync } from 'node:crypto';
import { KmsUnavailableError, type AwsKmsClient } from './aws-kms-client';
import { lengthPrefixed } from './envelope';
import type { KeyBinding, KeyWrapper, WrappedKey } from './key-wrapper';
import { DerivedStackSecrets, stackSecretInfo } from './stack-secret-derivation';
import { STACK_SECRET_LABELS, type StackSecrets } from './stack-secrets';
import { SubjectKeyIntegrityError } from './subject-key-service';

const FORMAT = 'kms1';
const DATA_KEY_BYTES = 32;
const ID_PREFIX = 'aws-kms:';
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

/**
 * The regional wrapping key held by AWS KMS: a data key is wrapped with KMS Encrypt under a
 * symmetric KMS key, with the binding as encryption context, so a wrapped key moved to another
 * row does not decrypt (PF 4 row 10), and CloudTrail records each use with its context.
 *
 * `wrappingKeyId` is `aws-kms:<key id>`; unwrap passes that key id to Decrypt, so a key that was
 * replaced (not rotated, which KMS does under the same id) still unwraps what it wrapped while
 * the role may use it.
 */
export class KmsKeyWrapper implements KeyWrapper {
  constructor(
    private readonly kms: AwsKmsClient,
    private readonly keyId: string,
  ) {}

  async wrap(binding: KeyBinding, dataKey: Uint8Array): Promise<WrappedKey> {
    if (dataKey.length !== DATA_KEY_BYTES) throw new TypeError('A data key is 32 bytes');
    const answer = (await this.kms.call('Encrypt', {
      KeyId: this.keyId,
      Plaintext: Buffer.from(dataKey).toString('base64'),
      EncryptionContext: contextOf(binding),
    })) as { CiphertextBlob?: unknown };
    const blob = answer.CiphertextBlob;
    if (typeof blob !== 'string' || !BASE64.test(blob)) {
      // An odd answer from KMS, not a tampered row.
      throw new KmsUnavailableError('Encrypt');
    }
    return {
      wrappedKey: `${FORMAT}.${Buffer.from(blob, 'base64').toString('base64url')}`,
      wrappingKeyId: `${ID_PREFIX}${this.keyId}`,
    };
  }

  async unwrap(binding: KeyBinding, wrapped: WrappedKey): Promise<Uint8Array> {
    const prefix = `${FORMAT}.`;
    const encoded = wrapped.wrappedKey.slice(prefix.length);
    if (
      !wrapped.wrappingKeyId.startsWith(ID_PREFIX) ||
      !wrapped.wrappedKey.startsWith(prefix) ||
      !BASE64URL.test(encoded)
    ) {
      throw new SubjectKeyIntegrityError('unwrap');
    }
    let plaintext: unknown;
    try {
      const answer = (await this.kms.call('Decrypt', {
        KeyId: wrapped.wrappingKeyId.slice(ID_PREFIX.length),
        CiphertextBlob: Buffer.from(encoded, 'base64url').toString('base64'),
        EncryptionContext: contextOf(binding),
      })) as { Plaintext?: unknown };
      plaintext = answer.Plaintext;
    } catch (error) {
      // An outage stays an outage, not an integrity alarm (Hassan, package 53 L2). KMS
      // refuses a wrong context or a tampered blob with a 400, which the client reports alike,
      // so a 400 counts as integrity; never an erasure (PF 4 row 7).
      if (error instanceof KmsUnavailableError && error.status !== 400) throw error;
      throw new SubjectKeyIntegrityError('unwrap');
    }
    if (typeof plaintext !== 'string' || !BASE64.test(plaintext)) {
      throw new SubjectKeyIntegrityError('unwrap');
    }
    const dataKey = Buffer.from(plaintext, 'base64');
    if (dataKey.length !== DATA_KEY_BYTES) throw new SubjectKeyIntegrityError('unwrap');
    return new Uint8Array(dataKey);
  }
}

const contextOf = (binding: KeyBinding): Record<string, string> => ({
  purpose: 'mondapac.key-wrap.v1',
  market: binding.marketId,
  subject: binding.subjectId,
  keyVersion: String(binding.keyVersion),
});

/**
 * The stack secrets under AWS KMS: one KMS GenerateMac (HMAC_SHA_256, under an HMAC KMS key that
 * never leaves KMS) at start, then HKDF per label. The MAC is deterministic, so every process of
 * the stack derives the same secrets, and nothing is stored.
 */
export async function kmsStackSecrets(kms: AwsKmsClient, hmacKeyId: string): Promise<StackSecrets> {
  const answer = (await kms.call('GenerateMac', {
    KeyId: hmacKeyId,
    MacAlgorithm: 'HMAC_SHA_256',
    Message: lengthPrefixed(['mondapac.stack-secret.root.v1']).toString('base64'),
  })) as { Mac?: unknown };
  if (typeof answer.Mac !== 'string' || !BASE64.test(answer.Mac)) {
    throw new TypeError('AWS KMS GenerateMac answered without a MAC');
  }
  const root = Buffer.from(answer.Mac, 'base64');
  if (root.length !== 32) throw new TypeError('AWS KMS GenerateMac answered a short MAC');
  try {
    return new DerivedStackSecrets(
      new Map(
        STACK_SECRET_LABELS.map((label) => [
          label,
          new Uint8Array(hkdfSync('sha256', root, new Uint8Array(0), stackSecretInfo(label), 32)),
        ]),
      ),
    );
  } finally {
    root.fill(0);
  }
}
