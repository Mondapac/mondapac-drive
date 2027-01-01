# Delivery carrier API (what the marketplace calls)

The marketplace's real-time carrier integration (marketplace
`docs/modules/shipping/carrier-mondapac-drive.md`, handoff 09b) calls two delivery routes with a
merchant API key (`Authorization: Bearer mk1_...`) and the Market header (`x-market-id`):

| Route | Use |
| --- | --- |
| `POST /delivery/quotes` | Live price at checkout. The marketplace sends postcodes only, the postcode standing in as the address, and reads `total`. |
| `POST /delivery/deliveries` | Booking. Idempotent on (merchant, `externalReference`): a repeat answers 200 with the first delivery. |
| `POST /delivery/deliveries/:id/cancel` | Cancel; 409 when no longer cancellable. |
| `POST /delivery/deliveries/:id/ready` | The seller has the order ready (package 101, below). |
| `GET /delivery/seller-scorecards` | The weekly seller scorecard, JSON or CSV (package 101, below). |
| `GET /billing/fee-lines` | Every cost Drive recorded for the merchant's deliveries (package 109, below). |

`externalReference` is shown to the recipient on the public tracking page (`apps/track`) until
the link expires, unless the booking gives a `displayReference` (package 109, below): send an
order number, never a name, phone or address.

## Marketplace integration fields (package 109)

All additive: a client that ignores them keeps working.

- **Quote** (`POST /delivery/quotes`) also answers `expiresAt` (ISO 8601: quote again after it;
  Drive holds no price, send `expectedTotal` at booking to be refused on a change rather than
  charged a new price), and `pickupEtaMinutes` / `dropoffEtaMinutes` (minutes from now for an
  on-demand quote; `null` for a scheduled one, whose window is the promise). Settings section
  `quote-terms`: `validMinutes` (AU 10), `pickupEtaMinutes` (AU 15), `averageSpeedKmh` (AU 30),
  `dropoffStopMinutes` (AU 5); drop-off ETA = pickup ETA + quoted distance at the speed + stop.
- **Display reference**: booking field `displayReference`, optional, 1 to 32 of
  `A-Z a-z 0-9 - _ #` (`400` otherwise). The recipient's SMS and tracking page show it instead of
  `externalReference`; webhooks, idempotency and the merchant's reads keep `externalReference`.
  The booking answer and `GET /delivery/deliveries/:id` echo it (`null` when none).
- **Proof**: `GET /delivery/deliveries/:id` answers `proof`, `null` until delivered, then
  `{ method: "pin" | "photo" | null, deliveredAt, attempt, temperatureCelsius | null }`. The
  same object is in the `DELIVERED` `delivery.status-changed` webhook (`data.proof`). Never the
  PIN, a photo or its reference.
- **Fee lines**: Drive computes every delivery cost; the marketplace computes none. Each line
  Drive records (`delivery-fee` on delivered or returned, `waiting-fee` beside it,
  `cancellation-fee` on a cancellation after assignment, `credit` negative) is told by the
  `delivery.fee-line-recorded` webhook (docs/notifications/webhooks.md) with the delivery's total
  so far, and can be read with `GET /billing/fee-lines`:
  - query: `deliveryId` or `externalReference` (one delivery: the answer adds `deliveryTotal`),
    `recordedFrom` (ISO 8601 with offset), `after` (the previous page's `next`), `limit` 1..200
    (default 100);
  - answer `{ lines: [{ id, kind, deliveryId, externalReference, amount, tax, currency,
    occurredAt, recordedAt, capped }], next, deliveryTotal? }`; amounts are minor units as text,
    signed, `tax` inside `amount`; `deliveryTotal` is `{ amount, tax, currency, lines }` or `null`;
  - lines come in the order Drive recorded them; to catch up after downtime, read from the last
    `recordedAt` you hold minus a few minutes and skip ids you already have.
  Another merchant's delivery answers no line and a `null` total.

## Recipient language (optional, package 81)

A booking may name the recipient's language for the SMS in `dropoff.language`:

```json
"dropoff": {
  "address": "...", "postcode": "4000", "contactName": "...", "contactPhone": "+61400111222",
  "language": "fa"
}
```

- A BCP 47 tag of a language (2 or 3 letters), an optional script (4 letters) and an optional
  region (2 letters or 3 digits): `en`, `fa`, `ar`, `zh-Hant`, `pt-BR`, `es-419`. At most 12
  characters, any letter case; Drive stores it in canonical case (`FA-ir` is kept as `fa-IR`).
  Anything else (`english`, `en_US`, extensions such as `en-US-u-ca-gregory`, a number or null)
  answers `400`. Only the drop-off takes it; `pickup.language` is refused.
- Leave it out when unknown: the recipient then gets the Market's language
  (`notifications.sms.language`, AU `en`).
- A language the Market has no SMS texts for is not an error: the recipient gets the Market's
  language. `fa-IR` uses the Market's `fa` texts when it has no `fa-IR` ones.
- It applies to every SMS of the delivery (booked, on the way, arriving, delivered, failed) and
  is kept when an operator books the delivery again. It is never in an event or a webhook.

## Parcels and labels (optional, package 93)

A booking may list its parcels: `parcels: [{ "barcode": "9300000000017" }, {}]` (1 to the
Market's `scanning.maxParcels`, at most 50). A parcel with a `barcode` keeps it (printable
ASCII, no spaces, 1-64 characters, unique in the booking); one without gets a Drive code such
as `MDB2C3D4E5F601`. Without `parcels` the delivery has one Drive-labelled parcel. Too many
answers 422 `parcel.too-many`, a code twice `parcel.duplicate-code`.

`GET /delivery/deliveries/{id}/labels.pdf` (the merchant's own booking) answers the labels,
one A6 page per parcel: delivery number, reference (`displayReference` when the booking gives
one, else `externalReference`), drop-off suburb and postcode, "parcel i of
n" and the code as a QR symbol or a Code 128 barcode (the Market's `scanning.labelFormat`).
No name, phone or street is printed.

Couriers scan the parcels at pickup and at the drop-off where the Market, area or merchant asks
for it (`scanning.pickup` / `scanning.dropoff`: `off`, `optional`, `required`). Every scan,
wrong parcel and dispatcher override is kept in the delivery's chain of custody (panel, delivery
page). A wrong parcel, or a missing scan where required, holds pickup or delivery until the
courier scans the right parcels or a dispatcher overrides with a reason (audited). The courier's
position at a scan is cleared after `scanning.pointRetentionDays`.

## Prep time, order ready and the seller scorecard (package 101)

- A booking may name the seller's expected prep minutes, `prepMinutes` (0 to 240, at most the
  Market's `delivery.sellers.sla.maxPrepMinutes`; a longer one is `422 ready.prep-too-long`).
  Absent, an on-demand booking takes the Market's `defaultPrepMinutes` (0: no expected ready
  time). Drive expects the order ready `prepMinutes` after booking.
- `POST /delivery/deliveries/:id/ready` (no body) says the seller has the order ready. Recorded
  once: a repeat answers the first signal with `changed: false`. `409 ready.too-late` after the
  pickup; another merchant's delivery is `404`. Answer:
  `{ deliveryId, prepMinutes, readyBy, readyAt, changed }`.
- Ready gating (settings section `seller-sla`, `off`, `shadow` or `on`; AU starts in shadow):
  while on, an on-demand delivery with an expected ready time is offered to couriers only
  `offerLeadMinutes` before that time, or at once when the ready signal comes. A dispatcher can
  assign it by hand at any moment. Shadow offers at once and only measures.
- `GET /delivery/seller-scorecards?week=YYYY-MM-DD[&format=csv]`: the weekly scorecard (Monday
  to Sunday, Market zone; the current week when absent) of the merchant's own sellers: prep on
  time against the promise, average courier wait at the pickup, orders not ready, wait before
  ready, cold-chain readings over the limit at the pickup, waiting charges of the seller's fault
  and of all pickups (minor units), courier pickup rating (null until couriers rate pickups,
  package 95). A week ahead is `422 scorecard.week-ahead`.
- Marketplace follow-up: send `prepMinutes` at booking, call `/ready` when the seller marks the
  order packed, pull the scorecard weekly.

## Returns, multi-seller orders and restricted items (optional, package 102)

A booking may carry three more fields (see also `docs/delivery/returns-verification.md`):

```json
"return": { "type": "customer-return", "rmaReference": "RMA-1001", "originalDeliveryId": "0190..." },
"orderReference": "ORD-5521",
"itemCategories": ["tobacco"]
```

- `return`: the delivery is a reverse pickup, from the customer (`pickup`) back to the seller or
  a hub (`dropoff`). `type` is one of the Market's return types (`delivery.returns.types`, AU
  `customer-return` and `exchange`); its fee is added to the quote as `breakdown.returnFee`, with
  the Market's tax rule. `rmaReference` is the merchant's return id (max 128). `originalDeliveryId`,
  when Drive delivered the original, must be the merchant's own delivered delivery, at most
  `maxDaysAfterDelivery` days ago. Where `scheduledOnly` is on (AU), a return needs a window.
  Refusals: `return.off`, `return.type-unknown`, `return.window-required`,
  `return.original-not-found`, `return.original-not-delivered`, `return.too-late`.
  Labels and QR codes come from the normal parcel labels (package 93).
- `orderReference`: the same value on several bookings of one merchant makes them one
  multi-seller order going to one customer. All parts must drop off within
  `consolidation.maxDropoffGapMetres` of each other, at most `consolidation.maxPickups` parts
  (`consolidation.too-many-pickups`, `consolidation.dropoff-mismatch`). While the Market's
  `consolidation.mode` is `on`, dispatch gives the remaining parts to the courier who took the
  first; `shadow` only counts.
- `itemCategories`: codes of the Market's restricted categories (`verification.categories`, AU
  `tobacco` 18+, `knives` 18+, `prescription-medicine` ID only). The courier then checks the
  recipient's ID (and age) at the door before the hand-over; a refusal fails the delivery with
  reason `id-check-refused: <reason>` and, by default, starts the return to the pickup. An
  unknown code answers `verification.category-unknown`.

## Response time

The marketplace gives one attempt 2.5 s and makes at most two. Drive budgets **2 s at p95** for
a quote and a booking, geocoding included (`test/db/delivery-speed.db-spec.ts` measures it on
the real stack with a fake map provider at 120-420 ms latency: about 0.8-0.9 s at p95 in AU and
ZZ).

- **Geocoding** (stops sent without `point`) waits at most the Market's
  `delivery.responseBudget.geocodeMs` (AU 900 ms). Found points are kept in the API process for
  `geocodeCacheSeconds` (AU 24 h), keyed by an HMAC of the Market, the normalised address and the
  postcode under a per-process key, so no address is ever a cache key. Misses are not kept.
- **A slow geocode** answers `503 address.geocoding-unavailable` with `Retry-After: 2`. The lookup
  keeps running and fills the cache, and a request for the same address meanwhile joins it, so
  the retry is quick.
- **Road distance** waits at most `routeMs` (AU 700 ms). When routing is slower, down, or has no
  key, the quote uses the straight line times `estimateRoadFactor` (AU 1.3) and answers
  `distanceEstimated: true`. The price is still the price: a booking quoted from an estimate is
  priced again at booking (from the road distance when routing has answered by then), so a
  booking that sends `expectedTotal` may get `409 quote.price-changed`.

## Throttling and retries

- Every route is behind the platform's per-origin limiter (`requestLimits.defaultPerMinute`,
  AU 300 per minute per client address, counted across Markets). Over the limit the answer is
  `429 request.throttled` with `details.retryAfterSeconds` and a `Retry-After` header (seconds).
  The marketplace is one origin, and a checkout may quote up to 10 sellers: 300 per minute is
  about 30 checkouts a minute before quotes fall back to the flat fee.
- `Retry-After` is sent on `429 request.throttled` and `503 address.geocoding-unavailable`.
  Clients should wait at least that long before retrying.

## Quote bounds

The marketplace drops a quote outside its Market's `carrier.realTime.quoteBounds` (AU 500..10000
minor units, tax included) and charges its flat fee instead. The AU rate card stays inside the
bounds for every parcel a bicycle or motorbike carries, and for a car up to 56-60 km (by
temperature) and a van up to 31-34 km; see the handoff 34 result note for the table.
