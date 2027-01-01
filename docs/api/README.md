# Mondapac Drive merchant API v1

The public API that outside stores and their plugins use to price and book last-mile deliveries
with Mondapac Drive, follow them, and receive signed webhooks.

- Reference: [`openapi-v1.yaml`](openapi-v1.yaml) (OpenAPI 3.1)
- Errors: [`errors.md`](errors.md)
- Postman: [`postman/mondapac-drive-v1.postman_collection.json`](postman/mondapac-drive-v1.postman_collection.json)
- Webhook format and signature: [`../notifications/webhooks.md`](../notifications/webhooks.md)

Base URL in the examples: `https://api.example.com`. Every route is under `/v1`.

## Authentication

Every request carries two headers:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <merchant API key>`; keys start `mk1_` (older `ms1_` keys still work) |
| `x-market-id` | the Market the key belongs to, e.g. `AU` |

Keys are issued by Drive administrators in the admin panel (API clients page). The same page
sets a key's **scopes** and its own **request limit**. A key without a profile holds every scope
at the Market's default limit.

| Scope | Routes |
| --- | --- |
| (none) | `GET /v1/me` |
| `quotes:write` | `POST /v1/quotes` |
| `deliveries:read` | `GET /v1/deliveries`, `GET /v1/deliveries/{id}`, `GET /v1/deliveries/{id}/proof`, `POST /v1/deliveries/{id}/tracking-link` |
| `deliveries:write` | `POST /v1/deliveries`, `PATCH /v1/deliveries/{id}/instructions`, `POST /v1/deliveries/{id}/cancel`, `POST /v1/sandbox/deliveries/{id}/advance` |
| `webhooks:read` | `GET /v1/webhook-events`, `GET /v1/webhook-endpoints` |
| `webhooks:write` | `POST /v1/webhook-endpoints`, `PUT /v1/webhook-endpoints/{id}/event-types`, `POST /v1/webhook-endpoints/{id}/rotate-secret`, `POST /v1/webhook-endpoints/{id}/disable` |

A write scope does not imply its read scope. A missing key answers 401 `access.unauthenticated`,
a missing scope 403 `api.scope-missing`, and a Market with the API switched off 503
`api.disabled`. A key only ever sees its own merchant's data: another merchant's delivery or
webhook endpoint answers 404, as a missing one.

## Environments

| | Live | Sandbox |
| --- | --- | --- |
| Market | a live Market | a sandbox Market (only a sandbox stack can enable it) |
| `mode` in `GET /v1/me` | `live` | `test` |
| Couriers | real | simulated with `POST /v1/sandbox/deliveries/{id}/advance` |

Test keys are the keys of a sandbox Market. The simulator route answers 403 `api.sandbox-only`
in a live Market. Simulated steps fire the same webhooks as a real courier.

## Quick start

```sh
export DRIVE=https://api.example.com KEY=mk1_xxx MARKET=AU
H=(-H "Authorization: Bearer $KEY" -H "x-market-id: $MARKET" -H 'Content-Type: application/json')
```

1. Check the key:

```sh
curl "${H[@]}" $DRIVE/v1/me
# {"object":"api_key","merchantId":"…","keyId":"…","mode":"test","scopes":[…],"requestsPerMinute":120,"plugins":{"shopify":true,"woocommerce":true}}
```

2. Price a delivery (no booking). A stop needs its postcode and a point or an address:

```sh
curl "${H[@]}" -X POST $DRIVE/v1/quotes -d '{
  "pickup":  {"postcode":"4000","address":"1 Example St, Brisbane City QLD"},
  "dropoff": {"postcode":"4101","point":{"lat":-27.48,"lng":153.02}},
  "parcel":  {"weightGrams":2000,"volumeLitres":10,"temperature":"ambient"},
  "mode": "on_demand"
}'
# {"object":"quote","serviceArea":"…","vehicle":"bicycle","total":{"amount":"1250","currency":"AUD"},…}
```

3. Book it. Send an `Idempotency-Key` and, optionally, the quoted total as `expectedTotal`
   (409 `quote.price-changed` if the price moved):

```sh
curl "${H[@]}" -X POST $DRIVE/v1/deliveries -H "Idempotency-Key: $(uuidgen)" -d '{
  "externalReference": "order-1001",
  "pickup":  {"address":"1 Example St, Brisbane City QLD","postcode":"4000","contactName":"Store","contactPhone":"+61 7 0000 0000"},
  "dropoff": {"address":"2 Sample Rd, South Brisbane QLD","postcode":"4101","contactName":"A. Customer","contactPhone":"+61 400 000 000","notes":"Leave at reception","language":"en"},
  "parcel":  {"weightGrams":2000,"volumeLitres":10,"temperature":"ambient"},
  "mode": "on_demand",
  "expectedTotal": "1250"
}'
# 201 {"object":"delivery","id":"0193…","status":"DISPATCHING",…}
```

   Booking is also idempotent on `externalReference`: booking the same reference again answers
   200 with the existing delivery.

4. Follow it: `GET /v1/deliveries/{id}` (with its history), or list with
   `GET /v1/deliveries?status=PICKED_UP,AT_DROPOFF`. Better: receive webhooks.

5. Add a webhook endpoint (public HTTPS). The answer carries the signing `secret` **once**:

```sh
curl "${H[@]}" -X POST $DRIVE/v1/webhook-endpoints -d '{
  "url": "https://shop.example.com/drive/webhooks",
  "eventTypes": ["delivery.booked","delivery.status-changed","delivery.cancelled"]
}'
```

   Verify every call as described in [webhooks.md](../notifications/webhooks.md): HMAC-SHA256
   of `<Drive-Timestamp>.<raw body>` in `Drive-Signature: v1=<hex>`, a 300 s replay window, and
   deduplication on `Drive-Event-Id`. Delivery is at least once, in no guaranteed order.

6. In a sandbox Market, move the delivery one courier step at a time:

```sh
curl "${H[@]}" -X POST $DRIVE/v1/sandbox/deliveries/$ID/advance -d '{"step":"next"}'
# {"step":"fail"} fails it at the door once picked up
```

   Then `GET /v1/deliveries/{id}/proof` once it is `DELIVERED`, and
   `POST /v1/deliveries/{id}/tracking-link` for a recipient tracking link.

## Conventions

- JSON in and out; unknown body fields are refused (400 `validation.failed`).
- Money: integer **minor units as decimal strings** plus an ISO 4217 currency,
  `{"amount":"1250","currency":"AUD"}`. `expectedTotal` is sent the same way.
- Times: ISO 8601 with offset (`window.start`, `window.end`), answered in UTC.
- Ids: UUIDs. A malformed id in a path answers 404.

## Pagination

`GET /v1/deliveries` is newest first. Query: `limit` (1 to 100; default and ceiling are Market
settings), `starting_after` (the `nextCursor` of the previous page), `status` (comma separated),
`external_reference`.

```json
{ "object": "list", "data": [ … ], "hasMore": true, "nextCursor": "0193…" }
```

`nextCursor` is null on the last page. The webhook lists answer `{ "object": "list", "data" }`.

## Idempotency

`POST /v1/deliveries`, `PATCH /v1/deliveries/{id}/instructions` and
`POST /v1/deliveries/{id}/cancel` honour an `Idempotency-Key` header (1 to 255 visible ASCII
characters; use a UUID per operation).

- The first answer is kept for the Market's `idempotencyHours` (a setting, e.g. 24 hours). A
  retry with the same key, route and body answers it again with `Idempotent-Replayed: true`.
- Body key order does not matter; the key is scoped to the merchant.
- The same key with another route or body: 422 `idempotency.key-reused`.
- A retry while the first request still runs: 409 `idempotency.in-progress` with `Retry-After`.
- Kept: 2xx and 4xx answers other than 409 and 429. Not kept: 5xx, 409 and 429; a retry with
  the same key runs the request again.
- An invalid key: 400 `idempotency.key-invalid`.
- Expired records (and the answers they keep) are deleted every 10 minutes by the
  `merchant-api.idempotency-purge` job.

## Rate limits

Each key has a per-minute limit (its own, or the Market default). Every admitted answer carries:

| Header | Meaning |
| --- | --- |
| `RateLimit-Limit` | requests allowed this minute |
| `RateLimit-Remaining` | requests left this minute |
| `RateLimit-Reset` | seconds until the minute ends |

Over the limit: 429 `api.rate-limited` with `Retry-After` (seconds).

## Versioning

- v1 changes only additively: new routes, new optional request fields, new response fields, new
  enum values (statuses, event types, error codes). Clients must ignore unknown fields and
  handle unknown values.
- A breaking change ships as `/v2`, announced in advance; v1 keeps working during the notice
  period.

## Store plugins

- Shopify: [`integrations/shopify/README.md`](../../integrations/shopify/README.md)
- WooCommerce: [`integrations/woocommerce/README.md`](../../integrations/woocommerce/README.md)

`GET /v1/me` reports which plugins the Market offers (`plugins.shopify`, `plugins.woocommerce`).

## Market settings (Settings > Merchant API)

Operators tune the API per Market: on or off, default and highest requests per minute,
idempotency hours (1 to 168), default and highest page size, sandbox (only where the Market file
allows it), the plugins offered, and an optional allow-list of webhook hosts (a host or its
sub-domains; 422 `webhook.host-not-allowed` otherwise).

## Older merchant routes

The routes the marketplace adapter uses (`/delivery/quotes`, `/delivery/deliveries...`,
`/notifications/webhook-subscriptions...`) pass the same key policy as v1
(`platform/api-key-policy`, `@RequiresApiScope`). Their refusals keep the older
`{ statusCode, code, message }` shape.

- A key with a profile (set in the panel under API clients) meets every check there: the
  Market's API switch, its scopes, its per-minute limit and the webhook host allow-list.
- A key without a profile (such as the marketplace's) holds every scope and, on these older
  routes only, is neither stopped by the API switch nor counted against a per-key limit, so
  onboarding the public API never throttles or stops the existing integration. On `/v1` the same
  key meets the switch and the Market's default limit.
- Every new merchant route must carry `@RequiresApiScope`; the app refuses to start otherwise.
