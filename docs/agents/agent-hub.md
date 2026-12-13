# Agent (marketer) hub

Handoffs 56 and 73. Agents recruit drivers (contractor couriers) for Drive and earn an
admin-set share of what those drivers earn per delivery, for a limited time. (Recruiting shops
moved to the marketplace's own `agents` module in December 2026; Drive no longer reads
marketplace net sales.) The module is `apps/api/src/modules/agents`; its HTTP contract, with
every route and error code, is `apps/api/src/modules/agents/contracts/http.ts`.

## Who does what

| Actor | How they sign in | What they can do |
| --- | --- | --- |
| Master admin | Admin panel (admin cookie session) | Issue and revoke verification codes (`agents.codes.issue`, protected) |
| Admin | Admin panel | Read agents, referrals, statements (`agents.agent.view`); suspend and reinstate (`agents.agent.manage`); set rates (`agents.rate.set`); link, move and end recruited drivers (`agents.referral.manage`); close months, approve and pay statements (`agents.statement.settle`): all protected and audited |
| Agent | Agent portal: `POST /identity/agent/sign-in`, cookie `__Host-session-agent-<MARKET>` + CSRF | Own referral code, rate, drivers, earnings, statements, lines and Stripe payout account under `/agents/me` |
| Driver (courier) | Courier app (bearer session) | Types an agent's referral code once, before their first paid delivery (`agents.courier.refer`) |

`agent` is a fourth identity population (cookie transport, strict same-site, origin check). The
portal is served by the panel, so `allowedOrigins.agent` may list the admin panel's origin.

## Joining

1. A master admin issues a code for one email or one phone (`POST /agents/admin/codes`), with an
   optional starting rate and lifetime (Market `agents.codeTtlHours`, at most
   `agents.codeMaxTtlHours`). The code (`XXXX-XXXX-XXXX`, 60 random bits) is shown once; only an
   HMAC of it, and of the contact, is stored.
2. The person joins (`POST /agents/join`, anonymous, rate-limited) with the code, their email (and
   the phone when the code was issued to one), a name and a password. The code is reserved for 10
   minutes while identity opens the account, then redeemed and the agent created with its own
   referral code (8 characters without 0, 1, I, L, O; public, not a secret). Every refusal of a
   code answers the same `agents.code-rejected`.
3. A join that stopped after the account was opened is finished with `POST /agents/me/redeem`.

## Recruiting a driver

- The driver types the agent's referral code in the courier app's sign-up (profile step), or
  later through `POST /agents/courier/referral { code }`, but only before payouts has recorded any
  delivery of theirs (`agents.courier-has-deliveries`). An unknown code and a suspended agent
  answer the same `agents.referral-code-rejected`; tries are limited to
  `agents.referralAttemptsPerHour` per courier.
- An admin can link a driver to an agent (on the same terms: only before the first paid
  delivery), end the link, or move the driver to another agent from the panel. Drive notes each
  courier's first paid delivery in `agents.courier_activity` (backfilled from payouts' earnings). A driver has at most one referral ever: a move ends one and starts the next at the
  same instant and carries the count, the qualification and the window over.

## Money

- Only a contractor's paid delivery counts: the hub follows delivery's `delivered` status change
  and reads the driver's pay for it from payouts (the earning before tax; employees have none, so
  they never count). Until payouts has recorded the delivery the subscriber retries.
- The delivery that brings the referral to `agents.qualifyingDeliveries` (10 in AU; fixed per
  referral when it starts) qualifies the driver and earns nothing; it opens the commission window
  of `agents.commissionMonths` calendar months in the Market's zone (6 in AU). Event
  `agents.driver-qualified.v1`. Documents are approved before any delivery, since only approved
  couriers are dispatched.
- Every later delivery inside the window accrues one commission line:
  `round-half-away-from-zero(driver earning x rateBps / 10000)` at the agent's rate when it
  occurred. Each delivery is stored once, so a replayed event changes nothing.
- Closing a month (Market time zone) gathers each agent's unbilled lines that occurred before its
  end into one statement (none when the total is zero or less).

## Paying agents (Stripe Connect)

- An agent opens a Stripe Express account from the portal (`POST /agents/me/payout-account/link`
  answers a one-time onboarding link; the account's country is `agents.payoutAccountCountry`, and
  Stripe sends the agent back to `agents.payoutReturnUrl` / `payoutRefreshUrl`).
- When an admin approves a statement, Drive transfers its total from the platform balance to the
  agent's account at once (`transfer_group` and idempotency key `agents-statement-<id>`, so a
  retry finds the earlier transfer and never pays twice; each attempt has its own idempotency
  key, `agents-statement-<id>-v<version>`). On success the statement is
  `paid` with the transfer id as its payment reference (event `agents.statement-paid.v1`).
  Otherwise it stays `approved` with `payoutError` (`agents.suspended`,
  `agents.payout-account-missing`,
  `agents.payout-account-not-ready`, `agents.payouts-disabled`, or Stripe's refusal), and an
  admin retries with `POST /agents/admin/statements/:id/pay`.
- The platform balance must hold enough in the Market currency; Stripe refuses otherwise.

## Configuration

Market file section `agents`: `defaultRateBps`, `maxRateBps`, `codeTtlHours`, `codeMaxTtlHours`,
`qualifyingDeliveries`, `commissionMonths`, `messagesPer10Minutes`, `referralAttemptsPerHour`,
`payoutAccountCountry`, `payoutReturnUrl`, `payoutRefreshUrl`; `allowedOrigins.agent`;
`identity.sessions.agent`. Environment: `AGENTS_KEY` (required outside development and test) and
`STRIPE_SECRET_KEY` (shared with courier payouts; without it statements cannot be paid).

## Conversation

An agent and the admins talk in threads: the agent's general threads, or one about a driver (an
agent may name only a driver it recruited). Admins share one side and one read marker. Each thread
keeps its unread count per side and its count of unresolved flags, so lists need no count query.
Reading a thread's last page of messages marks it read for the reader's side. Either side raises
an issue flag; only admins acknowledge it (optionally naming who takes it on) and resolve it,
with a note the agent sees. Messages are plain text (no markup, no control characters), at most
4000 characters, and stay as written: they are the record, so nothing here is audited or
published as an event. There is no push stream yet: clients poll `messages?after=<last id>` and
the thread list's `unread`.

Each agent and each admin may write at most `agents.messagesPer10Minutes` messages, threads and
flags (together) in 10 minutes per Market; past that the answer is 429 `request.throttled` with
`retryAfterSeconds`. The panel renders every message, subject and note as plain text.
