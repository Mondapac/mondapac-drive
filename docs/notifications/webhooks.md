# Delivery webhooks and recipient SMS

The notifications module (`apps/api/src/modules/notifications`) tells merchants about their
deliveries through signed webhooks and tells recipients through SMS. Both are queued in
PostgreSQL (schema `notifications`) when a delivery changes and sent by two worker jobs,
`notifications.webhook-dispatch` and `notifications.sms-dispatch`, every 10 seconds per Market
(and the arriving SMS by `notifications.arriving-sweep`, see below).

## Webhook format (shared with the marketplace carrier adapter)

`POST` to the subscription's HTTPS URL, body `application/json`:

```json
{
  "id": "<event id, UUIDv7>",
  "type": "delivery.booked | delivery.status-changed | delivery.cancelled",
  "occurredAt": "2026-11-02T00:00:00Z",
  "marketId": "AU",
  "data": {
    "deliveryId": "<uuid>",
    "externalReference": "<merchant's reference, e.g. the sub-order id>",
    "status": "PICKED_UP",
    "previousStatus": "AT_PICKUP",
    "reason": "<code, optional>"
  }
}
```

Headers:

| Header             | Value                                                      |
| ------------------ | ---------------------------------------------------------- |
| `Drive-Timestamp`  | Unix seconds of this attempt                               |
| `Drive-Signature`  | `v1=<hex>`; more than one `v1=` entry may appear, comma separated |
| `Drive-Event-Id`   | the body's `id`: the receiver's deduplication key          |
| `Drive-Event-Type` | the body's `type`                                          |

`<hex>` is the lowercase hex HMAC-SHA256 of `<Drive-Timestamp>.<raw body bytes>` under the
subscription's secret. A receiver must:

1. parse `Drive-Timestamp` as a plain integer and refuse it when it is more than 300 s away from
   its own clock (replay window);
2. compute the HMAC over the raw body exactly as received (before any JSON parsing);
3. accept when any `v1` entry equals it, compared in constant time;
4. deduplicate on `Drive-Event-Id`: a retry or an operator re-send repeats the same id and body.

The reference implementation is `verifyWebhookSignature` in
`infrastructure/hmac-webhook-signer.ts`. Delivery is at least once and in no guaranteed order;
compare `occurredAt` or the status sequence before applying a change.

### Fee lines and proof (package 109)

- `delivery.fee-line-recorded` (subscribe to it by name): one call per fee line Drive records
  for a delivery, at least once, deduplicated on `id` like every other type. Drive computes every
  delivery cost; this is how the merchant learns each one, so subscribe to it.

  ```json
  { "id": "<event id>", "type": "delivery.fee-line-recorded", "occurredAt": "...", "marketId": "AU",
    "data": { "deliveryId": "...", "externalReference": "...",
      "feeLine": { "id": "...", "kind": "delivery-fee | waiting-fee | cancellation-fee | credit",
        "amount": "1150", "tax": "105", "currency": "AUD", "occurredAt": "...",
        "recordedAt": "...", "capped": false },
      "deliveryTotal": { "amount": "1150", "tax": "105", "currency": "AUD", "lines": 1 } } }
  ```

  Amounts are minor units as text, signed (a credit is negative), `tax` inside `amount`.
  `deliveryTotal` is the delivery's charges up to and including this line, in the order Drive
  recorded the lines (`recordedAt`, then `id`): keep the one of the latest line and a missed call
  is healed by the next one. `GET /billing/fee-lines` reads every line back
  (docs/delivery/carrier-api.md).
- `delivery.status-changed` to `DELIVERED` adds `data.proof`: `{ method: "pin" | "photo" |
  null, deliveredAt, attempt, temperatureCelsius | null }`. Never the PIN or a photo.

## Secrets

A subscription's secret is never stored. It is
`base64url(HMAC-SHA256(NOTIFICATIONS_WEBHOOK_KEY, "drive.webhook-secret.v1:<subscription id>:<version>"))`,
shown to the merchant once when the subscription is created or its secret rotated. Rotation adds
one to the version. For the Market's `notifications.webhooks.rotationOverlapMinutes` after a
rotation every call carries two `v1=` entries, the new secret's first and the previous one's,
so the merchant can switch its receiver without losing a call; then only the new one. A second
rotation inside the overlap ends the oldest secret at once, so at most two entries are ever sent
(the marketplace accepts up to four). `NOTIFICATIONS_WEBHOOK_KEY` (base64, at least 32 random
bytes) is required outside an explicit `development` or `test` run, and wherever Twilio
credentials are set. Without it such a run derives a local stand-in from a constant and its
`DATABASE_URL`, so the source alone does not reproduce it.

## Routes

Merchant (`Authorization: Bearer <merchant API key>`, `x-market-id`), always the key's own
subscriptions; another merchant's answers 404:

| Route | Permission |
| --- | --- |
| `POST /notifications/webhook-subscriptions` `{url, eventTypes}`: answers the secret once | `notifications.webhook.manage` |
| `GET /notifications/webhook-subscriptions`: newest first, no secrets | `notifications.webhook.view` |
| `PUT /notifications/webhook-subscriptions/:id/event-types` `{eventTypes}` | `notifications.webhook.manage` |
| `POST /notifications/webhook-subscriptions/:id/rotate-secret`: answers the new secret once | `notifications.webhook.manage` |
| `POST /notifications/webhook-subscriptions/:id/disable` | `notifications.webhook.manage` |

Admin panel (session cookie, CSRF on POST), key `notifications.webhook-call.resend` (platform;
the Platform Administrator and the default operator role, seed v5, hold it):

- `GET /notifications/admin/webhook-calls/dead`: dead-lettered calls, with ids and codes only,
  and the `merchantId` of each call's subscription (intended: a re-sender may already re-send
  the call; Hassan #51 L1);
- `POST /notifications/admin/webhook-calls/:id/resend`.

Admin panel, key `notifications.webhook-subscription.view` (platform; the Platform
Administrator and the default operator role, seed v6, hold it). Holding the re-send key alone is
not enough:

- `GET /notifications/admin/webhook-subscriptions?merchantId&after&limit` lists the Market's
  subscriptions (one merchant's, or every merchant's without `merchantId`), newest first. `limit`
  is 1 to 100 and defaults to 50. The answer is `{ items, next }`: each item is
  `{ id, merchantId, url, eventTypes, status, secretVersion, previousSecretValidUntil, createdAt }`
  and never holds a secret. The `url`'s query is masked as `?…`, because a merchant may put its
  receiver's own token there (Hassan #51 M1). `next` is the `after` of the next page, or null on
  the last page.

Every change is audited (`notifications.webhook-subscription.created`, `.event-types-changed`,
`.secret-rotated`, `.disabled`, `notifications.webhook-call.resent`), without URL or secret.

## Retries and dead letters

Any answer other than 2xx, a timeout (10 s) or a network failure is retried after
`firstRetrySeconds`, doubling up to `maxRetrySeconds`, for `maxAttempts` attempts in all
(`notifications.webhooks` in the Market file). `410 Gone`, a URL that resolves to a private
address and a disabled subscription dead-letter at once. An operator re-sends a dead call
(`ResendWebhookCall`, the admin route above): same id and body, a fresh count of attempts. An attempt that throws is
recorded as a retryable `notifications.internal` failure, and a message whose attempts ran out
without a recorded outcome is dead-lettered rather than claimed again.

## SSRF controls

Subscription URLs are HTTPS on port 443 or 8443, without credentials or fragment, and not a
private IP or internal name. On every attempt the host is resolved and every address must be public (no private,
loopback, link-local, CGNAT, documentation, multicast or reserved range, IPv6 outside global
unicast, or an IPv4-mapped, NAT64 or 6to4 address of one); the connection goes only to a checked
address. Redirects are not followed; at most 4 KB of an answer is read.

## Recipient SMS

`booked` (with the tracking link), `on_the_way` (picked up), `arriving` (the courier nears the
drop-off, see below), `delivered` and `failed`, from the Market's templates in
`notifications.sms`, which may name only `{reference}` and `{trackingUrl}`; the opt-out text is
appended. The booked message also carries the delivery's
proof-of-delivery PIN, when it has one, through the Market's `pinText` (which names `{pin}`); the
PIN must be 4 to 8 digits and appears in no other message. The tracking link is
`trackingPageUrl` with a token tracking issues at each attempt (`IssueTrackingLink`); while the
delivery is not tracked yet the SMS is retried. The merchant reference is cut to 32 characters of
`A-Z a-z 0-9 - _ #`, so it can never become a link. Only numbers with one of the Market's
`allowedCallingCodes` get an SMS (SMS pumping control); enable Twilio Geo Permissions to match. The recipient's number and PIN are read from the delivery at each attempt
(`DeliveryRecipients.forNotification`) and handed only to the SMS provider (Twilio, `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`); no number, PIN or message
text is stored or logged. Without Twilio settings every SMS fails and is retried until it dies.

### Courier arriving (package 81)

`notifications.sms.arriving` (`enabled`, `radiusMetres`; AU off and 500 m, ZZ on and 300 m) and
`templates.arriving`. The `notifications.arriving-sweep` job (every 30 s per Market, system actor,
nothing while off) asks tracking's `FindArrivingDeliveries` which `PICKED_UP` deliveries have
their courier's live position within `radiusMetres` (straight line, boundary included) of the
drop-off, and queues an `arriving` SMS for each without one. The unique key (market, delivery,
kind) keeps it to one per delivery, also after a re-attempt. A delivery picked up within the
radius of its drop-off gets none (the "on the way" SMS just went out). Tracking reads at most
2000 running deliveries per sweep, 200 per page, and each courier's position once; a courier
without a fresh position is not arriving. The SMS carries no event behind it: its `event_id` is
a new id of the sweep. The operator's "re-send tracking link" still re-sends the newest booked
or on-the-way message, never the arriving one. All of it is a setting of the `recipient-texts`
page (two admins: it costs one more SMS per delivery).

### Language

The top-level `templates`, `pinText` and `optOutText` are in the Market's `language` (AU `en`).
`notifications.sms.translations` holds the same three in more languages, by tag (at most 12;
every template, the PIN text and the opt-out text, with the same rules as the default ones). The
recipient's language comes from the booking (`dropoff.language`, see
`docs/delivery/carrier-api.md`) and is read with the number at each attempt
(`DeliveryRecipients.forNotification`). The SMS is in that language when the Market has it
(exact tag, else its primary language: `fa-IR` takes `fa`), else in the Market's own.

## A status can move backwards

A courier can undo an automatic (geofence) arrival within a short time (docs/places.md). Drive then
publishes `delivery.status-changed` with the earlier status: `AT_PICKUP` -> `ASSIGNED` or
`AT_DROPOFF` -> `PICKED_UP`. Consumers must take the latest event's `status` as the truth and must
not assume the order of statuses only goes forward.

## Source events

Subscriptions `notifications.delivery-booked`, `notifications.delivery-status-changed` and
`notifications.delivery-cancelled` consume `delivery.booked.v1`, `delivery.status-changed.v1` and
`delivery.cancelled.v1` (ids and codes only) and call `RecordDeliveryChange` as the Market's
system actor. It reads the merchant and its `externalReference` from the delivery module, then
queues in one `runOnce` unit with the `notifications.inbox` row, so a repeated event queues
nothing. Event statuses are lower-case codes (`picked-up`); the webhook body names them as the
delivery API does (`PICKED_UP`). An event of a delivery the delivery module does not know is
refused and retried.
