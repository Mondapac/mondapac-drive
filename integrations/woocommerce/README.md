# Mondapac Drive for WooCommerce

The plugin in `mondapac-drive-shipping/` (PHP 8.1+, WooCommerce) shows the live Drive price at
checkout, books a delivery when an order reaches the chosen status, cancels it when the order is
cancelled, and records status and tracking from Drive webhooks. It works with High-Performance
Order Storage. It is not part of the pnpm workspace or CI.

## Install

Zip the `mondapac-drive-shipping` folder, upload it under Plugins > Add New, and activate it.

## Configure

1. WooCommerce > Settings > Shipping > Mondapac Drive: base URL (https), merchant API key
   (`mk1_...`), market id, currency (must equal the store currency), pickup address, postcode
   and contact, default parcel size and temperature, mode, booking status.
2. In Drive, create a webhook subscription for the URL shown under "Webhook secret"
   (`/wp-json/mondapac-drive/v1/webhook`) with all three delivery event types, and paste the
   secret.
3. Add "Mondapac Drive" to a shipping zone.

The key and secret are stored in the WordPress options table and are not printed back in the
settings form; protect database backups accordingly.

## Behaviour

- No Drive rate is shown outside the service area, on any error or timeout (5 s), or when the
  currencies differ. A rate is cached for 5 minutes per request content.
- Item weights are summed; if any item has none, the default weight is used. Volume and
  temperature come from the settings.
- Booking runs through Action Scheduler with `Idempotency-Key: wc-<site hash>-<order id>`.
  Temporary failures are retried up to 6 times; the order action "Book Mondapac Drive delivery"
  books by hand. One delivery per order: a cancelled order that is reopened is not booked again.
- A scheduled window starts the set minutes after the request; it does not follow opening hours.
- The delivery id, status and tracking link are stored on the order and shown in order admin.

## What is sent to Drive

- Quote: store address and postcode, the destination **postcode only**, parcel size. No
  personal data.
- Booking: recipient name, phone, delivery address, postcode and the customer's order note
  (as drop-off notes), the store contact, and the reference `<prefix><order id>` (shown on the
  public tracking page).
- Order notes and meta written by the plugin hold ids and codes only, apart from the tracking
  link.

## Tests

```sh
cd integrations/woocommerce
php tests/run.php
```

WordPress and WooCommerce are stubbed (`tests/stubs.php`); try the plugin on a staging store
before production.
