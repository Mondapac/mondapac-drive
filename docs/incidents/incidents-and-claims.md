# Incidents and claims (package 92)

Module `apps/api/src/modules/incidents` (schema `incidents`), panel `/incidents`.

## What it does

- **Types**: damaged, missing item, not received, late, cold-chain breach, courier conduct,
  recipient conduct, vehicle accident, safety. Accident and safety need no delivery.
- **Sources**: the panel (`POST /incidents/admin/incidents`), the courier app
  (`/incidents/courier/incidents`, scope `incidents.courier-report.create`) and merchants
  (`/incidents/merchant/incidents`, `incidents.merchant-report.create`). Couriers and merchants
  send an `idempotencyKey`; a retry answers the same incident (200). They read only what they
  reported. A merchant API key needs scope `deliveries:write` to report and `deliveries:read`
  to read (package 104 key profiles). The tracking page source is reserved for package 95 (off
  by default).
- **Lifecycle**: open → investigating (someone takes it) → resolved (credit or no credit) →
  closed. A resolved incident without credit may be reopened; a credited one may not. Every step
  names the version read (409 on conflict) and writes the timeline (`incidents.activity`).
- **Due time**: reported time + the type's SLA hours (Settings > Incidents). Overdue = open or
  investigating past the due time.
- **Evidence**: Drive links its own records by reference when an incident is reported (proof
  photos, temperature log for cold chain, GPS trail, chat when package 90 lands); admins add
  https links or notes. Nothing is copied.

## Money

- **Merchant credit**: at most `min(incidents.credit.maxAmount, what billing can still credit on
  the delivery)` (billing: the billed fee, one credit line per delivery). At or below
  `incidents.credit.approvalThreshold` it applies at once; above it waits for a second admin with
  `incidents.credit.approve` (protected), never the proposer. On approval the event
  `incidents.credit-approved.v1` makes billing book a credit line (`billing.incident-credit`).
  A partial unique index allows one pending or approved credit per delivery across incidents.
- **Courier adjustment**: by an admin only (also needs `payouts.adjustment.record`), once per
  incident, at most `incidents.courierAdjustment.maxAmount` either way; recorded through payouts'
  `RecordAdjustment` (reason `damage-claim`, key `incident:<id>`). Never automatic (Fair Work).
- **Redelivery**: the delivery page's "Book again".

## Webhooks

`delivery.incident.opened`, `delivery.incident.resolved`, `delivery.incident.closed` to the
merchant's subscriptions (incidents on a delivery only), with `data.incident`
`{ id, type, resolution? }` (the event type names the step). No notes, no money, no courier.

## Settings (`incidents`, two admins)

`incidents.types.<type>.enabled|slaHours`, `incidents.sources.courier|merchant|tracking`,
`incidents.credit.maxAmount`, `incidents.credit.approvalThreshold` (≤ max),
`incidents.courierAdjustment.maxAmount`. Defaults in `config/markets/<CODE>.json`.

## Report

`GET /incidents/admin/report?days=7|30|90` (`incidents.report.view`): incidents per 1,000
deliveries booked in the period (reporting's read model, not cancelled), by type, seller and
courier (top 20 rates), credited total, resolved in time, median hours to resolve.

## Known limits

- Credits cover the delivery fee only (billing's cap); goods value is out of scope.
- Evidence files are links, not uploads.
- The courier app screen is not built here (API only); the tracking page form is package 95.
