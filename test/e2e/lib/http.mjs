// A small HTTP client for the pilot end-to-end and load scripts: one Market, optional client
// address through the edge header (the API must run with EDGE_CIDRS naming 127.0.0.1), every
// call timed. Plain Node 24, no dependencies.

export class DriveRequestError extends Error {
  constructor(label, status, code, body) {
    super(`${label} answered ${status}${code ? ` ${code}` : ''}`);
    this.name = 'DriveRequestError';
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

export class DriveHttp {
  /**
   * @param {string} baseUrl
   * @param {string} marketId
   * @param {{ clientAddress?: string, edgeHeader?: string, userAgent?: string,
   *   retryThrottled?: boolean }} [options] `retryThrottled`: on 429, wait for `retry-after`
   *   (at most 65 s) and send again, as the apps do; the load script leaves it off and counts.
   */
  constructor(baseUrl, marketId, options = {}) {
    this.baseUrl = baseUrl;
    this.marketId = marketId;
    this.clientAddress = options.clientAddress;
    this.edgeHeader = options.edgeHeader ?? 'x-drive-edge-client';
    this.userAgent = options.userAgent ?? 'mondapac-drive-pilot-e2e';
    this.retryThrottled = options.retryThrottled ?? false;
    /** Requests answered 429, retried or not. */
    this.throttled = 0;
  }

  /** A copy of this client as another client address (another courier's phone). */
  as(clientAddress) {
    return new DriveHttp(this.baseUrl, this.marketId, {
      clientAddress,
      edgeHeader: this.edgeHeader,
      userAgent: this.userAgent,
      retryThrottled: this.retryThrottled,
    });
  }

  /**
   * @param {'GET'|'POST'|'PUT'|'DELETE'} method
   * @param {string} path
   * @param {Record<string,string>} [headers]
   * @param {object|FormData} [body]
   * @param {{ accept?: number[] }} [options]
   */
  async send(method, path, headers = {}, body = undefined, options = {}) {
    const accept = options.accept ?? [200, 201, 202, 204];
    const form = body instanceof FormData;
    const started = performance.now();
    const response = await fetch(new URL(path, this.baseUrl), {
      method,
      headers: {
        'x-market-id': this.marketId,
        'user-agent': this.userAgent,
        ...(this.clientAddress === undefined ? {} : { [this.edgeHeader]: this.clientAddress }),
        ...(body === undefined || form ? {} : { 'content-type': 'application/json' }),
        ...headers,
      },
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    const text = await response.text();
    const ms = performance.now() - started;
    let parsed = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (response.status === 429) {
      this.throttled += 1;
      if (this.retryThrottled && !accept.includes(429)) {
        const seconds = Number(response.headers.get('retry-after') ?? '5');
        await pause(Math.min(Math.max(Number.isFinite(seconds) ? seconds : 5, 1), 65) * 1000);
        return this.send(method, path, headers, body, options);
      }
    }
    if (!accept.includes(response.status)) {
      const code = parsed !== null && typeof parsed === 'object' ? (parsed.code ?? null) : null;
      throw new DriveRequestError(
        `${method} ${path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id').split('?')[0]}`,
        response.status,
        code,
        parsed,
      );
    }
    return { status: response.status, body: parsed, headers: response.headers, ms };
  }
}

export const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls `fn` until it answers something other than undefined, or the time runs out. */
export async function waitFor(label, fn, { timeoutMs = 30_000, everyMs = 250 } = {}) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`timed out waiting for ${label}`);
    await pause(everyMs);
  }
}
