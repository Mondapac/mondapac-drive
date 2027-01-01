# Merchant payments (package 105)

How merchants pay Drive for deliveries: a payment gateway port, payment accounts, automatic
charges, a prepaid wallet, credit holds and two-admin money changes. Courier payouts (Stripe
Connect) are separate (`docs/payouts/`).

## Gateway port (`apps/api/src/platform/payments`)

`PaymentGateway` covers customers, saved methods (setup, attach, list, detach), off-session
charges and their status, refunds, one-off payments (hosted page) and signed webhooks. Drive
never sees a card or bank number: a method is a gateway reference, kind, brand and last four.

| Gateway | Methods | Adding a method | Webhook |
| --- | --- | --- | --- |
| Stripe (`stripe`) | card, BECS AU direct debit | hosted Checkout in setup mode (redirect) | `Stripe-Signature` (t, v1; 300 s tolerance, several secrets for rotation) |
| Square (`square`) | card | Web Payments SDK token (card form in the merchant portal, package 106) | `x-square-hmacsha256-signature` over the registered URL + body |
| Fake (`fake`) | card, BECS | saves a test card at once | `x-fake-signature`; development and tests only, refused in production |

A gateway without credentials answers `provider.not-configured` to every call. The gateway is
never called inside a unit of work: a unit claims, the gateway is called, a second unit records.
Every call carries an idempotency key (a charge attempt: `<chargeId>:<attempt>`).

Environment (see `.env.example`; secrets only in env or KMS, test mode until go-live):
`STRIPE_SECRET_KEY` (shared with payouts), `PAYMENTS_STRIPE_WEBHOOK_SECRETS`,
`SQUARE_ENVIRONMENT`, `SQUARE_ACCESS_TOKEN`, `SQUARE_LOCATION_ID`, `SQUARE_APPLICATION_ID`,
`SQUARE_WEBHOOK_SIGNATURE_KEY`, `SQUARE_WEBHOOK_URL`, `PAYMENTS_FAKE_GATEWAY`.

Webhook endpoints, one per Market and gateway: `POST /payments/<MARKET>/webhooks/<gateway>`.
Stripe events to subscribe: `payment_intent.succeeded`, `payment_intent.payment_failed`,
`refund.updated`, `charge.refund.updated`, `checkout.session.completed`,
`payment_method.attached`, `payment_method.detached`, `payment_method.updated`. Square:
`payment.updated`, `refund.updated`, `card.*`. Each event is recorded once
(`billing.provider_events`, purged after 90 days).

## Settings section `payments` (two admins)

Per Market: active gateways (in order), methods, default terms (`prepaid` / `postpaid`), terms
days, automatic charge (`off` / `shadow` / `on`), charge delay, retry days (up to six), credit
limit, credit hold (`off` / `shadow` / `on`), overdue grace days, top-up range, automatic top-up
(below, amount) and the refund window. AU starts with Stripe, postpaid, automatic charge and
credit hold in `shadow`. Shadow records what would happen (a `shadow` charge, the rule hold on
the account) without charging or stopping bookings.

## Accounts, charges and holds (`modules/billing`)

- An admin opens a merchant's account on the Market defaults (first configured gateway).
  Changing terms, limit, automatic charge or gateway is a two-admin request.
- Postpaid: an issued statement becomes a `scheduled` charge at issue + delay; the job
  `billing.due-charges` (every 5 min) tries it with the default method. A decline waits the
  next retry day, then fails for good; a transient refusal retries in 15 min without counting.
  BECS debits stay `processing` until the webhook (or a status check after 6 h).
- Prepaid: the statement is paid from the wallet; a top-up is charged at once (charge key,
  protected); an automatic top-up is scheduled when the wallet falls below the mark.
- Credit hold (`billing.credit-review` every 15 min, and after each charge): postpaid when a
  charge failed, a statement is overdue past the grace days, or unpaid plus open fees pass the
  limit; prepaid when the wallet minus open fees is below minus the limit. A held merchant's new
  booking is refused with `402 billing.credit-hold` (retries of earlier bookings still answer).
  An admin's manual hold or release always wins (one admin, audited).
- Refunds, offline payments (mark paid) and term changes need a second admin; the database
  refuses a decision by the asker too (`payment_approvals_two_admins`).

## Safety rules (Hassan's review)

- A try that got no answer for good (a timeout or provider error) stays `sending` and is sent
  again with the same idempotency key; it is never cancelled or replaced. "Charge now" re-tries
  the statement's waiting charge instead of making a new one.
- Every charge carries its try number (Stripe metadata `attempt`; Square `reference_id`
  `<chargeId>:<try>`). A report of an earlier try never moves the current one; a late success
  of an earlier try pays the charge, or, when the charge is already paid or replaced, flags it
  `payments.paid-twice` / `payments.paid-after-end` for a refund. It is never dropped.
- One top-up on its way per account (a unique index).
- Square signs against one `SQUARE_WEBHOOK_URL`, so a deployment has one Square endpoint; each
  Market's handler reads only its own rows. Handled events are kept 90 days.
- The credit hold is checked before the booking unit and not on an admin rebook (manual always
  wins).

A second payment (`paid-twice` / `paid-after-end`) keeps the provider's id of it
(`extra_charge_ref`, never sent to the panel), publishes `billing.overpayment-detected.v1`, and
shows as a red "Paid twice" badge; `GET /billing/admin/payments/charges?overpaid=true` lists them.
The extra payment is refunded at the provider's dashboard.

Open follow-ups: a way out for a charge stuck `sending` for hours, a job to re-send refunds left `sending`, a row lock for two refund decisions at
once (the provider refuses the overrun today), the fake gateway's webhook key from the
environment, and a trigger that keeps a decided request decided.

## For other packages

- Tips (package 95): `gateways.get(id).startPayment({ ..., metadata: { paymentId, purpose: 'tip',
  marketId } })` and subscribe to `billing.one-off-payment-completed.v1` (paymentId, purpose,
  gateway).
- Instant-payout fees (package 97) and other charges to a merchant go through the same port
  and the account's default method.
- Delivery reads the hold through platform `CreditHolds` (`CREDIT_HOLDS`), which billing
  attaches at start-up, so delivery never imports billing.
