# Errors

Every refusal of a `/v1` route is an RFC 9457 problem, `Content-Type: application/problem+json`:

```json
{
  "type": "https://docs.drive.mondapac.com/api/errors#validation.failed",
  "title": "The request is not valid",
  "status": 400,
  "code": "validation.failed",
  "detail": "optional explanation",
  "errors": [{ "path": "dropoff.postcode", "code": "invalid_format" }]
}
```

| Field | Meaning |
| --- | --- |
| `type` | stable URI per code: `https://docs.drive.mondapac.com/api/errors#<code>` |
| `title` | short English text (not for branching) |
| `status` | the HTTP status |
| `code` | Drive's code: **branch on this** |
| `detail` | optional explanation |
| `errors` | `400 validation.failed` only: up to 10 invalid fields (`path`, `code`), never their values |

No problem carries personal data or another merchant's ids. A refusal that passes on its own
(429, some 409 and 503) carries `Retry-After` in seconds. New codes may appear within v1; treat
an unknown code by its status. A code not listed with its own status answers 422 (a broken
rule), except `webhook-url.*` codes, which answer 400.

## Codes

| Code | Status | Meaning |
| --- | --- | --- |
| <a id="validation.failed"></a>`validation.failed` | 400 | The body or query is not valid; see `errors`. Unknown fields are refused too. |
| <a id="idempotency.key-invalid"></a>`idempotency.key-invalid` | 400 | `Idempotency-Key` is not 1 to 255 visible ASCII characters. |
| <a id="webhook-url.invalid"></a>`webhook-url.invalid` | 400 | The webhook URL is not a URL. |
| <a id="webhook-url.not-https"></a>`webhook-url.not-https` | 400 | The webhook URL is not HTTPS. |
| <a id="webhook-url.port"></a>`webhook-url.port` | 400 | The webhook URL uses a port other than 443 or 8443. |
| <a id="webhook-url.credentials"></a>`webhook-url.credentials` | 400 | The webhook URL carries a user name or password. |
| <a id="webhook-url.private-host"></a>`webhook-url.private-host` | 400 | The webhook URL names a private address or internal host. |
| <a id="access.unauthenticated"></a>`access.unauthenticated` | 401 | No valid API key (`Authorization: Bearer …`) for this Market. |
| <a id="access.denied"></a>`access.denied` | 403 | The credential may not call this API (only a merchant API key may). |
| <a id="api.scope-missing"></a>`api.scope-missing` | 403 | The key's profile lacks the route's scope. |
| <a id="api.sandbox-only"></a>`api.sandbox-only` | 403 | The courier simulator answers only in a sandbox Market. |
| <a id="delivery.event-not-allowed"></a>`delivery.event-not-allowed` | 403 | The caller may not record this step on the delivery. |
| <a id="delivery.not-found"></a>`delivery.not-found` | 404 | No such delivery for this merchant (also a malformed id). |
| <a id="webhook-subscription.not-found"></a>`webhook-subscription.not-found` | 404 | No such webhook endpoint for this merchant. |
| <a id="proof.not-delivered"></a>`proof.not-delivered` | 404 | No proof of delivery yet: the delivery is not delivered. |
| <a id="route.not-found"></a>`route.not-found` | 404 | No such route. |
| <a id="delivery.conflict"></a>`delivery.conflict` | 409 | The delivery changed meanwhile; read it and retry. |
| <a id="quote.price-changed"></a>`quote.price-changed` | 409 | The price differs from `expectedTotal`; quote again. |
| <a id="idempotency.in-progress"></a>`idempotency.in-progress` | 409 | A request with this `Idempotency-Key` is still running; retry after `Retry-After`. |
| <a id="webhook-subscription.limit"></a>`webhook-subscription.limit` | 409 | The merchant already has 10 active webhook endpoints. |
| <a id="idempotency.key-reused"></a>`idempotency.key-reused` | 422 | The `Idempotency-Key` was used for another route or body. |
| <a id="webhook.host-not-allowed"></a>`webhook.host-not-allowed` | 422 | The Market limits webhook hosts and this host is not one of them. |
| <a id="service-area.not-served"></a>`service-area.not-served` | 422 | A stop is outside the Market's service areas. |
| <a id="service-area.crosses-areas"></a>`service-area.crosses-areas` | 422 | Pickup and drop-off are in different service areas. |
| <a id="address.not-found"></a>`address.not-found` | 422 | The address could not be geocoded; send a `point`. |
| <a id="address.point-required"></a>`address.point-required` | 422 | A stop needs a `point` or an `address`. |
| <a id="quote.no-vehicle"></a>`quote.no-vehicle` | 422 | No vehicle type can carry this parcel. |
| <a id="parcel.invalid-weight"></a>`parcel.invalid-weight` | 422 | The weight is not a positive whole number of grams. |
| <a id="parcel.invalid-volume"></a>`parcel.invalid-volume` | 422 | The volume is not a positive whole number of litres. |
| <a id="schedule.window-required"></a>`schedule.window-required` | 422 | A `scheduled` delivery needs a `window`. |
| <a id="schedule.window-not-allowed"></a>`schedule.window-not-allowed` | 422 | An `on_demand` delivery takes no `window`. |
| <a id="schedule.window-too-short"></a>`schedule.window-too-short` | 422 | The window is shorter than the Market allows. |
| <a id="schedule.too-soon"></a>`schedule.too-soon` | 422 | The window starts sooner than the Market's lead time. |
| <a id="schedule.too-far"></a>`schedule.too-far` | 422 | The window is further ahead than the Market allows. |
| <a id="schedule.closed"></a>`schedule.closed` | 422 | The start falls outside the Market's service hours or on a closed date. |
| <a id="delivery.invalid-transition"></a>`delivery.invalid-transition` | 422 | The delivery's status does not allow this (e.g. cancel after pickup). |
| <a id="delivery.edit-after-pickup"></a>`delivery.edit-after-pickup` | 422 | Instructions can change only before pickup. |
| <a id="delivery.nothing-changed"></a>`delivery.nothing-changed` | 422 | The instructions equal the current ones. |
| <a id="sandbox.no-next-step"></a>`sandbox.no-next-step` | 422 | Nothing is left to simulate in this status, or `fail` before the parcel is picked up. |
| <a id="webhook-subscription.no-event-types"></a>`webhook-subscription.no-event-types` | 422 | A webhook endpoint needs at least one event type. |
| <a id="webhook-subscription.unknown-event-type"></a>`webhook-subscription.unknown-event-type` | 422 | An event type is not one of `GET /v1/webhook-events`. |
| <a id="webhook-subscription.disabled"></a>`webhook-subscription.disabled` | 422 | A disabled webhook endpoint has no secret to rotate. |
| <a id="api.rate-limited"></a>`api.rate-limited` | 429 | The key passed its per-minute limit; wait `Retry-After` seconds. |
| <a id="api.disabled"></a>`api.disabled` | 503 | The public API is switched off in this Market. |
| <a id="access.unavailable"></a>`access.unavailable` | 503 | Authentication is unavailable for a moment; retry. |
| <a id="address.geocoding-unavailable"></a>`address.geocoding-unavailable` | 503 | Geocoding is unavailable; retry after `Retry-After` or send a `point`. |
| <a id="tracking.page-unknown"></a>`tracking.page-unknown` | 503 | The Market has no tracking page configured; a tracking link cannot be issued. |

Platform answers outside this list (for example a body too large) use the code `http.<status>`.
