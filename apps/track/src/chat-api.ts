// The server relay of the recipient's chat (package 90): the browser talks to this origin only,
// and this calls the API's `/communications/links/:token/chat*` with the same headers as the
// tracking link (never a cookie or an authorization header), a checked token and a rebuilt body.
import { MissingClientAddressError } from '@mondapac-drive/panel-server/signer';
import { MESSAGE_ID, readChat, readMessage, readOutgoing, readReason } from './chat-model.ts';
import { trackHostFor, type TrackConfig } from './config.ts';
import { TOKEN } from './model.ts';
import { fixedWindowLimiter } from './rate-limit.ts';
import { upstreamHeaders } from './tracking-api.ts';

/** Chat requests per address per minute; its own budget, so polling never blocks a page load. */
export const chatLimiter = fixedWindowLimiter(60);

/** Well above any message the settings allow; anything larger is not a chat request. */
export const MAX_BODY_BYTES = 16_384;

export type ChatAction =
  | { readonly kind: 'read' }
  | { readonly kind: 'post' }
  | { readonly kind: 'report'; readonly messageId: string };

function answer(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store', ...extra } });
}
const refuse = (status: number, code: string, extra?: Record<string, string>) =>
  answer(status, { code }, extra);

/**
 * A write must come from this page. `Sec-Fetch-Site` decides when the browser sends it (the
 * page's `no-referrer` policy can make `Origin` the word "null"); otherwise `Origin` must match.
 */
export function isSameOrigin(headers: Headers, origin: string): boolean {
  const sent = headers.get('origin');
  if (sent !== null && sent !== 'null' && sent !== origin) return false;
  const site = headers.get('sec-fetch-site');
  return site === null ? sent === origin : site === 'same-origin';
}

/** The JSON body, read up to the limit (a `content-length` can be absent or wrong). */
async function readBody(request: Request): Promise<{ json: unknown } | 'too-large' | 'invalid'> {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return 'invalid';
  const reader = request.body?.getReader();
  if (reader === undefined) return 'invalid';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return 'too-large';
    }
    chunks.push(value);
  }
  try {
    return { json: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return 'invalid';
  }
}

export async function relayChat(
  config: TrackConfig,
  request: Request,
  token: string,
  action: ChatAction,
  fetchImpl: typeof fetch = fetch,
  nowMilliseconds: () => number = Date.now,
): Promise<Response> {
  const host = trackHostFor(config, request.headers.get('host'));
  if (host === undefined || !TOKEN.test(token)) return refuse(404, 'unavailable');
  if (action.kind !== 'read' && !isSameOrigin(request.headers, host.origin)) {
    return refuse(403, 'forbidden');
  }
  if (action.kind === 'report' && !MESSAGE_ID.test(action.messageId)) {
    return refuse(400, 'invalid');
  }
  const address = request.headers.get('x-drive-client-address') ?? 'unknown';
  if (!chatLimiter.take(address, nowMilliseconds())) {
    return refuse(429, 'throttled', { 'retry-after': '60' });
  }

  let url = `${config.apiBaseUrl}/communications/links/${encodeURIComponent(token)}/chat`;
  if (action.kind !== 'report') url += `?lang=${encodeURIComponent(config.locale)}`;
  if (action.kind === 'report') url += `/${encodeURIComponent(action.messageId)}/reports`;

  let body: string | undefined;
  if (action.kind !== 'read') {
    const read = await readBody(request);
    if (read === 'too-large') return refuse(413, 'invalid');
    const value =
      read === 'invalid'
        ? undefined
        : action.kind === 'post'
          ? readOutgoing(read.json)
          : readReason(read.json);
    if (value === undefined) return refuse(400, 'invalid');
    body = JSON.stringify(value);
  }

  try {
    const headers = upstreamHeaders(
      request.headers,
      host,
      config,
      'application/json',
      nowMilliseconds,
    );
    if (body !== undefined) headers.set('content-type', 'application/json');
    const upstream = await fetchImpl(url, {
      method: action.kind === 'read' ? 'GET' : 'POST',
      headers,
      ...(body === undefined ? {} : { body }),
      cache: 'no-store',
      redirect: 'manual',
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      // The API's own code and message stay here; the browser learns only what to do.
      if (upstream.status === 404) return refuse(404, 'unavailable');
      if (upstream.status === 409) return refuse(409, 'closed');
      if (upstream.status === 400) return refuse(400, 'invalid');
      if (upstream.status === 429) {
        const wait = upstream.headers.get('retry-after') ?? '';
        return refuse(429, 'throttled', { 'retry-after': /^\d{1,5}$/.test(wait) ? wait : '60' });
      }
      return refuse(503, 'error');
    }
    const json: unknown = await upstream.json();
    if (action.kind === 'report') return answer(201, {});
    const value = action.kind === 'read' ? readChat(json) : readMessage(json);
    if (value === undefined) return refuse(503, 'error');
    return answer(action.kind === 'read' ? 200 : 201, value);
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'track.client-address-missing' }));
    }
    return refuse(503, 'error');
  }
}
