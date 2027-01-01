# Courier incentives (package 98)

Module `incentives` (apps/api/src/modules/incentives). Panel: `/incentives` (campaigns, new
campaign, campaign page with awards, cost report, tiers card) and Settings > Incentives. Courier
app: Incentives screen (active campaigns, progress, tier, live demand map), entry on Home and
Account.

## Settings section `incentives` (money section: two admins)

- `state`: `off` (nothing runs), `shadow` (awards worked out and shown in the panel, never paid;
  couriers see nothing), `on` (couriers see campaigns; awards paid into their balance). AU starts
  in `shadow`; the ZZ fixture is `on`.
- `kinds.*`: each campaign kind on or off.
- `limits`: `maxCampaignBudget`, `monthlyBudget` (granted awards per local month),
  `maxPerCourierPerDay`, `maxCampaignDays`, `maxOpenCampaigns`, `settleMinutes` (how long after a
  guarantee window pay settles before the top-up is worked out).
- Per kind: defaults and bounds of every campaign field (`peak.perDelivery`, `challenge.*`,
  `streak.*`, `guarantee.*`, `referral.*`).
- `tiers`: `enabled`, `windowDays`, `levels` (`code`, `minDeliveries`, `earlyBookingMinutes`).
- `demandMap`: `enabled`, `recentMinutes`, `busyAt`, `quietBelow`, `busyGap`, `refreshSeconds`.

## Campaigns

Kinds: `peak` (amount per delivery in the areas and window), `challenge` (reward at N deliveries),
`streak` (reward for N consecutive schedule days with at least M deliveries: days, never offers),
`guarantee` (hourly minimum for time online in the daily window, less delivery pay; tips excluded;
needs at least `minDeliveries` that day), `referral` (reward to a driver referred by an agent whose
referral started in the campaign dates, for N deliveries within `withinDays`).

- Created by an admin with `incentives.campaign.manage`; approved or rejected by another admin
  with `incentives.campaign.approve` (never the creator). Both keys are protected.
  `incentives.campaign.view` reads (operator seed v15).
- Only contractors' paid deliveries count. Acceptance, declines and ratings are never read
  (Fair Work, handoff 89 rule 5).
- Job `incentives.evaluate` (every minute) works awards out from the facts incentives keeps
  (delivered deliveries, online time, bookings), applies the campaign budget, the per-courier day
  cap and the monthly cap, and records each award once. In `on` it publishes
  `incentives.award-granted.v1`; payouts records a `bonus` adjustment keyed `incentive:<awardId>`.
  Shadow awards use the campaign budget (a shadow campaign is a trial) and are never paid later.

## Tiers

Job `incentives.tiers` (hourly) ranks couriers by completed deliveries in `windowDays`. While the
section is `on` and tiers are enabled, `incentives.courier-tier-changed.v1` tells forecasting,
which lets higher tiers claim open shifts earlier: a courier waits `max(early) - early(rank)`
minutes after a shift opens, never past halfway to its start (409 `forecasting.open-shift.not-yet`).

## Open-shift push (leftover of package 100)

Creating an open shift publishes `forecasting.open-shift-offered.v1` once per active contractor
of the area (at most 500); notifications pushes "New open shift" to each.

## Errors

422 (a campaign outside the settings): `incentives.campaign.name-invalid`, `kind-off`,
`amount-invalid`, `deliveries-invalid`, `days-invalid`, `dates-invalid`, `dates-past`, `too-long`,
`too-short`, `window-invalid`, `weekdays-invalid`, `areas-invalid`, `area-unknown`,
`budget-invalid`, `note-invalid`. 409: `incentives.off`, `incentives.campaign.too-many`,
`not-pending`, `not-open`, `ended`, `conflict`. 403: `incentives.campaign.same-admin`. 404:
`incentives.campaign.not-found`.
