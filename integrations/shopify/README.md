# Mondapac Drive for Shopify

A small app server (Node 24, no dependencies) for one Shopify shop:

- a **carrier service** callback that shows the Drive price at checkout;
- **order webhooks** that book a Drive delivery when an order is fulfilled and cancel it when
  the order is cancelled;
- a **Drive webhook** receiver that writes tracking and delivery progress to the fulfilment.

It is not part of the pnpm workspace or CI.

## Install

In the shop, create a custom app with the scopes `write_shipping`, `read_orders`,
`write_fulfillments` and `write_merchant_managed_fulfillment_orders`, and note its API secret
and Admin API access token. Carrier-calculated shipping must be available on the shop's plan.
The app uses the REST Admin API, which Shopify treats as legacy: a public App Store app would
need the GraphQL API instead.

In Drive, create a merchant API key and a webhook subscription for
`https://<app host>/webhooks/drive` with all three delivery event types.

Run the app behind HTTPS:

```sh
node src/main.ts
```

## Configure (environment variables)

| Variable | Meaning |
| --- | --- |
| `SHOPIFY_SHOP_DOMAIN` | `<shop>.myshopify.com` |
| `SHOPIFY_API_SECRET` | verifies Shopify webhooks |
| `SHOPIFY_ACCESS_TOKEN` | Admin API token |
| `SHOPIFY_API_VERSION` | default `2026-10` |
| `CARRIER_PATH_TOKEN` | random, 16+ characters; part of the callback URL |
| `DRIVE_BASE_URL` | https (http only for localhost) |
| `DRIVE_API_KEY` | `mk1_...` |
| `DRIVE_MARKET_ID`, `DRIVE_CURRENCY` | the Market and its ISO 4217 currency (no defaults) |
| `DRIVE_WEBHOOK_SECRET` | shown once when the subscription is created |
| `PICKUP_ADDRESS`, `PICKUP_POSTCODE`, `PICKUP_CONTACT_NAME`, `PICKUP_CONTACT_PHONE`, `PICKUP_NOTES` | the store (notes optional) |
| `PARCEL_WEIGHT_GRAMS` (2000), `PARCEL_VOLUME_LITRES` (10), `PARCEL_TEMPERATURE` (`ambient`) | used when items have no weight; volume and temperature always |
| `DRIVE_MODE` | `on_demand` (default) or `scheduled` |
| `SCHEDULED_LEAD_MINUTES` (120), `SCHEDULED_WINDOW_MINUTES` (120) | the window of a scheduled delivery, counted from the request; it does not follow opening hours |
| `DRIVE_VEHICLE` | optional: `bicycle`, `motorbike`, `car`, `van` |
| `SERVICE_NAME` | checkout label, default `Mondapac Drive` |
| `REFERENCE_PREFIX` | default `shopify-`; the order id follows it |
| `BOOK_ALL_ORDERS` | `true` books every fulfilled order, not only those that chose Drive |
| `DRIVE_TIMEOUT_MS` | default 4000 |
| `PORT` (3000), `STATE_FILE` (`data/state.json`) | |

`STATE_FILE` links orders to deliveries (ids and tracking links, no personal data). Keep it on
persistent disk and run a single instance.

## Register with Shopify

With `$TOKEN` the access token and `$BASE` = `https://<shop>/admin/api/2026-10`:

```sh
curl -X POST "$BASE/carrier_services.json" -H "X-Shopify-Access-Token: $TOKEN" \
  -H 'Content-Type: application/json' -d '{"carrier_service":{"name":"Mondapac Drive",
  "callback_url":"https://<app host>/carrier-service/<CARRIER_PATH_TOKEN>","service_discovery":true}}'
```

Then add the carrier to a shipping zone, and create the webhooks `orders/fulfilled` and
`orders/cancelled` (format JSON) pointing to `https://<app host>/webhooks/shopify`. Webhooks
must be created with the app's token so that they are signed with its secret.

## Behaviour

- Any quote failure (outside the service area, error, timeout, other currency) shows no Drive
  rate.
- One delivery per order, booked at the first `orders/fulfilled`, with
  `Idempotency-Key: shopify:<shop>:<order id>:<fulfilment id>`. Temporary failures answer 503
  so Shopify retries. A permanent refusal, or an order without name, phone, postcode and
  address, is logged (`booking.failed`, `booking.missing-details`) and not retried.

## What is sent to Drive

- Quote: store address and postcode, the destination **postcode only**, parcel size. No
  personal data.
- Booking: recipient name, phone, delivery address, postcode and language, the store contact,
  and the order id as reference (shown on the public tracking page).
- Logs hold ids and codes only.

## Tests

```sh
cd integrations/shopify
node --test "test/*.test.ts"          # no install needed
../../node_modules/.bin/tsc -p .      # optional type check, uses the repository's TypeScript
```
