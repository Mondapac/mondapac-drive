# Market settings at run time (package 69)

The Market files (`config/markets/<CODE>.json`) stay the defaults and the test fixtures. The
settings module (`apps/api/src/modules/settings`) stores changes of seven sections over them, one
panel page each under `/settings/<section>`:

| Section | Category (key to change) | Second admin |
| --- | --- | --- |
| rate-card | pricing (`settings.pricing.propose`, protected) | yes |
| dispatch-rules, scheduling, service-level | dispatch (`settings.dispatch.manage`) | no |
| operating-hours, service-areas | operations (`settings.operations.manage`, protected) | no |
| recipient-texts | operations | yes |
| seller-sla (package 101) | operations | no |
| quote-terms (package 109) | operations | no |

- Every change is a row of `settings.changes`: values (leaf path to value, or null for back to
  the defaults), `effectiveFrom` (now, or up to 366 days ahead, entered in the Market zone), who
  proposed and who decided. Rows are never edited or deleted; values cannot be updated.
- Two-person sections: one pending change per page; approved or rejected by an admin with
  `settings.pricing.approve` who is not the proposer (also a database CHECK); only the proposer
  withdraws a pending change; an approved change is undone by a new change, never withdrawn.
- Every value is checked twice: by leaf (only the section's own paths, by kind) and by the whole
  Market schema with the change applied. Recipient texts hold no link, domain, phone number or
  invisible format character of their own.
- Recipient texts (package 81) also hold the "courier arriving" SMS (`notifications.sms.arriving`
  switch and distance, 100 to 5000 m) and `notifications.sms.translations`, the texts in more
  languages (a JSON leaf; each language complete, checked like the default texts).
- `MarketOverrides` (platform/market-config) applies the changes in force on top of the file in
  `MarketRegistry.get` and `ServiceAreaDirectory`; every process reloads them every 15 s, and the
  writing process at once. A stored section that fails the rules keeps its defaults (logged).
- Operating hours: outside them, or on a closed date, quotes and scheduled windows answer
  `schedule.closed`. Absent means always open.
- Audit: `settings.change.proposed` and `settings.change.decided`, each with `valuesDigest`
  (SHA-256 of the canonical values as eight 32-bit words) and, on decisions, the change in force
  before.

Not yet: drawing service areas on a map (areas are turned on or off), courier pay, manual vs
automatic dispatch mode.

## Seller SLA (package 101)

Section `seller-sla`, one admin with `settings.operations.manage`, audited: ready gating
(`delivery.sellers.sla.readyGating`: `off`, `shadow`, `on`; AU and ZZ start in shadow), offer
lead, default and longest prep minutes, the courier wait tolerance
(`delivery.sellers.latePickupMinutes`, also the sellers view's late pickup), prep grace and the
scorecard targets. While gating is on, dispatch opens an on-demand job `offerLeadMinutes` before
the order's expected ready time (`delivery.order-ready.v1` opens it at once); a dispatcher may
assign it by hand at any moment. Panel: `/settings/seller-sla`, scorecard at `/seller-scorecard`.

## Quote terms (package 109)

Section `quote-terms`, one admin with `settings.operations.manage`, audited (no price changes):
`delivery.quoteTerms.validMinutes` (the quote's `expiresAt`), `pickupEtaMinutes`,
`averageSpeedKmh` and `dropoffStopMinutes` (the on-demand quote's ETAs). Panel:
`/settings/quote-terms`.
