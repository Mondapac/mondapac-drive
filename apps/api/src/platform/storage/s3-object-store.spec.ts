import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Temporal } from '@mondapac-drive/shared-kernel';
import { signRequest } from './aws-sigv4';
import { ObjectStoreUnavailableError } from './object-store';
import { objectStoreChoice, ObjectStoreConfigError } from './object-store-config';
import { parseListPage, S3ObjectStore, type S3ObjectStoreConfig } from './s3-object-store';
import { objectStoreFor } from './storage.module';

const NOW = Temporal.Instant.from('2026-12-07T03:00:00Z');
const clock = { now: () => NOW };
const credentials = { accessKeyId: 'test-access', secretAccessKey: 'test-secret-not-real' };

interface Recorded {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
}

/**
 * A small S3 stand-in: checks each request's SigV4 signature (recomputed from what it received),
 * keeps objects in memory and answers as S3 does. The signer itself is checked against AWS's
 * own examples in aws-sigv4.spec.ts.
 */
class FakeS3 {
  readonly objects = new Map<string, Buffer>();
  readonly requests: Recorded[] = [];
  failWith: number | null = null;
  pageSize = 1000;
  #server: Server | undefined;

  async start(): Promise<URL> {
    this.#server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const body = Buffer.concat(chunks);
        const url = new URL(request.url!, `http://${request.headers.host}`);
        this.requests.push({
          method: request.method!,
          path: url.pathname,
          headers: request.headers,
        });
        if (!this.#signatureHolds(request, url)) {
          response.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
          return;
        }
        if (this.failWith !== null) {
          response.writeHead(this.failWith).end('<Error>secret detail</Error>');
          return;
        }
        const key = url.pathname.replace(/^\/drive-test\/?/, '');
        if (request.method === 'PUT') {
          this.objects.set(key, body);
          response.writeHead(200).end();
        } else if (request.method === 'GET' && key === '') {
          response.writeHead(200).end(this.#listing(url));
        } else if (request.method === 'GET') {
          const found = this.objects.get(key);
          if (found === undefined) response.writeHead(404).end('<Error>NoSuchKey</Error>');
          else response.writeHead(200).end(found);
        } else if (request.method === 'DELETE') {
          this.objects.delete(key);
          response.writeHead(204).end();
        } else {
          response.writeHead(405).end();
        }
      });
    });
    await new Promise<void>((resolve) => this.#server!.listen(0, '127.0.0.1', resolve));
    return new URL(`http://127.0.0.1:${(this.#server.address() as AddressInfo).port}/`);
  }

  stop(): Promise<void> {
    return new Promise((resolve) => this.#server!.close(() => resolve()));
  }

  #signatureHolds(request: IncomingMessage, url: URL): boolean {
    const authorization = request.headers.authorization ?? '';
    const signed = /SignedHeaders=([^,]+)/.exec(authorization)?.[1]?.split(';') ?? [];
    const headers: Record<string, string> = {};
    for (const name of signed) {
      if (name === 'host' || name === 'x-amz-date') continue;
      headers[name] = String(request.headers[name]);
    }
    const expected = signRequest({
      service: 's3',
      region: 'ap-southeast-2',
      credentials,
      now: NOW,
      method: request.method!,
      url,
      headers,
      payloadHash: String(request.headers['x-amz-content-sha256']),
    });
    return expected.authorization === authorization;
  }

  #listing(url: URL): string {
    const prefix = url.searchParams.get('prefix') ?? '';
    const after = url.searchParams.get('start-after') ?? '';
    const max = Math.min(Number(url.searchParams.get('max-keys')), this.pageSize);
    const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
    const page = keys.slice(0, max);
    return (
      '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>' +
      `<IsTruncated>${keys.length > page.length}</IsTruncated>` +
      page
        .map(
          (k) =>
            `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key>` +
            '<LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents>',
        )
        .join('') +
      '</ListBucketResult>'
    );
  }
}

describe('S3ObjectStore (against a signature-checking S3 stand-in)', () => {
  const s3 = new FakeS3();
  let config: S3ObjectStoreConfig;
  let store: S3ObjectStore;

  beforeAll(async () => {
    const endpoint = await s3.start();
    config = {
      endpoint,
      region: 'ap-southeast-2',
      bucket: 'drive-test',
      credentials,
      pathStyle: true,
      serverSideEncryption: { kind: 'AES256' },
      timeoutMs: 2000,
    };
    store = new S3ObjectStore(config, clock);
  });
  afterAll(() => s3.stop());
  beforeEach(() => {
    s3.objects.clear();
    s3.requests.length = 0;
    s3.failWith = null;
    s3.pageSize = 1000;
  });

  // The Market is only a key segment to the store: each Market's files stay under its own prefix.
  it.each(['AU', 'ZZ'])('writes, reads and deletes an object of Market %s', async (market) => {
    await store.put(`${market}/docs/c1/licence`, Buffer.from('bytes-1'));
    expect((await store.get(`${market}/docs/c1/licence`))?.toString()).toBe('bytes-1');
    await store.delete(`${market}/docs/c1/licence`);
    expect(await store.get(`${market}/docs/c1/licence`)).toBeNull();
    await expect(store.delete(`${market}/docs/c1/licence`)).resolves.toBeUndefined();
  });

  it('asks for encryption at rest on every write', async () => {
    await store.put('AU/p/1', Buffer.from('x'));
    expect(s3.requests[0]!.headers['x-amz-server-side-encryption']).toBe('AES256');

    const kms = new S3ObjectStore(
      { ...config, serverSideEncryption: { kind: 'aws:kms', keyId: 'alias/drive-files' } },
      clock,
    );
    await kms.put('AU/p/2', Buffer.from('x'));
    expect(s3.requests[1]!.headers['x-amz-server-side-encryption']).toBe('aws:kms');
    expect(s3.requests[1]!.headers['x-amz-server-side-encryption-aws-kms-key-id']).toBe(
      'alias/drive-files',
    );

    const r2 = new S3ObjectStore({ ...config, serverSideEncryption: { kind: 'provider' } }, clock);
    await r2.put('AU/p/3', Buffer.from('x'));
    expect(s3.requests[2]!.headers['x-amz-server-side-encryption']).toBeUndefined();
  });

  it('lists in key order under the prefix, after a key, across pages, up to the limit', async () => {
    s3.pageSize = 2;
    for (const key of ['ZZ/docs/a', 'AU/docs/c', 'AU/docs/a', 'AU/docs/b', 'AU/docx/z']) {
      await store.put(key, Buffer.from('x'));
    }
    const listed = await store.list('AU/docs', 10);
    expect(listed.map((o) => o.key)).toEqual(['AU/docs/a', 'AU/docs/b', 'AU/docs/c']);
    expect(listed[0]!.writtenAt.equals(Temporal.Instant.from('2026-12-01T10:00:00Z'))).toBe(true);
    expect((await store.list('AU/docs', 2, 'AU/docs/a')).map((o) => o.key)).toEqual([
      'AU/docs/b',
      'AU/docs/c',
    ]);
    expect(await store.list('AU/docs', 1)).toHaveLength(1);
  });

  it('answers "unavailable" when a listing does not move forward', async () => {
    const stuck = new S3ObjectStore(config, clock, () =>
      Promise.resolve(
        new Response(
          '<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>AU/docs/a</Key>' +
            '<LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents></ListBucketResult>',
          { status: 200 },
        ),
      ),
    );
    await expect(stuck.list('AU/docs', 10, 'AU/docs/a')).rejects.toBeInstanceOf(
      ObjectStoreUnavailableError,
    );
  });

  it('refuses a dotted bucket with virtual-hosted addressing', () => {
    expect(
      () => new S3ObjectStore({ ...config, bucket: 'drive.files', pathStyle: false }, clock),
    ).toThrow(TypeError);
  });

  it('leaves out a key that is not in the key alphabet', async () => {
    s3.objects.set('AU/docs/evil.jpg', Buffer.from('x'));
    s3.objects.set('AU/docs/ok', Buffer.from('x'));
    expect((await store.list('AU/docs', 10)).map((o) => o.key)).toEqual(['AU/docs/ok']);
  });

  it.each([403, 500, 503])('answers "unavailable" for a %i, never the body', async (status) => {
    s3.failWith = status;
    for (const call of [
      () => store.put('AU/p/1', Buffer.from('x')),
      () => store.get('AU/p/1'),
      () => store.delete('AU/p/1'),
      () => store.list('AU/p', 5),
    ]) {
      const error = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ObjectStoreUnavailableError);
      expect((error as Error).message).not.toContain('secret detail');
    }
  });

  it('answers "unavailable" when the store cannot be reached or a signature is wrong', async () => {
    const down = new S3ObjectStore(
      { ...config, endpoint: new URL('http://127.0.0.1:1/'), timeoutMs: 500 },
      clock,
    );
    await expect(down.get('AU/p/1')).rejects.toBeInstanceOf(ObjectStoreUnavailableError);
    const wrongKey = new S3ObjectStore(
      { ...config, credentials: { ...credentials, secretAccessKey: 'other' } },
      clock,
    );
    await expect(wrongKey.put('AU/p/1', Buffer.from('x'))).rejects.toBeInstanceOf(
      ObjectStoreUnavailableError,
    );
  });

  it('refuses a key outside the alphabet before any request', async () => {
    await expect(store.get('../etc')).rejects.toThrow('invalid object key');
    expect(s3.requests).toHaveLength(0);
  });

  it('signs a short-lived read link that the store accepts', async () => {
    await store.put('AU/proof/d1/photo', Buffer.from('jpeg'));
    const link = (await store.signedGetUrl('AU/proof/d1/photo', 120))!;
    const url = new URL(link);
    expect(url.pathname).toBe('/drive-test/AU/proof/d1/photo');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('120');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261207T030000Z');
    expect(link).not.toContain('test-secret-not-real');
    await expect(store.signedGetUrl('AU/proof/d1/photo', 301)).rejects.toThrow(RangeError);
    await expect(store.signedGetUrl('AU/proof/d1/photo', 0)).rejects.toThrow(RangeError);
  });

  it('uses the virtual-hosted form when path style is off', async () => {
    const hosted = new S3ObjectStore(
      { ...config, endpoint: new URL('https://s3.ap-southeast-2.amazonaws.com'), pathStyle: false },
      clock,
    );
    const link = new URL((await hosted.signedGetUrl('AU/p/1', 60))!);
    expect(link.host).toBe('drive-test.s3.ap-southeast-2.amazonaws.com');
    expect(link.pathname).toBe('/AU/p/1');
  });
});

describe('parseListPage', () => {
  it('refuses an answer that is not a listing', () => {
    expect(() => parseListPage('<Error/>')).toThrow();
  });
  it('decodes XML entities in keys', () => {
    const page = parseListPage(
      '<ListBucketResult><Contents><Key>a&amp;b</Key>' +
        '<LastModified>2026-12-01T10:00:00.000Z</LastModified></Contents></ListBucketResult>',
    );
    expect(page.objects[0]!.key).toBe('a&b');
    expect(page.truncated).toBe(false);
  });
});

describe('choosing the object store', () => {
  const dev = { nodeEnv: 'development', nodeEnvExplicit: true, objectStoreDir: null } as const;
  const prod = { nodeEnv: 'production', nodeEnvExplicit: true, objectStoreDir: null } as const;
  const s3Env = {
    OBJECT_STORE_BUCKET: 'drive-au-files',
    OBJECT_STORE_ENDPOINT: 'https://s3.ap-southeast-2.amazonaws.com',
    OBJECT_STORE_REGION: 'ap-southeast-2',
    OBJECT_STORE_ACCESS_KEY_ID: 'AKIA-TEST',
    OBJECT_STORE_SECRET_ACCESS_KEY: 'secret-value-never-printed',
    OBJECT_STORE_SSE: 'AES256',
  };

  it('is none, or the disk stand-in, without a bucket', () => {
    expect(objectStoreChoice({}, dev).kind).toBe('none');
    expect(objectStoreChoice({}, prod).kind).toBe('none');
    expect(objectStoreChoice({}, { ...dev, objectStoreDir: '/tmp/x' }).kind).toBe('disk');
  });

  it('refuses the disk stand-in in production, or when NODE_ENV was left unset', () => {
    expect(() => objectStoreChoice({}, { ...prod, objectStoreDir: '/tmp/x' })).toThrow(
      ObjectStoreConfigError,
    );
    expect(() =>
      objectStoreChoice({}, { ...dev, nodeEnvExplicit: false, objectStoreDir: '/tmp/x' }),
    ).toThrow(ObjectStoreConfigError);
  });

  it('builds the S3 store for production settings', () => {
    const choice = objectStoreChoice(s3Env, prod);
    expect(choice.kind).toBe('s3');
    expect(objectStoreFor({ ...prod } as never, clock, s3Env)).toBeInstanceOf(S3ObjectStore);
  });

  it.each([
    ['an http endpoint', { OBJECT_STORE_ENDPOINT: 'http://minio:9000' }],
    ['no encryption named', { OBJECT_STORE_SSE: undefined }],
    ['encryption off', { OBJECT_STORE_SSE: 'none' }],
    ['a missing secret', { OBJECT_STORE_SECRET_ACCESS_KEY: undefined }],
    ['an endpoint with a path', { OBJECT_STORE_ENDPOINT: 'https://h.example/bucket' }],
    ['an endpoint with credentials', { OBJECT_STORE_ENDPOINT: 'https://u:p@h.example' }],
    ['a bad bucket', { OBJECT_STORE_BUCKET: 'Bad_Bucket' }],
    ['a KMS key without aws:kms', { OBJECT_STORE_SSE_KMS_KEY_ID: 'alias/x' }],
  ])('refuses %s in production, never printing the secret', (_name, change) => {
    const error = (() => {
      try {
        objectStoreChoice({ ...s3Env, ...change }, prod);
      } catch (e) {
        return e as Error;
      }
      return null;
    })();
    expect(error).toBeInstanceOf(ObjectStoreConfigError);
    expect(error!.message).not.toContain('secret-value-never-printed');
  });

  it('allows a local http store without encryption in an explicit development run', () => {
    const choice = objectStoreChoice(
      { ...s3Env, OBJECT_STORE_ENDPOINT: 'http://localhost:9000', OBJECT_STORE_SSE: undefined },
      dev,
    );
    expect(choice.kind === 's3' && choice.config.serverSideEncryption.kind).toBe('none');
  });

  it('refuses both stores at once, and S3 settings without a bucket', () => {
    expect(() => objectStoreChoice(s3Env, { ...dev, objectStoreDir: '/tmp/x' })).toThrow(
      ObjectStoreConfigError,
    );
    expect(() => objectStoreChoice({ OBJECT_STORE_REGION: 'auto' }, dev)).toThrow(
      'OBJECT_STORE_REGION set without OBJECT_STORE_BUCKET',
    );
  });
});
