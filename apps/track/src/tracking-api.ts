// The tracking page's only calls to the API (package 54): the token-scoped, read-only tracking
// link, once for the first paint and as a server-sent event stream relayed to the browser.
// Only the Market of the host, `accept` and the signed client address go upstream: never a
// cookie, an authorization header or anything else the browser sent.
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac-drive/panel-server/signer';
import type { TrackConfig, TrackHost } from './config.ts';
import { readView, TOKEN, type TrackingView } from './model.ts';

export type ViewAnswer =
  | { readonly kind: 'ok'; readonly view: TrackingView }
  /** Unknown, expired or malformed: one answer for all, so the page is no token oracle. */
  | { readonly kind: 'unavailable' }
  /** The API is down, refused the address, or throttled: try again later. */
  | { readonly kind: 'error' };

/** The internal header `server.mjs` sets from the socket or the trusted edge (ADR-0037). */
const INTERNAL_ADDRESS = 'x-drive-client-address';

export function upstreamHeaders(
  incoming: { get(name: string): string | null },
  host: TrackHost,
  config: TrackConfig,
  accept: string,
  nowMilliseconds: () => number = Date.now,
): Headers {
  const headers = new Headers({ accept, 'x-market-id': host.marketId });
  if (config.clientAddressKey !== null) {
    headers.set(
      CLIENT_ADDRESS_HEADER,
      signForRequest({
        key: config.clientAddressKey,
        marketId: host.marketId,
        headers: {
          get: (name) => (name === INTERNAL_ADDRESS ? incoming.get(INTERNAL_ADDRESS) : null),
        },
        nowSeconds: Math.floor(nowMilliseconds() / 1000),
      }),
    );
  }
  return headers;
}

const linkUrl = (config: TrackConfig, token: string, stream: boolean) =>
  `${config.apiBaseUrl}/tracking/links/${encodeURIComponent(token)}${stream ? '/stream' : ''}`;

export async function fetchView(
  config: TrackConfig,
  host: TrackHost,
  incoming: { get(name: string): string | null },
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ViewAnswer> {
  if (!TOKEN.test(token)) return { kind: 'unavailable' };
  try {
    const response = await fetchImpl(linkUrl(config, token, false), {
      headers: upstreamHeaders(incoming, host, config, 'application/json'),
      cache: 'no-store',
      redirect: 'manual',
    });
    if (response.status === 404 || response.status === 410) {
      await response.body?.cancel();
      return { kind: 'unavailable' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: 'error' };
    }
    const view = readView(await response.json());
    return view === undefined ? { kind: 'error' } : { kind: 'ok', view };
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'track.client-address-missing' }));
    }
    return { kind: 'error' };
  }
}

const streamHeaders = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store',
  'x-accel-buffering': 'no',
};

/** A stream that tells the browser the link is gone, so it stops reconnecting. */
export function endedStream(code: string): Response {
  return new Response(`event: end\ndata: ${JSON.stringify({ code })}\n\n`, {
    status: 200,
    headers: streamHeaders,
  });
}

/**
 * Relays the API's live channel of a link to the browser, unbuffered. A refusal becomes one
 * `end` event without the API's code, so a guessed token learns nothing; a throttle answers 429
 * so the browser's EventSource gives up instead of hammering.
 */
export async function relayStream(
  config: TrackConfig,
  host: TrackHost,
  incoming: { get(name: string): string | null },
  token: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!TOKEN.test(token)) return endedStream('unavailable');
  let upstream: Response;
  try {
    upstream = await fetchImpl(linkUrl(config, token, true), {
      headers: upstreamHeaders(incoming, host, config, 'text/event-stream'),
      cache: 'no-store',
      redirect: 'manual',
      signal,
    });
  } catch {
    return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  if (upstream.status === 404 || upstream.status === 410) {
    await upstream.body?.cancel();
    return endedStream('unavailable');
  }
  if (!upstream.ok || upstream.body === null) {
    await upstream.body?.cancel();
    const status = upstream.status === 429 ? 429 : 503;
    return new Response(null, { status, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(upstream.body, { status: 200, headers: streamHeaders });
}
