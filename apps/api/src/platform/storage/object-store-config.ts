import type { AppConfig } from '../config/app-config';
import type { S3ObjectStoreConfig, ServerSideEncryption } from './s3-object-store';

/** The object store's settings are wrong; the message names the variable, never its value. */
export class ObjectStoreConfigError extends Error {
  override readonly name = 'ObjectStoreConfigError';
  constructor(reason: string) {
    super(`Object store: ${reason}`);
  }
}

export type ObjectStoreChoice =
  | { readonly kind: 'none' }
  | { readonly kind: 'disk'; readonly dir: string }
  | { readonly kind: 's3'; readonly config: S3ObjectStoreConfig };

type Env = Readonly<Record<string, string | undefined>>;

const S3_VARIABLES = [
  'OBJECT_STORE_ENDPOINT',
  'OBJECT_STORE_REGION',
  'OBJECT_STORE_ACCESS_KEY_ID',
  'OBJECT_STORE_SECRET_ACCESS_KEY',
  'OBJECT_STORE_SESSION_TOKEN',
  'OBJECT_STORE_SSE',
  'OBJECT_STORE_SSE_KMS_KEY_ID',
  'OBJECT_STORE_PATH_STYLE',
  'OBJECT_STORE_TIMEOUT_MS',
] as const;

const set = (value: string | undefined): value is string => value !== undefined && value !== '';

/**
 * Chooses the object store from the environment:
 *
 * - `OBJECT_STORE_BUCKET` set: the S3-compatible store, with `OBJECT_STORE_ENDPOINT`,
 *   `OBJECT_STORE_REGION`, `OBJECT_STORE_ACCESS_KEY_ID`, `OBJECT_STORE_SECRET_ACCESS_KEY`
 *   (all required), `OBJECT_STORE_SESSION_TOKEN`, `OBJECT_STORE_SSE` (`AES256`, `aws:kms`,
 *   `provider` or `none`), `OBJECT_STORE_SSE_KMS_KEY_ID` (with `aws:kms`),
 *   `OBJECT_STORE_PATH_STYLE` (`true` by default) and `OBJECT_STORE_TIMEOUT_MS` (10000).
 * - else `OBJECT_STORE_DIR` (already in {@link AppConfig}): the local disk stand-in.
 * - else none: every call answers "unavailable".
 *
 * In production (anything but an explicit `development` or `test` run) the disk stand-in is
 * refused, the endpoint must be `https:` and encryption at rest must be named (`none` refused).
 */
export function objectStoreChoice(
  env: Env,
  config: Pick<AppConfig, 'nodeEnv' | 'nodeEnvExplicit' | 'objectStoreDir'>,
): ObjectStoreChoice {
  const local =
    config.nodeEnvExplicit === true &&
    (config.nodeEnv === 'development' || config.nodeEnv === 'test');
  if (!set(env.OBJECT_STORE_BUCKET)) {
    const stray = S3_VARIABLES.filter((name) => set(env[name]));
    if (stray.length > 0) {
      throw new ObjectStoreConfigError(`${stray.join(', ')} set without OBJECT_STORE_BUCKET`);
    }
    if (config.objectStoreDir === null) return { kind: 'none' };
    if (!local) {
      throw new ObjectStoreConfigError(
        'OBJECT_STORE_DIR is the local disk stand-in; production uses OBJECT_STORE_BUCKET',
      );
    }
    return { kind: 'disk', dir: config.objectStoreDir };
  }
  if (config.objectStoreDir !== null) {
    throw new ObjectStoreConfigError('set OBJECT_STORE_BUCKET or OBJECT_STORE_DIR, not both');
  }
  const missing = (
    [
      'OBJECT_STORE_ENDPOINT',
      'OBJECT_STORE_REGION',
      'OBJECT_STORE_ACCESS_KEY_ID',
      'OBJECT_STORE_SECRET_ACCESS_KEY',
    ] as const
  ).filter((name) => !set(env[name]));
  if (missing.length > 0) throw new ObjectStoreConfigError(`${missing.join(', ')} required`);

  let endpoint: URL;
  try {
    endpoint = new URL(env.OBJECT_STORE_ENDPOINT!);
  } catch {
    throw new ObjectStoreConfigError('OBJECT_STORE_ENDPOINT is not a URL');
  }
  if (endpoint.protocol !== 'https:' && endpoint.protocol !== 'http:') {
    throw new ObjectStoreConfigError('OBJECT_STORE_ENDPOINT is http(s)');
  }
  if (endpoint.username !== '' || endpoint.password !== '') {
    throw new ObjectStoreConfigError('OBJECT_STORE_ENDPOINT holds no credentials');
  }
  if (endpoint.pathname !== '/' || endpoint.search !== '' || endpoint.hash !== '') {
    throw new ObjectStoreConfigError('OBJECT_STORE_ENDPOINT has no path or query');
  }
  if (!local && endpoint.protocol !== 'https:') {
    throw new ObjectStoreConfigError('OBJECT_STORE_ENDPOINT must be https in production');
  }
  const region = env.OBJECT_STORE_REGION!;
  if (!/^[a-z0-9-]{1,32}$/.test(region)) {
    throw new ObjectStoreConfigError('OBJECT_STORE_REGION is a region name');
  }
  const bucket = env.OBJECT_STORE_BUCKET;
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new ObjectStoreConfigError('OBJECT_STORE_BUCKET is not a valid bucket name');
  }

  if (env.OBJECT_STORE_PATH_STYLE === 'false' && bucket.includes('.')) {
    throw new ObjectStoreConfigError(
      'a dotted OBJECT_STORE_BUCKET needs OBJECT_STORE_PATH_STYLE=true',
    );
  }

  const sseName = set(env.OBJECT_STORE_SSE) ? env.OBJECT_STORE_SSE : local ? 'none' : undefined;
  let serverSideEncryption: ServerSideEncryption;
  switch (sseName) {
    case 'AES256':
    case 'provider':
    case 'none':
      serverSideEncryption = { kind: sseName };
      break;
    case 'aws:kms':
      serverSideEncryption = set(env.OBJECT_STORE_SSE_KMS_KEY_ID)
        ? { kind: 'aws:kms', keyId: env.OBJECT_STORE_SSE_KMS_KEY_ID }
        : { kind: 'aws:kms' };
      break;
    default:
      throw new ObjectStoreConfigError(
        'OBJECT_STORE_SSE is AES256, aws:kms, provider or none (required in production)',
      );
  }
  if (serverSideEncryption.kind !== 'aws:kms' && set(env.OBJECT_STORE_SSE_KMS_KEY_ID)) {
    throw new ObjectStoreConfigError(
      'OBJECT_STORE_SSE_KMS_KEY_ID goes with OBJECT_STORE_SSE=aws:kms',
    );
  }
  if (!local && serverSideEncryption.kind === 'none') {
    throw new ObjectStoreConfigError('OBJECT_STORE_SSE=none is refused in production');
  }

  const pathStyleRaw = env.OBJECT_STORE_PATH_STYLE ?? 'true';
  if (pathStyleRaw !== 'true' && pathStyleRaw !== 'false') {
    throw new ObjectStoreConfigError('OBJECT_STORE_PATH_STYLE is true or false');
  }
  const timeoutRaw = env.OBJECT_STORE_TIMEOUT_MS ?? '10000';
  const timeoutMs = Number(timeoutRaw);
  if (!/^\d+$/.test(timeoutRaw) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw new ObjectStoreConfigError('OBJECT_STORE_TIMEOUT_MS is 100 to 120000');
  }

  return {
    kind: 's3',
    config: {
      endpoint,
      region,
      bucket,
      credentials: {
        accessKeyId: env.OBJECT_STORE_ACCESS_KEY_ID!,
        secretAccessKey: env.OBJECT_STORE_SECRET_ACCESS_KEY!,
        ...(set(env.OBJECT_STORE_SESSION_TOKEN)
          ? { sessionToken: env.OBJECT_STORE_SESSION_TOKEN }
          : {}),
      },
      pathStyle: pathStyleRaw === 'true',
      serverSideEncryption,
      timeoutMs,
    },
  };
}
