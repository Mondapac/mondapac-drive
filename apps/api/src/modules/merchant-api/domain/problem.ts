// Errors of the public API as RFC 9457 problem details (package 104). Every refusal of a v1
// route is `application/problem+json`: `type` is a stable URI per code (documented in
// docs/api/errors.md), `title` a short English text, `status` the HTTP status, `code` Drive's
// code (what clients branch on), `detail` an optional explanation and `errors` the invalid
// fields of a 400. No problem carries personal data or another merchant's ids.

export const PROBLEM_TYPE_BASE = 'https://docs.drive.mondapac.com/api/errors#';

export interface FieldError {
  readonly path: string;
  readonly code: string;
}

export interface Problem {
  readonly type: string;
  readonly title: string;
  readonly status: number;
  readonly code: string;
  readonly detail?: string;
  readonly errors?: readonly FieldError[];
}

/** The titles of the codes a client meets most; any other code is titled by its status. */
const TITLES: Readonly<Record<string, string>> = Object.freeze({
  'validation.failed': 'The request is not valid',
  'access.unauthenticated': 'An API key is required',
  'access.denied': 'The API key may not do this',
  'api.scope-missing': 'The API key lacks a scope this request needs',
  'api.disabled': 'The API is switched off in this Market',
  'api.rate-limited': 'Too many requests',
  'api.sandbox-only': 'Only a sandbox Market simulates couriers',
  'delivery.not-found': 'No such delivery',
  'delivery.conflict': 'The delivery changed meanwhile; read it and retry',
  'quote.price-changed': 'The price changed since the quote',
  'billing.credit-hold': 'New bookings are stopped until the account is settled',
  'idempotency.key-invalid': 'The Idempotency-Key header is not valid',
  'idempotency.key-reused': 'The Idempotency-Key was used for another request',
  'idempotency.in-progress': 'A request with this Idempotency-Key is still running',
  'webhook.host-not-allowed': 'Webhooks may not go to this host in this Market',
});

const STATUS_TITLES: Readonly<Record<number, string>> = Object.freeze({
  400: 'Bad request',
  401: 'Unauthenticated',
  403: 'Forbidden',
  404: 'Not found',
  409: 'Conflict',
  413: 'Too large',
  415: 'Unsupported media type',
  422: 'The request breaks a rule',
  423: 'Locked',
  429: 'Too many requests',
  503: 'Unavailable, retry later',
});

/** The problem of a refusal: its code, status and optional detail and field errors. */
export function problemOf(
  status: number,
  code: string,
  extra: { readonly detail?: string; readonly errors?: readonly FieldError[] } = {},
): Problem {
  return {
    type: `${PROBLEM_TYPE_BASE}${encodeURIComponent(code)}`,
    title: TITLES[code] ?? STATUS_TITLES[status] ?? 'Error',
    status,
    code,
    ...(extra.detail === undefined ? {} : { detail: extra.detail }),
    ...(extra.errors === undefined || extra.errors.length === 0 ? {} : { errors: extra.errors }),
  };
}
