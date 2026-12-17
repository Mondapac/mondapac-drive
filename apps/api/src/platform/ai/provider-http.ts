import { ModelProviderError } from './model-provider';

// What every provider adapter of platform/ai shares: plain HTTPS through fetch (no provider SDK
// enters the dependency tree), no redirect, and failures that carry a kind, never provider text.

/** The fetch an adapter uses; tests pass their own, so nothing leaves the process. */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export const defaultFetch: Fetch = (url, init) => fetch(url, init);

/** The answers that say the request itself cannot be taken, on any route. */
const REQUEST_REFUSED = new Set([400, 413, 422]);

/** 429 a rate limit, 5xx a server error, 400/413/422 the request, anything else the route. */
export function failureOf(status: number): ModelProviderError {
  if (status === 429) return new ModelProviderError('rate-limited');
  if (status >= 500) return new ModelProviderError('server');
  if (REQUEST_REFUSED.has(status)) return new ModelProviderError('client');
  return new ModelProviderError('route');
}

/** A token count from a provider's answer: a safe whole number, anything else 0. */
export const count = (value: unknown): number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;

/**
 * POSTs JSON and reads a 200's JSON body. A redirect is an error (it would resend the key and the
 * data to another host); the body of a failure is not read (it may echo the request). A cut by
 * the signal is rethrown as it is (the gateway's timeout); any other fetch failure is `network`.
 */
export async function postJson(
  fetchFn: Fetch,
  url: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ModelProviderError('network');
  }
  if (response.status !== 200) throw failureOf(response.status);
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new ModelProviderError('server');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ModelProviderError('server');
  }
  return parsed as Record<string, unknown>;
}

export const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
