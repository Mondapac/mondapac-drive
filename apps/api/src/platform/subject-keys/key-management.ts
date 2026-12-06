import { closeSync, fstatSync, openSync, readFileSync } from 'node:fs';
import type { Clock } from '@mondapac-drive/shared-kernel';
import { Logger } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { AwsKmsClient } from './aws-kms-client';
import type { KeyWrapper } from './key-wrapper';
import { KmsKeyWrapper, kmsStackSecrets } from './kms-key-wrapper';
import { LocalKeyWrapper } from './local-key-wrapper';
import { SealedRootKeyWrapper, type RootKey } from './sealed-root-key-wrapper';
import { localStackSecrets, stackSecretsFromRoot } from './stack-secret-derivation';
import type { StackSecrets } from './stack-secrets';

/** The key management settings are wrong; names the variable, never a value. */
export class KeyManagementConfigError extends Error {
  override readonly name = 'KeyManagementConfigError';
  constructor(reason: string) {
    super(`Key management: ${reason}`);
  }
}

/** What protects subject keys and derives the stack secrets in this process. */
export interface KeyManagement {
  readonly kind: 'local-stand-in' | 'sealed-root-key' | 'aws-kms';
  readonly wrapper: KeyWrapper;
  /** Derives the stack secrets once, at start. */
  stackSecrets(): Promise<StackSecrets>;
}

type Env = Readonly<Record<string, string | undefined>>;
type Environment = Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit'>;

const set = (value: string | undefined): value is string => value !== undefined && value !== '';
const ROOT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;

/**
 * Chooses the key management from `KEY_MANAGEMENT` (provider-neutral; the deployed stack picks
 * one):
 *
 * - `sealed-root-key`: a single-VM pilot. Root keys in `KEY_ROOT_KEYS_FILE` (preferred: a file
 *   only the service user can read; production refuses one that group or others can read) or
 *   `KEY_ROOT_KEYS`: entries `<id>:<base64 of 32 random bytes>`, separated by commas or new
 *   lines, the first one current.
 * - `aws-kms`: AWS KMS. `AWS_KMS_REGION`, `AWS_KMS_KEY_ID` (symmetric encrypt key),
 *   `AWS_KMS_HMAC_KEY_ID` (HMAC_256 key for the stack secrets), `AWS_ACCESS_KEY_ID`,
 *   `AWS_SECRET_ACCESS_KEY`, optional `AWS_SESSION_TOKEN`, `AWS_KMS_ENDPOINT` (https),
 *   `AWS_KMS_TIMEOUT_MS` (5000).
 * - unset: the local stand-ins, which refuse anything but an explicit development or test run,
 *   so production cannot start without one of the two above.
 */
export function keyManagementFrom(
  env: Env,
  environment: Environment,
  clock: Clock,
  fetchImpl: typeof fetch = fetch,
): KeyManagement {
  const local =
    environment.nodeEnvExplicit === true &&
    (environment.nodeEnv === 'development' || environment.nodeEnv === 'test');
  const mode = env.KEY_MANAGEMENT;
  if (!set(mode)) {
    const stray = [
      'KEY_ROOT_KEYS',
      'KEY_ROOT_KEYS_FILE',
      'AWS_KMS_KEY_ID',
      'AWS_KMS_HMAC_KEY_ID',
    ].filter((name) => set(env[name]));
    if (stray.length > 0) {
      throw new KeyManagementConfigError(`${stray.join(', ')} set without KEY_MANAGEMENT`);
    }
    // Both refuse a production start (H4, slice 1c M2).
    const wrapper = new LocalKeyWrapper(environment);
    return {
      kind: 'local-stand-in',
      wrapper,
      stackSecrets: () => Promise.resolve(localStackSecrets(environment)),
    };
  }
  if (mode === 'sealed-root-key') {
    const keyring = rootKeysFrom(env, local);
    new Logger('KeyManagement').log({
      msg: 'platform.key-management.sealed-root-key',
      currentRootKeyId: keyring[0]!.id,
      rootKeys: keyring.length,
    });
    return {
      kind: 'sealed-root-key',
      wrapper: new SealedRootKeyWrapper(keyring),
      stackSecrets: () => Promise.resolve(stackSecretsFromRoot(keyring[0]!.key)),
    };
  }
  if (mode === 'aws-kms') {
    const missing = [
      'AWS_KMS_REGION',
      'AWS_KMS_KEY_ID',
      'AWS_KMS_HMAC_KEY_ID',
      'AWS_ACCESS_KEY_ID',
      'AWS_SECRET_ACCESS_KEY',
    ].filter((name) => !set(env[name]));
    if (missing.length > 0) throw new KeyManagementConfigError(`${missing.join(', ')} required`);
    const region = env.AWS_KMS_REGION!;
    if (!/^[a-z0-9-]{1,32}$/.test(region)) {
      throw new KeyManagementConfigError('AWS_KMS_REGION is a region name');
    }
    for (const name of ['AWS_KMS_KEY_ID', 'AWS_KMS_HMAC_KEY_ID'] as const) {
      if (!/^[A-Za-z0-9:/_-]{1,2048}$/.test(env[name]!)) {
        throw new KeyManagementConfigError(`${name} is a key id, ARN or alias`);
      }
    }
    let endpoint: URL;
    try {
      endpoint = new URL(env.AWS_KMS_ENDPOINT ?? `https://kms.${region}.amazonaws.com/`);
    } catch {
      throw new KeyManagementConfigError('AWS_KMS_ENDPOINT is not a URL');
    }
    if (
      endpoint.pathname !== '/' ||
      endpoint.search !== '' ||
      endpoint.username !== '' ||
      endpoint.password !== '' ||
      (endpoint.protocol !== 'https:' && !(local && endpoint.protocol === 'http:'))
    ) {
      throw new KeyManagementConfigError('AWS_KMS_ENDPOINT is an https origin');
    }
    const timeoutRaw = env.AWS_KMS_TIMEOUT_MS ?? '5000';
    const timeoutMs = Number(timeoutRaw);
    if (!/^\d+$/.test(timeoutRaw) || timeoutMs < 100 || timeoutMs > 60_000) {
      throw new KeyManagementConfigError('AWS_KMS_TIMEOUT_MS is 100 to 60000');
    }
    const kms = new AwsKmsClient(
      {
        region,
        endpoint,
        timeoutMs,
        credentials: {
          accessKeyId: env.AWS_ACCESS_KEY_ID!,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY!,
          ...(set(env.AWS_SESSION_TOKEN) ? { sessionToken: env.AWS_SESSION_TOKEN } : {}),
        },
      },
      clock,
      fetchImpl,
    );
    const hmacKeyId = env.AWS_KMS_HMAC_KEY_ID!;
    return {
      kind: 'aws-kms',
      wrapper: new KmsKeyWrapper(kms, env.AWS_KMS_KEY_ID!),
      stackSecrets: () => kmsStackSecrets(kms, hmacKeyId),
    };
  }
  throw new KeyManagementConfigError('KEY_MANAGEMENT is sealed-root-key or aws-kms');
}

function rootKeysFrom(env: Env, local: boolean): RootKey[] {
  if (set(env.KEY_ROOT_KEYS) === set(env.KEY_ROOT_KEYS_FILE)) {
    throw new KeyManagementConfigError('set exactly one of KEY_ROOT_KEYS and KEY_ROOT_KEYS_FILE');
  }
  let text: string;
  if (set(env.KEY_ROOT_KEYS_FILE)) {
    const file = env.KEY_ROOT_KEYS_FILE;
    let fd: number | undefined;
    try {
      // Checked and read through one descriptor, so the file checked is the file read.
      fd = openSync(file, 'r');
      const info = fstatSync(fd);
      // Owner-only and owned by this process's user on POSIX hosts; Windows reports no such
      // bits, and is a development host only.
      if (!local && (!info.isFile() || (info.mode & 0o077) !== 0)) {
        throw new KeyManagementConfigError(
          'KEY_ROOT_KEYS_FILE must be a file readable by its owner only (chmod 600)',
        );
      }
      if (!local && process.getuid !== undefined && info.uid !== process.getuid()) {
        throw new KeyManagementConfigError('KEY_ROOT_KEYS_FILE must be owned by the service user');
      }
      text = readFileSync(fd, 'utf8');
    } catch (error) {
      if (error instanceof KeyManagementConfigError) throw error;
      throw new KeyManagementConfigError('KEY_ROOT_KEYS_FILE cannot be read');
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  } else {
    // An environment variable leaks through /proc, container inspection and child processes:
    // development and test only (Hassan, package 53 M1).
    if (!local) {
      throw new KeyManagementConfigError(
        'KEY_ROOT_KEYS is refused in production; use KEY_ROOT_KEYS_FILE',
      );
    }
    text = env.KEY_ROOT_KEYS!;
  }
  const entries = text
    .split(/[\s,]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) throw new KeyManagementConfigError('no root key given');
  const keyring: RootKey[] = [];
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    const at = entry.indexOf(':');
    const id = entry.slice(0, at);
    const encoded = entry.slice(at + 1);
    // The message names the entry's place, never its text.
    if (at <= 0 || !ROOT_ID.test(id) || !BASE64.test(encoded)) {
      throw new KeyManagementConfigError(`root key ${index + 1} is not <id>:<base64>`);
    }
    const key = Buffer.from(encoded, /[-_]/.test(encoded) ? 'base64url' : 'base64');
    if (key.length !== 32) {
      throw new KeyManagementConfigError(`root key ${index + 1} is not 32 bytes`);
    }
    if (seen.has(id)) throw new KeyManagementConfigError(`root key id ${id} appears twice`);
    if (key.every((byte) => byte === key[0])) {
      throw new KeyManagementConfigError(`root key ${index + 1} is not random`);
    }
    seen.add(id);
    keyring.push({ id, key: new Uint8Array(key) });
  });
  return keyring;
}
