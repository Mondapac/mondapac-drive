// The panel server's relay to the API (marketplace ADR-0034 decision 3). Pure functions over `Request` and
// `Response`, so they are tested without a server. The relay forwards an allowlist of paths and
// headers, sets `x-market-id` from the request host, and refuses an unsafe request that is not
// same-origin, because the API's own origin check is fail-open when the headers are absent.

import 'server-only';
import {
  CLIENT_ADDRESS_HEADER,
  MissingClientAddressError,
  signForRequest,
} from '@mondapac-drive/panel-server/signer';
import type { PanelConfig, PanelHost } from './config.ts';

/** The paths this panel may reach, by method (its own population's routes). */
const ALLOWED: Readonly<Record<string, ReadonlySet<string>>> = {
  GET: new Set([
    'identity/admin/session',
    // Drive live map: couriers near a point, once and as a server-sent event stream.
    'tracking/admin/couriers/nearest',
    'tracking/admin/map/stream',
    // Delay watch (package 96, dispatch.job.view): deliveries at risk or late (read-only).
    'dispatch/admin/eta-watch',
  ]),
  PUT: new Set([
    // The signed-in admin's own display name (profile).
    'identity/admin/profile/display-name',
    // The signed-in admin's own time zone and language (profile).
    'identity/admin/profile/preferences',
    // Drive shift plans (package 66): set one courier's shift of one day.
    'fleet/admin/shift-plans/shifts',
  ]),
  DELETE: new Set([]),
  POST: new Set([
    // The signed-in admin's other sessions are ended; this one stays (profile).
    'identity/admin/profile/sessions/sign-out-others',
    'identity/admin/sign-in',
    'identity/admin/second-factor',
    'identity/admin/sign-out',
    'identity/admin/invitations',
    'identity/admin/password-reset-email',
    'identity/admin/reset-password',
    // The signed-in admin's own password; the body carries a code from the app.
    'identity/admin/change-password',
    'identity/admin/invitation/enrolment',
    'identity/admin/invitation/accept',
    'identity/admin/roles',
    // Drive: a new merchant (operators) and a courier invitation (dispatchers).
    'identity/admin/merchants',
    'identity/admin/couriers/invitations',
    // Agent hub (package 57). The agent portal's own population: sign-in and sign-out, the
    // anonymous join with a code, and a code redeemed by a signed-in account.
    'identity/agent/sign-in',
    'identity/agent/sign-out',
    'agents/join',
    'agents/me/redeem',
    // Agents: open Stripe onboarding (answers a one-time connect.stripe.com link).
    'agents/me/payout-account/link',
    // Admins: issue a join code (protected) and close a month into statements (protected).
    'agents/admin/codes',
    'agents/admin/statements/close',
    // Agents: start a conversation with the team.
    'agents/me/threads',
    // Drive shift plans (package 66): copy a week into another and publish a week to couriers
    // (fleet.shift-plan.manage; publish is audited).
    'fleet/admin/shift-plans/copy',
    'fleet/admin/shift-plans/publish',
    // Drive settlement (package 67): prepare (create or refresh) a draft statement for a
    // period (billing.statement.prepare).
    'billing/admin/statements',
    // Drive settings (package 69): propose a change of a settings page. Price changes wait for a
    // second admin (settings.pricing.propose); dispatch rules (settings.dispatch.manage) and the
    // operations pages (settings.operations.manage) start at once or at their chosen time.
    'settings/admin/pricing/changes',
    'settings/admin/dispatch/changes',
    'settings/admin/operations/changes',
    // Drive delivery planner (handoff 65, dispatch.route.plan): auto-plan a window into routes,
    // add an empty route, and move a delivery between routes or back to unplanned.
    'dispatch/admin/planner/auto-plan',
    'dispatch/admin/planner/routes',
    'dispatch/admin/planner/move',
    // AI gateway lite (handoff 84): the report's AI summary on a click (reporting.report.view,
    // admins). A labelled suggestion: never stored, changes nothing.
    'reporting/admin/report/ai-summary',
    // Incidents and claims (package 92): report one from the panel (incidents.incident.manage).
    'incidents/admin/incidents',
    // Demand forecast (handoff 100): open a shift for gig couriers from a gap
    // (forecasting.open-shift.manage, audited; only while the forecast is on).
    'forecasting/admin/open-shifts',
    // Courier safety (package 91, safety.zone.manage): mark an area unsafe.
    'safety/admin/zones',
    // Merchant portal (package 106), its own population: sign-in (with the code step), sign-out,
    // the second factor and a password reset; anonymous sign-up, email verification and
    // invitation; and the portal's commands.
    'identity/merchant-user/sign-in',
    'identity/merchant-user/sign-in/second-factor',
    'identity/merchant-user/sign-out',
    'identity/merchant-user/second-factor/enrol',
    'identity/merchant-user/second-factor/confirm',
    'identity/merchant-user/second-factor/remove',
    'identity/merchant-user/password-reset',
    'identity/merchant-user/password-reset/confirm',
    'merchant-portal/public/sign-up',
    'merchant-portal/public/verify-email',
    'merchant-portal/public/accept-invitation',
    'merchant-portal/team/invitations',
    'merchant-portal/quotes',
    'merchant-portal/deliveries',
    'merchant-portal/imports',
    'merchant-portal/keys',
    'merchant-portal/webhooks',
  ]),
  // Merchant portal: the business's own details; one delivery's drop-off instructions (below).
  PATCH: new Set(['merchant-portal/me/merchant']),
};

/**
 * Paths with resource ids (`:id`, a UUID), by method. Still exact: each segment must match
 * the template, and each id must be a UUID, so no other path shape reaches the API.
 */
const ALLOWED_WITH_ID: Readonly<Record<string, readonly string[]>> = {
  POST: [
    'identity/admin/accounts/:id/disable',
    'identity/admin/accounts/:id/enable',
    'identity/admin/accounts/:id/role',
    'identity/admin/accounts/:id/second-factor/reset',
    'identity/admin/invitations/:id/resend',
    'identity/admin/invitations/:id/revoke',
    // Drive: merchants and their API keys (the issue answer carries the key once).
    'identity/admin/merchants/:id/suspend',
    'identity/admin/merchants/:id/reinstate',
    'identity/admin/merchants/:id/api-keys',
    'identity/admin/merchants/:id/api-keys/:id/revoke',
    // Drive: couriers and deliveries.
    'identity/admin/couriers/:id/disable',
    'identity/admin/couriers/:id/enable',
    'delivery/admin/deliveries/:id/dispatch',
    'delivery/admin/deliveries/:id/cancel',
    // Drive payouts: a balance adjustment (idempotency key in the body) and the settle tool.
    'payouts/admin/couriers/:id/adjustments',
    'payouts/admin/lines/:id/settle',
    // Drive fleet: decisions about a courier, their documents and their vehicles (audited).
    'fleet/admin/couriers/:id/approve',
    'fleet/admin/couriers/:id/suspend',
    'fleet/admin/couriers/:id/reinstate',
    'fleet/admin/couriers/:id/offboard',
    'fleet/admin/couriers/:id/documents/:id/verify',
    'fleet/admin/couriers/:id/documents/:id/reject',
    'fleet/admin/couriers/:id/documents/:id/revoke',
    'fleet/admin/couriers/:id/vehicles/:id/deactivate',
    // Drive dispatch: a dispatcher assigns or reassigns a delivery's courier, or offers it again
    // once every round lapsed (both audited; dispatch.job.assign).
    'dispatch/admin/deliveries/:id/assign',
    'dispatch/admin/deliveries/:id/redispatch',
    // Package 96: move a late delivery to another courier (dispatch.job.assign).
    'dispatch/admin/deliveries/:id/rescue',
    // Drive notifications: send a dead-lettered webhook call again (audited; same body and
    // event id; notifications.webhook-call.resend).
    'notifications/admin/webhook-calls/:id/resend',
    // Agent hub (package 57), admins: an agent's rate, status, referrals and conversations,
    // a code's revoke, a statement's approval and payment, and the issue flags (all audited).
    'agents/admin/agents/:id/rate',
    'agents/admin/agents/:id/suspend',
    'agents/admin/agents/:id/reinstate',
    'agents/admin/agents/:id/referrals',
    'agents/admin/agents/:id/threads',
    'agents/admin/codes/:id/revoke',
    'agents/admin/referrals/:id/reassign',
    'agents/admin/referrals/:id/end',
    'agents/admin/statements/:id/approve',
    'agents/admin/statements/:id/pay',
    'agents/admin/threads/:id/messages',
    'agents/admin/threads/:id/flags',
    'agents/admin/flags/:id/acknowledge',
    'agents/admin/flags/:id/resolve',
    // Agents: a message and an issue flag on one's own conversation.
    'agents/me/threads/:id/messages',
    'agents/me/threads/:id/flags',
    // Drive courier profile and roster (package 66): force a courier offline with a reason
    // (fleet.courier.decide) and send a courier a message (fleet.courier.message); both audited.
    'fleet/admin/couriers/:id/force-offline',
    'fleet/admin/couriers/:id/messages',
    // Drive shift plans (package 66): remove one planned shift (fleet.shift-plan.manage).
    'fleet/admin/shift-plans/shifts/:id/remove',
    // Drive deliveries (package 64): internal notes and the exception steps of one delivery,
    // each audited by the API (delivery.delivery.manage; the credit request
    // delivery.credit.request), the operator's tracking link (tracking.link.issue) and the
    // recipient's tracking SMS sent again (notifications.recipient-sms.resend).
    // Package 93: a dispatcher lifts a stage's scan guard with a reason (audited;
    // delivery.delivery.manage).
    'delivery/admin/deliveries/:id/custody/override',
    'delivery/admin/deliveries/:id/notes',
    'delivery/admin/deliveries/:id/dropoff',
    'delivery/admin/deliveries/:id/fail',
    'delivery/admin/deliveries/:id/reattempt',
    'delivery/admin/deliveries/:id/return',
    'delivery/admin/deliveries/:id/book-again',
    'delivery/admin/deliveries/:id/credit-requests',
    'tracking/admin/deliveries/:id/link',
    'notifications/admin/deliveries/:id/recipient-sms/resend',
    // AI gateway lite (handoff 84): "why is this delivery late" on a click
    // (delivery.delivery.view, admins). A labelled suggestion: never stored, changes nothing.
    'delivery/admin/deliveries/:id/ai/delay-explanation',
    // Calls and chat (handoff 90): write in a delivery's dispatch chat, resolve a reported
    // message and close a relay request.
    'communications/admin/deliveries/:id/messages',
    'communications/admin/reports/:id/resolve',
    'communications/admin/relays/:id/close',
    // Drive settlement (package 67): issue a statement (billing.statement.issue, protected,
    // audited; the body carries the expected version).
    'billing/admin/statements/:id/issue',
    // Drive settings (package 69): a second admin approves or rejects a rate card or recipient
    // text change (settings.pricing.approve, never the proposer); the proposer withdraws it
    // while pending, and a dispatch or operations change is withdrawn before it starts.
    'settings/admin/pricing/changes/:id/approve',
    'settings/admin/pricing/changes/:id/reject',
    'settings/admin/pricing/changes/:id/withdraw',
    'settings/admin/dispatch/changes/:id/withdraw',
    'settings/admin/operations/changes/:id/withdraw',
    // Recipient texts also wait for a second admin (Hassan M3).
    'settings/admin/operations/changes/:id/approve',
    'settings/admin/operations/changes/:id/reject',
    // The cold-chain limit of smart dispatch waits for a second admin (Hassan L4, package 81).
    'settings/admin/dispatch/changes/:id/approve',
    'settings/admin/dispatch/changes/:id/reject',
    // Drive delivery planner (handoff 65, dispatch.route.plan): choose a route's courier and
    // vehicle, release it to the courier, or delete a planned route.
    'dispatch/admin/planner/routes/:id/courier',
    'dispatch/admin/planner/routes/:id/release',
    'dispatch/admin/planner/routes/:id/delete',
    // Package 81 (dispatch.route.plan, audited): lock a planned route from auto-plan, or unlock.
    'dispatch/admin/planner/routes/:id/lock',
    // Incidents and claims (package 92), each with the version read: take, note, evidence (a
    // link), resolve, credit (above the threshold a second admin decides, never the proposer),
    // close, reopen, and the courier's pay adjustment (also payouts.adjustment.record).
    'incidents/admin/incidents/:id/assign',
    'incidents/admin/incidents/:id/notes',
    'incidents/admin/incidents/:id/evidence',
    'incidents/admin/incidents/:id/resolve',
    'incidents/admin/incidents/:id/credit',
    'incidents/admin/incidents/:id/credit/decision',
    'incidents/admin/incidents/:id/close',
    'incidents/admin/incidents/:id/reopen',
    'incidents/admin/incidents/:id/courier-adjustment',
    // Address memory (package 94, places.place.manage, audited): hide a courier's note.
    'places/admin/places/:id/notes/:id/hide',
    // Demand forecast (handoff 100): cancel an open shift before it starts (audited).
    'forecasting/admin/open-shifts/:id/cancel',
    // Courier safety (package 91): acknowledge and resolve an alert, review a courier's report
    // (safety.alert.respond), and end an unsafe zone (safety.zone.manage).
    'safety/admin/alerts/:id/acknowledge',
    'safety/admin/alerts/:id/resolve',
    'safety/admin/reports/:id/review',
    'safety/admin/zones/:id/end',
    // Merchant portal (package 106): team, deliveries, keys and webhooks of one's own merchant.
    'merchant-portal/team/:id/remove',
    'merchant-portal/deliveries/:id/cancel',
    'merchant-portal/deliveries/:id/tracking-link',
    'merchant-portal/keys/:id/revoke',
    'merchant-portal/webhooks/:id/rotate-secret',
    'merchant-portal/webhooks/:id/disable',
    // Admins (merchant-portal.merchant.review): approve or decline a sign-up, invite an owner.
    'merchant-portal/admin/merchants/:id/approve',
    'merchant-portal/admin/merchants/:id/decline',
    'merchant-portal/admin/merchants/:id/invite-owner',
    'merchant-portal/admin/merchants/:id/reset-second-factor',
  ],
  PATCH: ['merchant-portal/deliveries/:id/instructions'],
  PUT: [
    'identity/admin/roles/:id',
    'fleet/admin/couriers/:id/tax-registration',
    'fleet/admin/couriers/:id/vehicles/:id/capacity',
    // Public merchant API (package 104): the scopes and request limit of one API key
    // (identity.merchant-api-key.issue, protected, audited).
    'merchant-api/admin/merchants/:id/keys/:id/profile',
    // Merchant portal (package 106): a member's role and a webhook's event types.
    'merchant-portal/team/:id/role',
    'merchant-portal/webhooks/:id/event-types',
  ],
  DELETE: [
    'identity/admin/roles/:id',
    // Address memory (package 94, places.place.manage, audited): remove a place's access code,
    // or forget its learned pin and samples.
    'places/admin/places/:id/access-code',
    'places/admin/places/:id/pin',
    // Merchant portal: withdraw a pending team invitation.
    'merchant-portal/team/invitations/:id',
  ],
  GET: [
    // Drive live map: a delivery's breadcrumb trail.
    'tracking/admin/deliveries/:id/trail',
    // Drive fleet: a courier's document file (audited by the API; same-origin only, below).
    'fleet/admin/couriers/:id/documents/:id/file',
    // Drive deliveries: a proof photo (audited and put on the timeline by the API; same-origin
    // only, below; delivery.proof.view).
    'delivery/admin/deliveries/:id/proof-photos/:id',
    // Drive dispatch board (handoff 63): the couriers to suggest for one delivery (read-only).
    'dispatch/admin/deliveries/:id/couriers',
    // Package 96 (dispatch.job.assign): who could rescue a late delivery (read-only).
    'dispatch/admin/deliveries/:id/rescue-options',
    // Package 81 (dispatch.route.view): a planned route's line on the planner map (read-only).
    'dispatch/admin/planner/routes/:id/line',
    // Package 93 (delivery.delivery.view): a delivery's chain of custody, and its parcel
    // labels as a PDF (same-origin only, below).
    'delivery/admin/deliveries/:id/custody',
    'delivery/admin/deliveries/:id/labels.pdf',
  ],
};

/**
 * GET templates with a side effect (an audited download): a page of another site must not make
 * the admin's browser ask for them, so they need the same-origin header like an unsafe method.
 */
const SAME_ORIGIN_GET: readonly string[] = [
  'fleet/admin/couriers/:id/documents/:id/file',
  'delivery/admin/deliveries/:id/proof-photos/:id',
  'delivery/admin/deliveries/:id/labels.pdf',
];

/**
 * Paths whose one `:key` segment is a seller key (package 67): the lower-case pickup contact
 * name, URL-encoded, 1 to 120 characters once decoded. Still exact: every other segment must match.
 */
const ALLOWED_WITH_KEY: Readonly<Record<string, readonly string[]>> = {
  PUT: ['delivery/admin/sellers/:key/profile'],
};

/** A seller key segment, decoded once: 1 to 120 characters, no slash, no control character. */
export function sellerKeyOf(segment: string): string | null {
  let key: string;
  try {
    key = decodeURIComponent(segment);
  } catch {
    // Already decoded by Next, with a literal `%` in the name ("100% halal").
    key = segment;
  }
  // A dot segment would move the upstream path (Hassan L1).
  if (key.trim() === '.' || key.trim() === '..') return null;
  // eslint-disable-next-line no-control-regex
  if (key.length < 1 || key.length > 120 || /[\u0000-\u001f\u007f/\\]/.test(key)) return null;
  return key;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The only GET paths whose query string crosses to the API, and the keys that may cross. The
 * panel's lists are read by its page server; the live map asks for couriers near a point.
 */
const NEAR_POINT = ['lat', 'lng', 'radiusM', 'limit'] as const;
const QUERY_KEYS: Readonly<Record<string, readonly string[]>> = {
  'tracking/admin/couriers/nearest': NEAR_POINT,
  'tracking/admin/map/stream': NEAR_POINT,
};
/** The live map rounds a point to 4 decimals (about 11 m); a radius and a limit are whole numbers. */
const NEAR_POINT_SHAPES: Readonly<Record<string, RegExp>> = {
  lat: /^-?\d{1,2}(\.\d{1,4})?$/,
  lng: /^-?\d{1,3}(\.\d{1,4})?$/,
  radiusM: /^\d{1,6}$/,
  limit: /^\d{1,3}$/,
};
/** Query values that must have a shape to cross; a value of another shape is dropped. */
const QUERY_SHAPES: Readonly<Record<string, Readonly<Record<string, RegExp>>>> = {
  'tracking/admin/couriers/nearest': NEAR_POINT_SHAPES,
  'tracking/admin/map/stream': NEAR_POINT_SHAPES,
};
/** GET templates with a resource id whose query crosses, and the keys that may cross. */
const QUERY_KEYS_WITH_ID: Readonly<Record<string, readonly string[]>> = {};
const QUERY_VALUE_MAX = 512;

/** The allowed keys of the request's query, capped in length; everything else is dropped. */
/**
 * The relay allows an id segment only when it is a UUID, so the template is the path with each
 * UUID segment named `:id`.
 */
function templateOf(target: string): string {
  return target
    .split('/')
    .map((part) => (UUID.test(part) ? ':id' : part))
    .join('/');
}

function upstreamQuery(method: string, target: string, requestUrl: string): string {
  const template = templateOf(target);
  const keys = method === 'GET' ? (QUERY_KEYS[target] ?? QUERY_KEYS_WITH_ID[template]) : undefined;
  if (keys === undefined) return '';
  const source = new URL(requestUrl).searchParams;
  const shapes = QUERY_SHAPES[target];
  const kept = new URLSearchParams();
  for (const key of keys) {
    const value = source.get(key);
    if (value === null || value.length > QUERY_VALUE_MAX) continue;
    if (shapes?.[key]?.test(value) !== false) kept.set(key, value);
  }
  const text = kept.toString();
  return text === '' ? '' : `?${text}`;
}

function matchesKeyTemplate(method: string, path: readonly string[]): boolean {
  return (ALLOWED_WITH_KEY[method] ?? []).some((template) => {
    const parts = template.split('/');
    return (
      parts.length === path.length &&
      parts.every((part, index) =>
        part === ':key' ? sellerKeyOf(path[index] ?? '') !== null : part === path[index],
      )
    );
  });
}

/** The path sent to the API: a seller key segment is decoded once and encoded again. */
function upstreamPath(method: string, path: readonly string[]): string {
  if (!matchesKeyTemplate(method, path)) return path.join('/');
  return path
    .map((part, index) =>
      path[index - 1] === 'sellers' ? encodeURIComponent(sellerKeyOf(part) ?? '') : part,
    )
    .join('/');
}

function isAllowed(method: string, path: readonly string[]): boolean {
  if (ALLOWED[method]?.has(path.join('/')) === true) return true;
  if (matchesKeyTemplate(method, path)) return true;
  return (ALLOWED_WITH_ID[method] ?? []).some((template) => {
    const parts = template.split('/');
    return (
      parts.length === path.length &&
      parts.every((part, index) =>
        part === ':id' ? UUID.test(path[index] ?? '') : part === path[index],
      )
    );
  });
}

/** Request headers that cross to the API. Everything else is dropped. */
const FORWARDED_REQUEST_HEADERS = [
  'cookie',
  'content-type',
  'accept',
  'origin',
  'sec-fetch-site',
  'x-csrf-token',
  // The API keeps only a coarse browser and system code of it on a new session (profile).
  'user-agent',
] as const;

/** Response headers that cross back to the browser (Set-Cookie is handled on its own). */
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'retry-after'] as const;

/** The API issues the correlation id and returns it in this header (ADR-0034 decision 3). */
const CORRELATION_HEADER = 'x-correlation-id';

/** One structured line per failed relay: ids and codes only, never a body, cookie or token. */
export type RelayLog = (line: Record<string, string | number>) => void;
const stdoutLog: RelayLog = (line) => console.log(JSON.stringify(line));

const MAX_BODY_BYTES = 16 * 1024;
/**
 * The paths with a larger body: the portal's CSV import is a file of up to 512 KB inside a JSON
 * string, whose escapes can make it about twice as long.
 */
const LARGE_BODIES: Readonly<Record<string, number>> = {
  'merchant-portal/imports': 1100 * 1024,
};

/** A server-sent event stream crosses as a stream: the relay never buffers it. */
const EVENT_STREAM = /^text\/event-stream\b/i;

/** Lower case, no trailing dot on the host name; the port stays. */
export function normaliseHost(raw: string | null): string | null {
  if (raw === null) return null;
  const host = raw.trim().toLowerCase();
  if (host === '') return null;
  return host.replace(/\.(?=$|:)/, '');
}

export function panelHostFor(config: PanelConfig, rawHost: string | null): PanelHost | undefined {
  const host = normaliseHost(rawHost);
  return host === null ? undefined : config.hosts.find((entry) => entry.host === host);
}

const jsonError = (status: number, code: string): Response =>
  new Response(JSON.stringify({ statusCode: status, code }), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const notFound = (): Response =>
  new Response(null, { status: 404, headers: { 'cache-control': 'no-store' } });

/**
 * Headers for a request to the API: the allowlist plus the Market of the host, and, when this
 * panel has a signing key, the signed client address (ADR-0037). The browser's own
 * `x-client-address` is never forwarded; the signer reads only `x-drive-client-address`, which
 * `server.mjs` sets, and throws `MissingClientAddressError` when it is absent.
 */
export function upstreamHeaders(
  request: Request,
  host: PanelHost,
  config: PanelConfig,
  nowMilliseconds: () => number = Date.now,
): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  headers.set('x-market-id', host.marketId);
  if (config.clientAddressKey !== null) {
    headers.set(
      CLIENT_ADDRESS_HEADER,
      signForRequest({
        key: config.clientAddressKey,
        marketId: host.marketId,
        headers: request.headers,
        nowSeconds: Math.floor(nowMilliseconds() / 1000),
      }),
    );
  }
  return headers;
}

/** The request body as text, or null once more than `limit` bytes have arrived. */
async function readCapped(request: Request, limit: number): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const decoder = new TextDecoder();
  return chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join('') + decoder.decode();
}

/**
 * Relays one browser request to the API. `fetchImpl` is injected for tests; the route handler
 * passes the global `fetch`.
 */
export async function relay(
  config: PanelConfig,
  request: Request,
  path: readonly string[],
  fetchImpl: typeof fetch = fetch,
  log: RelayLog = stdoutLog,
): Promise<Response> {
  const host = panelHostFor(config, request.headers.get('host'));
  if (host === undefined) return notFound();
  const target = path.join('/');
  if (!isAllowed(request.method, path)) return notFound();
  if (request.headers.has('authorization')) return jsonError(401, 'session.invalid');
  if (request.method !== 'GET') {
    // Unsafe method: same-origin only, whatever the API would do with a missing header.
    if (request.headers.get('sec-fetch-site') !== 'same-origin')
      return jsonError(403, 'request.csrf');
    if (request.headers.get('origin') !== host.origin) return jsonError(403, 'request.csrf');
  } else if (
    SAME_ORIGIN_GET.includes(templateOf(target)) &&
    request.headers.get('sec-fetch-site') !== 'same-origin'
  ) {
    // A browser sends no Origin on a same-origin GET; Sec-Fetch-Site is set by it alone.
    return jsonError(403, 'request.csrf');
  }
  const maxBytes = LARGE_BODIES[target] ?? MAX_BODY_BYTES;
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > maxBytes) return jsonError(413, 'request.too-large');
  let body: string | undefined;
  if (request.method !== 'GET') {
    // Read the stream with a hard cap, so a chunked body without Content-Length is refused too.
    const read = await readCapped(request, maxBytes);
    if (read === null) return jsonError(413, 'request.too-large');
    body = read;
  }
  let outgoing: Headers;
  try {
    outgoing = upstreamHeaders(request, host, config);
  } catch (error) {
    if (!(error instanceof MissingClientAddressError)) throw error;
    log({ msg: 'panel.relay.client-address-missing', method: request.method, path: target });
    return jsonError(503, 'access.unavailable');
  }
  let upstream: Response;
  try {
    upstream = await fetchImpl(
      `${config.apiBaseUrl}/${upstreamPath(request.method, path)}${upstreamQuery(request.method, target, request.url)}`,
      {
        method: request.method,
        headers: outgoing,
        ...(body === undefined ? {} : { body }),
        redirect: 'manual',
        cache: 'no-store',
        // The browser leaving ends the API request too, so a map stream frees its slot.
        signal: request.signal,
      },
    );
  } catch {
    log({
      msg: 'panel.relay.upstream-unreachable',
      method: request.method,
      path: target,
      marketId: host.marketId,
    });
    return jsonError(503, 'access.unavailable');
  }
  if (upstream.status >= 400) {
    log({
      msg: 'panel.relay.error-answer',
      method: request.method,
      path: target,
      status: upstream.status,
      marketId: host.marketId,
      correlationId: upstream.headers.get(CORRELATION_HEADER) ?? '',
    });
  }
  const headers = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  // No relay answer is a page: whatever the API sends, the browser renders nothing of it here
  // (security review of the fleet screens, L1).
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-security-policy', "sandbox; default-src 'none'");
  const download = SAME_ORIGIN_GET.includes(templateOf(target));
  if (download) {
    const disposition = upstream.headers.get('content-disposition');
    if (disposition !== null) headers.set('content-disposition', disposition);
  }
  // Session answers must never be cached; the API sets no-store itself, this is the default.
  headers.set('cache-control', upstream.headers.get('cache-control') ?? 'private, no-store');
  for (const cookie of upstream.headers.getSetCookie()) headers.append('set-cookie', cookie);
  if (upstream.ok && EVENT_STREAM.test(upstream.headers.get('content-type') ?? '')) {
    headers.set('cache-control', 'no-store, no-transform');
    headers.set('x-accel-buffering', 'no');
    return new Response(upstream.body, { status: upstream.status, headers });
  }
  if (upstream.ok && download) {
    // A document file (up to 10 MB) crosses as a stream, never held whole in memory (L3).
    return new Response(upstream.body, { status: upstream.status, headers });
  }
  return new Response(upstream.status === 204 ? null : await upstream.arrayBuffer(), {
    status: upstream.status,
    headers,
  });
}
