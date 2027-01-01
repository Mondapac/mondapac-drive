import type { Money } from './money.ts';

export type Fetch = typeof fetch;

export class DriveError extends Error {
  readonly status: number;
  readonly code: string;

  /** Status 0 is a timeout or a network failure. */
  constructor(status: number, code: string) {
    super(`Drive answered ${status} ${code}`);
    this.status = status;
    this.code = code;
  }

  /** Whether the same request may succeed later (a bad key is fixed by configuration). */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500 || [401, 403, 408, 429].includes(this.status);
  }
}

export interface Delivery {
  readonly id: string;
  readonly status: string;
}

export interface DriveApi {
  quote(body: unknown): Promise<{ readonly total: Money }>;
  createDelivery(body: unknown, idempotencyKey: string): Promise<Delivery>;
  cancelDelivery(id: string, reason: string): Promise<void>;
  trackingUrl(id: string): Promise<string>;
}

export class DriveClient implements DriveApi {
  readonly #options: {
    baseUrl: string;
    apiKey: string;
    marketId: string;
    timeoutMs: number;
    fetch?: Fetch;
  };

  constructor(options: {
    baseUrl: string;
    apiKey: string;
    marketId: string;
    timeoutMs: number;
    fetch?: Fetch;
  }) {
    this.#options = options;
  }

  quote(body: unknown) {
    return this.#send<{ total: Money }>('POST', '/v1/quotes', body);
  }

  createDelivery(body: unknown, idempotencyKey: string) {
    return this.#send<Delivery>('POST', '/v1/deliveries', body, {
      'Idempotency-Key': idempotencyKey,
    });
  }

  async cancelDelivery(id: string, reason: string) {
    await this.#send('POST', `/v1/deliveries/${encodeURIComponent(id)}/cancel`, { reason });
  }

  async trackingUrl(id: string) {
    const answer = await this.#send<{ url: string }>(
      'POST',
      `/v1/deliveries/${encodeURIComponent(id)}/tracking-link`,
    );
    return answer.url;
  }

  async #send<T>(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const { baseUrl, apiKey, marketId, timeoutMs } = this.#options;
    const send = this.#options.fetch ?? fetch;
    let response: Response;
    let json: unknown;
    try {
      response = await send(`${baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'x-market-id': marketId,
          'Content-Type': 'application/json',
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      json = await response.json().catch(() => undefined);
    } catch {
      throw new DriveError(0, 'network');
    }
    if (!response.ok) {
      const code = (json as { code?: unknown } | undefined)?.code;
      throw new DriveError(response.status, typeof code === 'string' ? code : 'unknown');
    }
    if (json === undefined) throw new DriveError(0, 'bad-response');
    return json as T;
  }
}
