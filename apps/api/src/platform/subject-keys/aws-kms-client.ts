import type { Clock } from '@mondapac-drive/shared-kernel';
import { sha256Hex, signRequest, type AwsCredentials } from '../storage/aws-sigv4';

/** A KMS call failed: unreachable, refused or answered oddly. Never carries KMS's answer. */
export class KmsUnavailableError extends Error {
  override readonly name = 'KmsUnavailableError';
  constructor(readonly action: string) {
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
    let parsed: unknown;
    try {
      parsed = await response.json();
    } catch {
      throw new KmsUnavailableError(action);
    }
    if (response.status !== 200 || typeof parsed !== 'object' || parsed === null) {
      throw new KmsUnavailableError(action);
    }
    return parsed;
  }
}
