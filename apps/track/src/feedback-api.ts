// The tracking page's feedback calls (package 95): the recipient's choices, the new-window
// request, the rating, a problem report, a tip and the proof photo, all relayed by this server to
// the API's token-scoped /feedback/links/:token routes. The browser only ever talks to this
// origin: writes must come from the page itself (same-origin fetch), bodies are small JSON that
// is parsed and rebuilt field by field, and the API's answer is cut down to the fields the page
// reads, so nothing else reaches the browser.
import { MissingClientAddressError } from '@mondapac-drive/panel-server/signer';
import type { TrackConfig, TrackHost } from './config.ts';
import { readFeedback, type FeedbackView } from './feedback-model.ts';
import { TOKEN } from './model.ts';
import { upstreamHeaders } from './tracking-api.ts';

type Incoming = { get(name: string): string | null };

/** The largest write body the relay reads. */
export const MAX_BODY_BYTES = 8 * 1024;
/** The largest proof photo the relay passes on. */
export const MAX_PHOTO_BYTES = 12 * 1024 * 1024;
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic']);

export type FeedbackAnswer =
  | { readonly kind: 'ok'; readonly view: FeedbackView }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'error' };

const linkUrl = (config: TrackConfig, token: string, rest = '') =>
  `${config.apiBaseUrl}/feedback/links/${encodeURIComponent(token)}${rest}`;

/** Only `?lang=` of two or three letters goes upstream. */
export function languageParam(lang: string | null | undefined): string {
  return lang !== null && lang !== undefined && /^[a-z]{2,3}$/.test(lang) ? `?lang=${lang}` : '';
}

function headersFor(
  incoming: Incoming,
  host: TrackHost,
  config: TrackConfig,
  accept: string,
): Headers {
  const headers = upstreamHeaders(incoming, host, config, accept);
  const language = incoming.get('accept-language');
  // Only the browser's language list, bounded; it picks the page language when no ?lang is set.
  if (language !== null && language.length <= 200 && /^[A-Za-z0-9,;=.\-_* ]*$/.test(language)) {
    headers.set('accept-language', language);
  }
  return headers;
}

/** The feedback view for the first paint and after each write. */
export async function fetchFeedback(
  config: TrackConfig,
  host: TrackHost,
  incoming: Incoming,
  token: string,
  lang: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<FeedbackAnswer> {
  if (!TOKEN.test(token)) return { kind: 'unavailable' };
  try {
    const response = await fetchImpl(linkUrl(config, token, languageParam(lang)), {
      headers: headersFor(incoming, host, config, 'application/json'),
      cache: 'no-store',
      redirect: 'manual',
    });
    if (response.status === 404) {
      await response.body?.cancel();
      return { kind: 'unavailable' };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return { kind: 'error' };
    }
    const view = readFeedback(await response.json());
    return view === undefined ? { kind: 'error' } : { kind: 'ok', view };
  } catch (error) {
    if (error instanceof MissingClientAddressError) {
      console.log(JSON.stringify({ msg: 'track.client-address-missing' }));
    }
    return { kind: 'error' };
  }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

/**
 * A write from the page itself: the browser marks a same-origin fetch `Sec-Fetch-Site:
 * same-origin`; an older browser without it must send an Origin of this host. Anything else (a
 * form on another site, a cross-site fetch) is refused before the body is read.
 */
export function fromThisPage(incoming: Incoming): boolean {
  const site = incoming.get('sec-fetch-site');
  if (site !== null) return site === 'same-origin';
  const origin = incoming.get('origin');
  const host = incoming.get('host');
  if (origin === null || host === null) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** Reads at most {@link MAX_BODY_BYTES} of JSON; undefined when larger or not JSON. */
export async function readSmallJson(request: Request): Promise<unknown> {
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().startsWith('application/json')) return undefined;
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return undefined;
  const reader = request.body?.getReader();
  if (reader === undefined) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) as unknown;
  } catch {
    return undefined;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown, max: number) =>
  typeof value === 'string' && value.length <= max ? value : undefined;
const nullableText = (value: unknown, max: number): string | null | undefined =>
  value === null ? null : str(value, max);
const int = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;

export type FeedbackWrite =
  | { readonly action: 'preferences'; readonly body: Record<string, unknown> }
  | { readonly action: 'request'; readonly body: Record<string, unknown> }
  | { readonly action: 'rating'; readonly body: Record<string, unknown> }
  | { readonly action: 'problem'; readonly body: Record<string, unknown> }
  | { readonly action: 'tip'; readonly body: Record<string, unknown> };

/** Rebuilds a write from the page field by field; undefined when anything is off. */
export function readWrite(raw: unknown): FeedbackWrite | undefined {
  if (!isRecord(raw)) return undefined;
  const action = raw['action'];
  if (action === 'preferences') {
    const body: Record<string, unknown> = {};
    if ('dropPreference' in raw) {
      const choice = raw['dropPreference'];
      if (choice !== null && choice !== 'leave_at_door' && choice !== 'hand_to_me')
        return undefined;
      body['dropPreference'] = choice;
    }
    for (const field of ['instructions', 'safePlace'] as const) {
      if (!(field in raw)) continue;
      const value = nullableText(raw[field], 2000);
      if (value === undefined) return undefined;
      body[field] = value;
    }
    return Object.keys(body).length === 0 ? undefined : { action, body };
  }
  if (action === 'request') {
    const kind = raw['kind'];
    const windowStart = str(raw['windowStart'], 40);
    if ((kind !== 'reschedule' && kind !== 'redelivery') || windowStart === undefined) {
      return undefined;
    }
    return { action, body: { kind, windowStart } };
  }
  if (action === 'rating') {
    const score = int(raw['score'], 1, 5);
    const tags = raw['tags'] ?? [];
    const comment = raw['comment'] === undefined ? null : nullableText(raw['comment'], 2000);
    if (
      score === undefined ||
      comment === undefined ||
      !Array.isArray(tags) ||
      tags.length > 20 ||
      !tags.every((tag) => typeof tag === 'string' && /^[a-z][a-z0-9-]{1,39}$/.test(tag))
    ) {
      return undefined;
    }
    return { action, body: { score, tags, comment } };
  }
  if (action === 'problem') {
    const type = str(raw['type'], 24);
    const comment = raw['comment'] === undefined ? null : nullableText(raw['comment'], 2000);
    if (type === undefined || !/^[a-z][a-z-]{1,23}$/.test(type) || comment === undefined) {
      return undefined;
    }
    return { action, body: { type, comment } };
  }
  if (action === 'tip') {
    const amount = int(raw['amount'], 1, 10_000_000);
    return amount === undefined ? undefined : { action, body: { amount } };
  }
  return undefined;
}

const ROUTES: Readonly<Record<FeedbackWrite['action'], { method: string; path: string }>> = {
  preferences: { method: 'PUT', path: '/preferences' },
  request: { method: 'POST', path: '/requests' },
  rating: { method: 'POST', path: '/rating' },
  problem: { method: 'POST', path: '/problems' },
  tip: { method: 'POST', path: '/tips' },
};

/** A stable error code of the API (`feedback.too-late`), or a generic one. */
const codeOf = (body: unknown): string => {
  const code = isRecord(body) ? body['code'] : undefined;
  return typeof code === 'string' && /^[a-z]+\.[a-z-]{1,60}$/.test(code) ? code : 'error';
};

/**
 * Sends one write upstream and answers the page with the fresh view (or the API's error code).
 * A tip answers the gateway's checkout URL only when it is https.
 */
export async function relayWrite(
  config: TrackConfig,
  host: TrackHost,
  incoming: Incoming,
  token: string,
  write: FeedbackWrite,
  lang: string | null | undefined,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  if (!TOKEN.test(token)) return json(404, { code: 'unavailable' });
  const route = ROUTES[write.action];
  let response: Response;
  try {
    const headers = headersFor(incoming, host, config, 'application/json');
    headers.set('content-type', 'application/json');
    response = await fetchImpl(linkUrl(config, token, route.path), {
      method: route.method,
      headers,
      body: JSON.stringify(write.body),
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return json(503, { code: 'error' });
  }
  if (response.status === 404) {
    await response.body?.cancel();
    return json(404, { code: 'unavailable' });
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const status = [400, 409, 422, 429, 503].includes(response.status) ? response.status : 502;
    return json(status, { code: codeOf(body) });
  }
  let checkoutUrl: string | undefined;
  if (write.action === 'tip') {
    const url = isRecord(body) ? str(body['checkoutUrl'], 2000) : undefined;
    if (url === undefined || !url.startsWith('https://')) return json(502, { code: 'error' });
    checkoutUrl = url;
  }
  const fresh = await fetchFeedback(config, host, incoming, token, lang, fetchImpl);
  return json(200, {
    ...(fresh.kind === 'ok' ? { view: fresh.view } : {}),
    ...(checkoutUrl === undefined ? {} : { checkoutUrl }),
  });
}

/** The proof photo, streamed with its own image type only; anything else is a 404. */
export async function relayPhoto(
  config: TrackConfig,
  host: TrackHost,
  incoming: Incoming,
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const none = () => new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });
  if (!TOKEN.test(token)) return none();
  let upstream: Response;
  try {
    upstream = await fetchImpl(linkUrl(config, token, '/proof-photo'), {
      headers: upstreamHeaders(incoming, host, config, 'image/*'),
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return new Response(null, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
  const type = (upstream.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  const length = Number(upstream.headers.get('content-length') ?? 'NaN');
  if (
    !upstream.ok ||
    upstream.body === null ||
    !PHOTO_TYPES.has(type) ||
    !Number.isFinite(length) ||
    length > MAX_PHOTO_BYTES
  ) {
    await upstream.body?.cancel();
    return none();
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'content-type': type,
      'content-length': String(length),
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
    },
  });
}

export { json as jsonResponse };
