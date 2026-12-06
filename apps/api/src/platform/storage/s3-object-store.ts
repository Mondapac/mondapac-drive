import type { Clock } from '@mondapac-drive/shared-kernel';
import { Temporal } from '@mondapac-drive/shared-kernel';
import {
  EMPTY_PAYLOAD_HASH,
  presignUrl,
  sha256Hex,
  signRequest,
  type AwsCredentials,
} from './aws-sigv4';
import {
  assertObjectKey,
  isValidObjectKey,
  MAX_SIGNED_GET_SECONDS,
  ObjectStoreUnavailableError,
  type ObjectStore,
  type StoredObject,
} from './object-store';

/**
 * How objects are encrypted at rest. `AES256` and `aws:kms` ask the store for it on every write
 * (AWS S3, MinIO with a KMS); `provider` is for a store that always encrypts and refuses the
 * header (Cloudflare R2). Production requires one of them (storage.module.ts).
 */
export type ServerSideEncryption =
  | { readonly kind: 'AES256' }
  | { readonly kind: 'aws:kms'; readonly keyId?: string }
  | { readonly kind: 'provider' }
  | { readonly kind: 'none' };

export interface S3ObjectStoreConfig {
  /** Scheme, host and optional port; no path. */
  readonly endpoint: URL;
  readonly region: string;
  readonly bucket: string;
  readonly credentials: AwsCredentials;
  /** `https://host/bucket/key` when true, `https://bucket.host/key` when false. */
  readonly pathStyle: boolean;
  readonly serverSideEncryption: ServerSideEncryption;
  /** Per request, connection to last byte. */
  readonly timeoutMs: number;
}

type Fetch = typeof fetch;

const LIST_PAGE = 1000;

/** The largest object read back: courier documents and proof photos are a few MB. */
export const MAX_OBJECT_BYTES = 32 * 1024 * 1024;

/**
 * The deployed object store: any S3-compatible service (AWS S3 in ap-southeast-2, Cloudflare R2,
 * MinIO). Requests are signed with SigV4 by hand (aws-sigv4.ts). Every failure, a timeout or an
 * unexpected status, is {@link ObjectStoreUnavailableError}; the store's answer body is never
 * passed on (it can echo the request). A missing key is `null` on read and not an error on
 * delete: the credentials need `s3:ListBucket`, without which S3 answers 403 for a missing key.
 */
export class S3ObjectStore implements ObjectStore {
  readonly #config: S3ObjectStoreConfig;

  constructor(
    config: S3ObjectStoreConfig,
    private readonly clock: Clock,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    if (config.endpoint.pathname !== '/' || config.endpoint.search !== '') {
      throw new TypeError('The object store endpoint has no path or query');
    }
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) {
      throw new TypeError('Invalid bucket name');
    }
    // A dotted bucket name does not match the store's wildcard certificate as a host name.
    if (!config.pathStyle && config.bucket.includes('.')) {
      throw new TypeError('A dotted bucket name needs path-style addressing');
    }
    this.#config = config;
  }

  /** The URL of the bucket root (`/` path) or of an object. */
  #urlOf(key?: string): URL {
    const { endpoint, bucket, pathStyle } = this.#config;
    const base = pathStyle
      ? new URL(`${endpoint.protocol}//${endpoint.host}/${bucket}/`)
      : new URL(`${endpoint.protocol}//${bucket}.${endpoint.host}/`);
    if (key === undefined) return base;
    assertObjectKey(key);
    // A valid key holds only letters, digits, `_`, `-` and `/`: nothing to encode.
    return new URL(key, base);
  }

  async #send(
    method: string,
    url: URL,
    body: Buffer | null,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const payloadHash = body === null ? EMPTY_PAYLOAD_HASH : sha256Hex(body);
    const headers = signRequest({
      service: 's3',
      region: this.#config.region,
      credentials: this.#config.credentials,
      now: this.clock.now(),
      method,
      url,
      headers: { ...extraHeaders, 'x-amz-content-sha256': payloadHash },
      payloadHash,
    });
    delete headers.host; // fetch sets it from the URL; the signed value is the same
    try {
      return await this.fetchImpl(url, {
        method,
        headers,
        body: body === null ? undefined : new Uint8Array(body),
        redirect: 'error',
        signal: AbortSignal.timeout(this.#config.timeoutMs),
      });
    } catch {
      // A network error or the timeout; the cause may name the host or the request.
      throw new ObjectStoreUnavailableError();
    }
  }

  #encryptionHeaders(): Record<string, string> {
    const sse = this.#config.serverSideEncryption;
    switch (sse.kind) {
      case 'AES256':
        return { 'x-amz-server-side-encryption': 'AES256' };
      case 'aws:kms':
        return {
          'x-amz-server-side-encryption': 'aws:kms',
          ...(sse.keyId === undefined
            ? {}
            : { 'x-amz-server-side-encryption-aws-kms-key-id': sse.keyId }),
        };
      case 'provider':
      case 'none':
        return {};
    }
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    const response = await this.#send('PUT', this.#urlOf(key), bytes, {
      'content-type': 'application/octet-stream',
      ...this.#encryptionHeaders(),
    });
    await drain(response);
    if (response.status !== 200) throw new ObjectStoreUnavailableError();
  }

  async get(key: string): Promise<Buffer | null> {
    const response = await this.#send('GET', this.#urlOf(key), null);
    if (response.status === 404) {
      await drain(response);
      return null;
    }
    if (response.status !== 200) {
      await drain(response);
      throw new ObjectStoreUnavailableError();
    }
    if (Number(response.headers.get('content-length') ?? '0') > MAX_OBJECT_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new ObjectStoreUnavailableError();
    }
    try {
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_OBJECT_BYTES) throw new Error('too large');
      return bytes;
    } catch {
      throw new ObjectStoreUnavailableError();
    }
  }

  async delete(key: string): Promise<void> {
    const response = await this.#send('DELETE', this.#urlOf(key), null);
    await drain(response);
    if (response.status !== 204 && response.status !== 200 && response.status !== 404) {
      throw new ObjectStoreUnavailableError();
    }
  }

  async list(prefix: string, limit: number, after?: string): Promise<StoredObject[]> {
    assertObjectKey(prefix);
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('limit is a positive integer');
    const found: StoredObject[] = [];
    let startAfter = after;
    for (;;) {
      const url = this.#urlOf();
      url.searchParams.set('list-type', '2');
      url.searchParams.set('prefix', `${prefix}/`);
      url.searchParams.set('max-keys', String(Math.min(LIST_PAGE, limit - found.length)));
      if (startAfter !== undefined) url.searchParams.set('start-after', startAfter);
      const response = await this.#send('GET', url, null);
      if (response.status !== 200) {
        await drain(response);
        throw new ObjectStoreUnavailableError();
      }
      let page: ListPage;
      try {
        page = parseListPage(await response.text());
      } catch {
        throw new ObjectStoreUnavailableError();
      }
      for (const object of page.objects) {
        // A key some other writer put there (with a dot, say) is not ours to report.
        if (isValidObjectKey(object.key) && found.length < limit) found.push(object);
      }
      const last = page.objects.at(-1)?.key;
      if (!page.truncated || last === undefined || found.length >= limit) return found;
      // A store that does not move forward would loop for ever.
      if (startAfter !== undefined && last <= startAfter) throw new ObjectStoreUnavailableError();
      startAfter = last;
    }
  }

  signedGetUrl(key: string, ttlSeconds: number): Promise<string | null> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_SIGNED_GET_SECONDS) {
      return Promise.reject(
        new RangeError(`A signed read lives 1 to ${MAX_SIGNED_GET_SECONDS} seconds`),
      );
    }
    const url = presignUrl(
      {
        service: 's3',
        region: this.#config.region,
        credentials: this.#config.credentials,
        now: this.clock.now(),
        method: 'GET',
        url: this.#urlOf(key),
      },
      ttlSeconds,
    );
    return Promise.resolve(url.toString());
  }
}

/** Reads and drops an answer's body, so the connection can be reused. */
async function drain(response: Response): Promise<void> {
  await response.arrayBuffer().catch(() => undefined);
}

interface ListPage {
  readonly objects: StoredObject[];
  readonly truncated: boolean;
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/**
 * The few fields of a ListObjectsV2 answer this store needs. Not a general XML parser: S3's
 * answer is flat, and a key that holds anything but our key alphabet is dropped by the caller.
 */
export function parseListPage(xml: string): ListPage {
  if (!xml.includes('<ListBucketResult')) throw new Error('not a listing');
  const objects: StoredObject[] = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const body = match[1]!;
    const key = /<Key>([^<]*)<\/Key>/.exec(body)?.[1];
    const modified = /<LastModified>([^<]*)<\/LastModified>/.exec(body)?.[1];
    if (key === undefined || modified === undefined) throw new Error('incomplete entry');
    objects.push({
      key: key.replace(/&(amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity]!),
      writtenAt: Temporal.Instant.from(modified),
    });
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  return { objects, truncated };
}
