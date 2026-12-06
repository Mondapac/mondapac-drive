import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { signRequest } from '../storage/aws-sigv4';
import { KmsUnavailableError } from './aws-kms-client';
import type { KeyBinding } from './key-wrapper';
import { KeyManagementConfigError, keyManagementFrom } from './key-management';
import { LocalKeyWrapperRefusedError } from './local-key-wrapper';
import { SealedRootKeyWrapper } from './sealed-root-key-wrapper';
import { LocalStackSecretsRefusedError, localStackSecrets } from './stack-secret-derivation';
import { STACK_SECRET_LABELS } from './stack-secrets';
import { SubjectKeyIntegrityError } from './subject-key-service';

const NOW = Temporal.Instant.from('2026-12-07T03:00:00Z');
const clock = { now: () => NOW };
const TEST = { nodeEnv: 'test', nodeEnvExplicit: true } as const;
const PROD = { nodeEnv: 'production', nodeEnvExplicit: true } as const;
const MARKETS = ['AU', 'ZZ'] as const;
const binding = (marketId: string, subjectId = 'acct-1', keyVersion = 1): KeyBinding => ({
  marketId,
  subjectId,
  keyVersion,
});
const rootEntry = (id: string, key = randomBytes(32)): string => `${id}:${key.toString('base64')}`;
const messageOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    return (error as Error).message;
  }
  return '';
};

describe('key management: the local stand-ins', () => {
  it('starts in an explicit test run, with the stand-in secrets', async () => {
    const keys = keyManagementFrom({}, TEST, clock);
    expect(keys.kind).toBe('local-stand-in');
    const secrets = await keys.stackSecrets();
    expect(secrets.secret('identity.throttle')).toHaveLength(32);
  });

  it.each([PROD, { nodeEnv: 'development', nodeEnvExplicit: false } as const])(
    'refuses %o: production cannot start without KEY_MANAGEMENT',
    (environment) => {
      expect(() => keyManagementFrom({}, environment, clock)).toThrow(LocalKeyWrapperRefusedError);
      expect(() => localStackSecrets(environment)).toThrow(LocalStackSecretsRefusedError);
    },
  );

  it('refuses key settings left without KEY_MANAGEMENT', () => {
    expect(() => keyManagementFrom({ KEY_ROOT_KEYS: rootEntry('r1') }, TEST, clock)).toThrow(
      KeyManagementConfigError,
    );
  });

  it('refuses an unknown KEY_MANAGEMENT', () => {
    expect(() => keyManagementFrom({ KEY_MANAGEMENT: 'vault' }, PROD, clock)).toThrow(
      KeyManagementConfigError,
    );
  });
});

describe('key management: the sealed root key', () => {
  it.each(MARKETS)('wraps and unwraps a data key of Market %s', async (market) => {
    const keys = keyManagementFrom(
      { KEY_MANAGEMENT: 'sealed-root-key', KEY_ROOT_KEYS: rootEntry('pilot-1') },
      TEST,
      clock,
    );
    const dataKey = randomBytes(32);
    const wrapped = await keys.wrapper.wrap(binding(market), dataKey);
    expect(wrapped.wrappingKeyId).toBe('root:pilot-1');
    expect(wrapped.wrappedKey).toMatch(/^rk1\./);
    expect(wrapped.wrappedKey).not.toContain(dataKey.toString('base64url'));
    expect(Buffer.from(await keys.wrapper.unwrap(binding(market), wrapped))).toEqual(dataKey);
  });

  it.each([
    ['another Market', binding('ZZ')],
    ['another subject', binding('AU', 'acct-2')],
    ['another key version', binding('AU', 'acct-1', 2)],
  ])('does not unwrap a key moved to %s', async (_name, moved) => {
    const wrapper = new SealedRootKeyWrapper([{ id: 'r1', key: randomBytes(32) }]);
    const wrapped = await wrapper.wrap(binding('AU'), randomBytes(32));
    await expect(wrapper.unwrap(moved, wrapped)).rejects.toBeInstanceOf(SubjectKeyIntegrityError);
  });

  it('refuses a tampered key, an unknown root and a foreign format', async () => {
    const wrapper = new SealedRootKeyWrapper([{ id: 'r1', key: randomBytes(32) }]);
    const wrapped = await wrapper.wrap(binding('AU'), randomBytes(32));
    const flipped = `${wrapped.wrappedKey.slice(0, -2)}${wrapped.wrappedKey.endsWith('A') ? 'B' : 'A'}A`;
    for (const bad of [
      { ...wrapped, wrappedKey: flipped },
      { ...wrapped, wrappingKeyId: 'root:r9' },
      { ...wrapped, wrappingKeyId: 'local-stand-in-1' },
      { ...wrapped, wrappedKey: wrapped.wrappedKey.replace('rk1.', 'lw1.') },
    ]) {
      await expect(wrapper.unwrap(binding('AU'), bad)).rejects.toBeInstanceOf(
        SubjectKeyIntegrityError,
      );
    }
  });

  it('rotates: a new first key wraps, the old one still unwraps what it wrapped', async () => {
    const old = randomBytes(32);
    const before = new SealedRootKeyWrapper([{ id: 'r1', key: old }]);
    const dataKey = randomBytes(32);
    const wrappedBefore = await before.wrap(binding('AU'), dataKey);

    const after = new SealedRootKeyWrapper([
      { id: 'r2', key: randomBytes(32) },
      { id: 'r1', key: old },
    ]);
    expect((await after.wrap(binding('AU'), dataKey)).wrappingKeyId).toBe('root:r2');
    expect(Buffer.from(await after.unwrap(binding('AU'), wrappedBefore))).toEqual(dataKey);
  });

  it('derives the same stack secrets in every process, one per label, none the stand-in', async () => {
    const env = { KEY_MANAGEMENT: 'sealed-root-key', KEY_ROOT_KEYS: rootEntry('r1') };
    const a = await keyManagementFrom(env, TEST, clock).stackSecrets();
    const b = await keyManagementFrom(env, TEST, clock).stackSecrets();
    const standIn = localStackSecrets(TEST);
    const seen = new Set<string>();
    for (const label of STACK_SECRET_LABELS) {
      expect(Buffer.from(a.secret(label))).toEqual(Buffer.from(b.secret(label)));
      expect(Buffer.from(a.secret(label))).not.toEqual(Buffer.from(standIn.secret(label)));
      seen.add(Buffer.from(a.secret(label)).toString('hex'));
    }
    expect(seen.size).toBe(STACK_SECRET_LABELS.length);
  });

  it('reads the keyring from an owner-only file, and refuses one others can read', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'root-keys-'));
    try {
      const file = path.join(dir, 'root-keys');
      writeFileSync(file, `${rootEntry('r2')}\n${rootEntry('r1')}\n`);
      chmodSync(file, 0o600);
      const env = { KEY_MANAGEMENT: 'sealed-root-key', KEY_ROOT_KEYS_FILE: file };
      expect(keyManagementFrom(env, PROD, clock).kind).toBe('sealed-root-key');
      chmodSync(file, 0o644);
      expect(() => keyManagementFrom(env, PROD, clock)).toThrow('chmod 600');
      expect(() => keyManagementFrom({ ...env, KEY_ROOT_KEYS_FILE: dir }, PROD, clock)).toThrow(
        'Key management:',
      );
      expect(() =>
        keyManagementFrom({ ...env, KEY_ROOT_KEYS_FILE: path.join(dir, 'missing') }, TEST, clock),
      ).toThrow('Key management: KEY_ROOT_KEYS_FILE cannot be read');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses root keys in the environment in production (they leak through /proc)', () => {
    expect(() =>
      keyManagementFrom(
        { KEY_MANAGEMENT: 'sealed-root-key', KEY_ROOT_KEYS: rootEntry('r1') },
        PROD,
        clock,
      ),
    ).toThrow('KEY_ROOT_KEYS is refused in production');
  });

  const secretKey = randomBytes(32);
  it.each([
    ['no key', {}],
    ['both sources', { KEY_ROOT_KEYS: rootEntry('r1'), KEY_ROOT_KEYS_FILE: '/x' }],
    ['a short key', { KEY_ROOT_KEYS: rootEntry('r1', randomBytes(16)) }],
    ['a bad id', { KEY_ROOT_KEYS: rootEntry('R 1', secretKey) }],
    ['no id', { KEY_ROOT_KEYS: secretKey.toString('base64') }],
    ['a repeated id', { KEY_ROOT_KEYS: `${rootEntry('r1')},${rootEntry('r1')}` }],
    ['a key of one repeated byte', { KEY_ROOT_KEYS: rootEntry('r1', Buffer.alloc(32, 7)) }],
  ])('refuses %s, never printing a key', (_name, extra) => {
    const message = messageOf(() =>
      keyManagementFrom({ KEY_MANAGEMENT: 'sealed-root-key', ...extra }, TEST, clock),
    );
    expect(message).toMatch(/^Key management: /);
    expect(message).not.toContain(secretKey.toString('base64').slice(0, 12));
  });
});

/** A KMS stand-in: checks SigV4 and the target, and keeps the encryption context honest. */
class FakeKms {
  readonly hmacKey = randomBytes(32);
  readonly calls: string[] = [];
  down = false;
  #server: Server | undefined;

  async start(): Promise<URL> {
    this.#server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        const target = String(request.headers['x-amz-target']);
        this.calls.push(target);
        const url = new URL(request.url!, `http://${request.headers.host}`);
        const expected = signRequest({
          service: 'kms',
          region: 'ap-southeast-2',
          credentials: { accessKeyId: 'AKIA-TEST', secretAccessKey: 'kms-secret-not-real' },
          now: NOW,
          method: 'POST',
          url,
          headers: {
            'content-type': String(request.headers['content-type']),
            'x-amz-target': target,
          },
          payloadHash: createHash('sha256').update(body).digest('hex'),
        });
        const reply = (status: number, value: object): void => {
          response.writeHead(status, { 'content-type': 'application/x-amz-json-1.1' });
          response.end(JSON.stringify(value));
        };
        if (this.down) return reply(500, { __type: 'KMSInternalException', message: 'detail' });
        if (expected.authorization !== request.headers.authorization) {
          return reply(400, { __type: 'InvalidSignatureException' });
        }
        const input = JSON.parse(body) as Record<string, unknown>;
        if (target === 'TrentService.Encrypt') {
          const blob = Buffer.from(
            JSON.stringify({ k: input.KeyId, c: input.EncryptionContext, p: input.Plaintext }),
          ).toString('base64');
          return reply(200, { CiphertextBlob: blob, KeyId: input.KeyId });
        }
        if (target === 'TrentService.Decrypt') {
          const inner = JSON.parse(
            Buffer.from(String(input.CiphertextBlob), 'base64').toString(),
          ) as { k: unknown; c: unknown; p: string };
          if (
            JSON.stringify(inner.c) !== JSON.stringify(input.EncryptionContext) ||
            inner.k !== input.KeyId
          ) {
            return reply(400, { __type: 'InvalidCiphertextException' });
          }
          return reply(200, { Plaintext: inner.p });
        }
        if (target === 'TrentService.GenerateMac') {
          const mac = createHmac('sha256', this.hmacKey)
            .update(Buffer.from(String(input.Message), 'base64'))
            .digest('base64');
          return reply(200, { Mac: mac, KeyId: input.KeyId, MacAlgorithm: 'HMAC_SHA_256' });
        }
        return reply(400, { __type: 'UnknownOperationException' });
      });
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
    return new URL(`http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`);
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.#server!.close(() => resolve()));
  }
}

describe('key management: AWS KMS', () => {
  const kms = new FakeKms();
  let env: Record<string, string>;
  beforeAll(async () => {
    const endpoint = await kms.start();
    env = {
      KEY_MANAGEMENT: 'aws-kms',
      AWS_KMS_REGION: 'ap-southeast-2',
      AWS_KMS_KEY_ID: 'alias/drive-subject-keys',
      AWS_KMS_HMAC_KEY_ID: 'alias/drive-stack-secrets',
      AWS_KMS_ENDPOINT: endpoint.toString(),
      AWS_ACCESS_KEY_ID: 'AKIA-TEST',
      AWS_SECRET_ACCESS_KEY: 'kms-secret-not-real',
    };
  });
  afterAll(() => kms.stop());
  beforeEach(() => {
    kms.down = false;
    kms.calls.length = 0;
  });

  it.each(MARKETS)('wraps with Encrypt and unwraps with Decrypt for Market %s', async (market) => {
    const { wrapper } = keyManagementFrom(env, TEST, clock);
    const dataKey = randomBytes(32);
    const wrapped = await wrapper.wrap(binding(market), dataKey);
    expect(wrapped.wrappingKeyId).toBe('aws-kms:alias/drive-subject-keys');
    expect(wrapped.wrappedKey).toMatch(/^kms1\.[A-Za-z0-9_-]+$/);
    expect(Buffer.from(await wrapper.unwrap(binding(market), wrapped))).toEqual(dataKey);
    expect(kms.calls).toEqual(['TrentService.Encrypt', 'TrentService.Decrypt']);
  });

  it('binds the row as encryption context: a moved key does not unwrap', async () => {
    const { wrapper } = keyManagementFrom(env, TEST, clock);
    const wrapped = await wrapper.wrap(binding('AU'), randomBytes(32));
    await expect(wrapper.unwrap(binding('ZZ'), wrapped)).rejects.toBeInstanceOf(
      SubjectKeyIntegrityError,
    );
    await expect(
      wrapper.unwrap(binding('AU'), { ...wrapped, wrappingKeyId: 'root:r1' }),
    ).rejects.toBeInstanceOf(SubjectKeyIntegrityError);
  });

  it('fails closed when KMS fails, without its answer', async () => {
    kms.down = true;
    const keys = keyManagementFrom(env, TEST, clock);
    const error = await keys.wrapper.wrap(binding('AU'), randomBytes(32)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KmsUnavailableError);
    expect((error as Error).message).not.toContain('detail');
    await expect(keys.stackSecrets()).rejects.toBeInstanceOf(KmsUnavailableError);
  });

  it('reports an outage on unwrap as an outage, not as tampering', async () => {
    const keys = keyManagementFrom(env, TEST, clock);
    const wrapped = await keys.wrapper.wrap(binding('AU'), randomBytes(32));
    kms.down = true;
    await expect(keys.wrapper.unwrap(binding('AU'), wrapped)).rejects.toBeInstanceOf(
      KmsUnavailableError,
    );
  });

  it('refuses a request KMS cannot verify (wrong secret)', async () => {
    const keys = keyManagementFrom({ ...env, AWS_SECRET_ACCESS_KEY: 'other' }, TEST, clock);
    await expect(keys.wrapper.wrap(binding('AU'), randomBytes(32))).rejects.toBeInstanceOf(
      KmsUnavailableError,
    );
  });

  it('derives the stack secrets from one GenerateMac, the same in every process', async () => {
    const a = await keyManagementFrom(env, TEST, clock).stackSecrets();
    const b = await keyManagementFrom(env, TEST, clock).stackSecrets();
    expect(kms.calls).toEqual(['TrentService.GenerateMac', 'TrentService.GenerateMac']);
    expect(Buffer.from(a.secret('platform.rate-limit'))).toEqual(
      Buffer.from(b.secret('platform.rate-limit')),
    );
    expect(Buffer.from(a.secret('platform.rate-limit'))).not.toEqual(
      Buffer.from(a.secret('identity.throttle')),
    );
  });

  it.each([
    ['a missing key id', { AWS_KMS_KEY_ID: '' }],
    ['a missing secret', { AWS_SECRET_ACCESS_KEY: '' }],
    ['an http endpoint in production', {}],
    ['an endpoint with a path', { AWS_KMS_ENDPOINT: 'https://kms.example/x' }],
  ])('refuses %s, never printing the secret', (_name, change) => {
    const message = messageOf(() => keyManagementFrom({ ...env, ...change }, PROD, clock));
    expect(message).toMatch(/^Key management: /);
    expect(message).not.toContain('kms-secret-not-real');
  });

  it('uses the regional https endpoint by default', () => {
    const rest = Object.fromEntries(
      Object.entries(env).filter(([name]) => name !== 'AWS_KMS_ENDPOINT'),
    );
    expect(keyManagementFrom(rest, PROD, clock).kind).toBe('aws-kms');
  });
});
