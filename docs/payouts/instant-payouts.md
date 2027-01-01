# Cash out now, statements and pay breakdowns (package 97)

## Cash out now (instant payouts)

A contractor courier can take their settled balance to their debit card at once instead of
waiting for the weekly run. Settings section `payouts-instant` (panel: Settings > Couriers >
Cash out now) is a money section: every change needs a second admin with
`settings.pricing.approve`. Defaults come from `config/markets/<CODE>.json`
(`payouts.instant`); AU starts `off`.

| Setting | Meaning |
| --- | --- |
| `state` | `off` (hidden), `shadow` (quote computed, request refused), `on` |
| `feeFixed`, `feeBps`, `feeMinimum` | fee charged to the courier: fixed + share (half-up), at least the minimum |
| `minimum`, `maximum` | per cash-out gross bounds |
| `dailyCap`, `perDay` | per courier per local day (failed cash-outs do not count) |
| `settleMinutes` | only ledger lines older than this can be cashed out |
| `hours.from`, `hours.to` | local opening hours (may span midnight; equal = all day) |

Flow (`RequestInstantPayout`): in one unit of work the courier's next sequence is claimed
first (unique market+courier+sequence; a second tap gets 409 `payouts.instant-busy`), then
the quote is re-checked, the gross is debited at once (`payout` entry `instant:<id>` plus a
`fee` entry `fee:<id>`, both linked to the cash-out) and audited. Outside the unit the Stripe
transfer and then the instant payout (`method=instant`, on the connected account) are sent
with idempotency keys `instant-transfer-<id>` and `instant-payout-<id>`. The job
`payouts.instant` (every minute) retries what is left.

Statuses: `requested` -> `transferred` -> `paid`. A permanent refusal before the transfer is
`failed` (debits given back by reversals `instant-failed` and `instant-fee-refund`); after the
transfer the money is on the courier's Stripe balance, so the cash-out becomes `standard`
(Stripe's normal schedule pays it, fee refunded). Five transient failures make it
`unresolved` for an operator. A `payout.failed` webhook on a paid one makes it `standard` and
refunds the fee. A cash-out is refused from 5 minutes before a run's cutoff until that run is
open (`run-in-progress`), so the run never pays the same lines twice. A retry always asks
Stripe again under the same idempotency key (never a local refusal), because a lost answer may
hide a transfer that was made.

Open (Hassan, package 97 review, low): an operator route to settle an `unresolved` cash-out
(today it alerts and keeps the debits, so nothing is paid twice); the Connect webhook endpoint
and its secret must be set for `payout.failed` to reach Drive.

## Statements

`GET /payouts/courier/me/statements?period=week|year&format=json|csv|pdf` gives the courier's
week (ISO, from Monday) or tax year (`payouts.statements.taxYearStartMonth`, AU July) with
delivery pay, tips, adjustments, reversals, gross, tax (GST), cash-out fees and paid out. CSV
cells are guarded against formula injection. Employees see deliveries and tips only.

## Pay breakdowns

- Before accept: the offer carries `earningsBreakdown` (base, distance, cold chain, boost, tax).
- After delivery: `GET /payouts/courier/me/deliveries/:id/pay` (base, distance, cold chain,
  waiting, boost, tax, tip, reversed, total).

The courier app shows all three under Earnings (`apps/courier/src/earnings/`).
