import { createHash, createHmac } from 'node:crypto';
import type { Temporal } from '@mondapac-drive/shared-kernel';

/**
 * AWS Signature Version 4 (header and query-string forms), as S3-compatible stores (AWS S3,
 * Cloudflare R2, MinIO and others) and AWS KMS accept it. Written here rather than taking the
 * AWS SDK: two services, a handful of calls, no new dependency tree. Checked against the worked
 * examples of the AWS S3 documentation (aws-sigv4.spec.ts).
 *
 * The secret key and the derived signing key are never logged or returned.
 */

export interface AwsCredentials {
  readonly accessKeyId: string;
  /** Never logged. */
  readonly secretAccessKey: string;
  /** Temporary credentials only. */
  readonly sessionToken?: string;
}

export interface SigningScope {
  readonly service: string;
  readonly region: string;
  readonly credentials: AwsCredentials;
  /** When the request is signed: from the injected Clock, never the wall clock. */
  readonly now: Temporal.Instant;
}

export interface RequestToSign extends SigningScope {
  readonly method: string;
  readonly url: URL;
  /** Headers to send and sign (besides host, x-amz-date and the token, which are added). */
  readonly headers: Readonly<Record<string, string>>;
  /** The SHA-256 hex of the body, or `UNSIGNED-PAYLOAD`. */
  readonly payloadHash: string;
}

export const EMPTY_PAYLOAD_HASH = createHash('sha256').update('').digest('hex');

export function sha256Hex(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** RFC 3986 encoding, as SigV4 wants it: only A-Z a-z 0-9 - _ . ~ stay. */
export function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/** `20130524T000000Z` and `20130524`. */
function stamps(now: Temporal.Instant): { amzDate: string; day: string } {
  const iso = now.toString({ smallestUnit: 'second' }); // 2013-05-24T00:00:00Z
  const amzDate = iso.replace(/[-:]/g, '');
  return { amzDate, day: amzDate.slice(0, 8) };
}

/** The path, each segment encoded once (S3 style; KMS only ever signs `/`). */
function canonicalPath(url: URL): string {
  const raw = url.pathname === '' ? '/' : url.pathname;
  return raw
    .split('/')
    .map((segment) => uriEncode(decodeURIComponent(segment)))
    .join('/');
}

function canonicalQuery(url: URL): string {
  const pairs = [...url.searchParams.entries()].map(([k, v]) => [uriEncode(k), uriEncode(v)]);
  pairs.sort(([ak, av], [bk, bv]) => (ak === bk ? (av! < bv! ? -1 : 1) : ak! < bk! ? -1 : 1));
  return pairs.map(([k, v]) => `${k}=${v}`).join('&');
}

function hostOf(url: URL): string {
  return url.host; // includes a non-default port, as the Host header does
}

function signingKey(scope: SigningScope, day: string): Buffer {
  const kDate = createHmac('sha256', `AWS4${scope.credentials.secretAccessKey}`)
    .update(day)
    .digest();
  const kRegion = createHmac('sha256', kDate).update(scope.region).digest();
  const kService = createHmac('sha256', kRegion).update(scope.service).digest();
  return createHmac('sha256', kService).update('aws4_request').digest();
}

function signatureOf(
  scope: SigningScope,
  day: string,
  amzDate: string,
  canonicalRequest: string,
): string {
  const credentialScope = `${day}/${scope.region}/${scope.service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');
  const key = signingKey(scope, day);
  try {
    return createHmac('sha256', key).update(stringToSign).digest('hex');
  } finally {
    key.fill(0);
  }
}

/**
 * Signs a request in the header form. Returns every header to send: the caller's, `host`,
 * `x-amz-date`, `x-amz-security-token` for temporary credentials, and `authorization`.
 */
export function signRequest(request: RequestToSign): Record<string, string> {
  const { amzDate, day } = stamps(request.now);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    headers[name.toLowerCase()] = value.trim().replace(/\s+/g, ' ');
  }
  headers.host = hostOf(request.url);
  headers['x-amz-date'] = amzDate;
  if (request.credentials.sessionToken !== undefined) {
    headers['x-amz-security-token'] = request.credentials.sessionToken;
  }
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(';');
  const canonicalRequest = [
    request.method,
    canonicalPath(request.url),
    canonicalQuery(request.url),
    names.map((name) => `${name}:${headers[name]}\n`).join(''),
    signedHeaders,
    request.payloadHash,
  ].join('\n');
  const signature = signatureOf(request, day, amzDate, canonicalRequest);
  headers.authorization =
    `AWS4-HMAC-SHA256 Credential=${request.credentials.accessKeyId}/${day}/` +
    `${request.region}/${request.service}/aws4_request, SignedHeaders=${signedHeaders}, ` +
    `Signature=${signature}`;
  return headers;
}

/**
 * A presigned URL (query-string form) for a GET with no body, valid for `expiresSeconds`
 * (1 to 604800, the SigV4 maximum; callers keep it far shorter). Only `host` is signed.
 */
export function presignUrl(
  scope: SigningScope & { readonly method: string; readonly url: URL },
  expiresSeconds: number,
): URL {
  if (!Number.isInteger(expiresSeconds) || expiresSeconds < 1 || expiresSeconds > 604_800) {
    throw new RangeError('A presigned URL lives 1 to 604800 seconds');
  }
  const { amzDate, day } = stamps(scope.now);
  const url = new URL(scope.url.toString());
  url.searchParams.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256');
  url.searchParams.set(
    'X-Amz-Credential',
    `${scope.credentials.accessKeyId}/${day}/${scope.region}/${scope.service}/aws4_request`,
  );
  url.searchParams.set('X-Amz-Date', amzDate);
  url.searchParams.set('X-Amz-Expires', String(expiresSeconds));
  if (scope.credentials.sessionToken !== undefined) {
    url.searchParams.set('X-Amz-Security-Token', scope.credentials.sessionToken);
  }
  url.searchParams.set('X-Amz-SignedHeaders', 'host');
  const canonicalRequest = [
    scope.method,
    canonicalPath(url),
    canonicalQuery(url),
    `host:${hostOf(url)}\n`,
    'host',
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  url.searchParams.set('X-Amz-Signature', signatureOf(scope, day, amzDate, canonicalRequest));
  // URLSearchParams encodes `/` in the credential as %2F, which SigV4 expects.
  return url;
}
