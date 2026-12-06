import type { Clock } from '@mondapac-drive/shared-kernel';
import { sha256Hex, signRequest, type AwsCredentials } from '../storage/aws-sigv4';

/** A KMS call failed: unreachable, refused or answered oddly. Never carries KMS's answer. */
export class KmsUnavailableError extends Error {
  override readonly name = 'KmsUnavailableError';
  constructor(
    readonly action: string,
    /** KMS's HTTP status, or null when it was not reached or answered oddly. */
    readonly status: number | null = null,
  ) {
    super(`AWS KMS ${action} failed`);
  }
}

export interface AwsKmsConfig {
  readonly region: string;
  /** `https://kms.<region>.amazonaws.com/` unless overridden (a VPC endpoint, or tests). */
  readonly endpoint: URL;
  readonly credentials: AwsCredentials;
  readonly timeoutMs: number;
}

type Fetch = typeof fetch;

/** KMS answers are a few hundred bytes; anything far larger is not KMS. */
const MAX_ANSWER_BYTES = 64 * 1024;

/**
 * The three AWS KMS calls Drive makes (Encrypt, Decrypt, GenerateMac), over KMS's JSON API with
 * SigV4. Any failure is {@link KmsUnavailableError}; KMS's answer body is dropped.
 */
export class AwsKmsClient {
  constructor(
    private readonly config: AwsKmsConfig,
    private readonly clock: Clock,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async call(action: 'Encrypt' | 'Decrypt' | 'GenerateMac', input: object): Promise<unknown> {
    const body = JSON.stringify(input);
    const headers = signRequest({
      service: 'kms',
      region: this.config.region,
      credentials: this.config.credentials,
      now: this.clock.now(),
      method: 'POST',
      url: this.config.endpoint,
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': `TrentService.${action}`,
      },
      payloadHash: sha256Hex(body),
    });
    delete headers.host;
    let response: Response;
    try {
      response = await this.fetchImpl(this.config.endpoint, {
        method: 'POST',
        headers,
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(this.config.timeoutMs),
      });
    } catch {
      throw new KmsUnavailableError(action);
    }
    const length = Number(response.headers.get('content-length') ?? '0');
    if (length > MAX_ANSWER_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new KmsUnavailableError(action);
    }
    let parsed: unknown;
    try {
      const text = await response.text();
      if (text.length > MAX_ANSWER_BYTES) throw new Error('too long');
      parsed = JSON.parse(text);
    } catch {
      throw new KmsUnavailableError(action, response.status === 200 ? null : response.status);
    }
    if (response.status !== 200 || typeof parsed !== 'object' || parsed === null) {
      throw new KmsUnavailableError(action, response.status === 200 ? null : response.status);
    }
    return parsed;
  }
}
