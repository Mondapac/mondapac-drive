# Agent (marketer) hub

Handoff 56. Agents (marketers) bring shops to the marketplace and earn an admin-set share of
those shops' net sales. The module is `apps/api/src/modules/agents`; its HTTP contract, with every
route and error code, is `apps/api/src/modules/agents/contracts/http.ts`.

## Who does what

| Actor | How they sign in | What they can do |
| --- | --- | --- |
| Master admin | Admin panel (admin cookie session) | Issue and revoke verification codes (`agents.codes.issue`, protected) |
| Admin | Admin panel | Read agents, referrals, statements (`agents.agent.view`); suspend and reinstate (`agents.agent.manage`); set rates (`agents.rate.set`), refer shops (`agents.referral.manage`), import sales (`agents.sales.import`), approve and mark statements paid (`agents.statement.settle`): all protected and audited |
| Agent | Agent portal: `POST /identity/agent/sign-in`, cookie `__Host-session-agent-<MARKET>` + CSRF | Own rate, shops, earnings, statements and lines under `/agents/me` |
| Marketplace | Signed webhook | Net-sales facts |

`agent` is a fourth identity population (cookie transport, strict same-site, origin check). The
portal is served by the panel, so `allowedOrigins.agent` may list the admin panel's origin.

## Joining

1. A master admin issues a code for one email or one phone (`POST /agents/admin/codes`), with an
   optional starting rate and lifetime (Market `agents.codeTtlHours`, at most
   `agents.codeMaxTtlHours`). The code (`XXXX-XXXX-XXXX`, 60 random bits) is shown once; only an
   HMAC of it, and of the contact, is stored.
2. The person joins (`POST /agents/join`, anonymous, rate-limited) with the code, their email (and
   the phone when the code was issued to one), a name and a password. The code is reserved for 10
   minutes while identity opens the account, then redeemed and the agent created. Every refusal of
   a code answers the same `agents.code-rejected`.
3. A join that stopped after the account was opened is finished with `POST /agents/me/redeem`.

## Money

- A referral ties one shop to one agent from `startsAt` (backdated at most
  `agents.referralBackdateDays`); a shop has at most one active referral, and reassigning ends one
  and starts the next at the same instant, so every sale has at most one agent.
- Each net-sales fact (webhook `marketplace.shop-net-sales.v1` or a CSV row) of a referred shop
  accrues one commission line: `round-half-away-from-zero(net x rateBps / 10000)` at the rate in
  force when the sale occurred. A refund is a negative fact and takes back exactly what the sale
  earned. A replayed fact records nothing; the same id with other content is refused.
- Closing a month (Market time zone) gathers each agent's unbilled lines that occurred before its
  end into one statement (none when the total is zero or less). Admins approve it, pay it outside
  Drive, and mark it paid with the payment reference. Payouts is not involved yet; it can follow
  `agents.statement-approved.v1`.

## Webhook

`POST /agents/webhooks/net-sales` with `x-market-id`, `Drive-Timestamp`, `Drive-Signature:
v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">` and `Drive-Event-Id` (= the fact's `id`); 300 s
window. The body's `market` must equal `x-market-id` (the signature covers the body, not the
header), so a fact signed for one Market cannot be replayed to another. The secret is `AGENTS_SALES_WEBHOOK_SECRET`; unset, the route answers 503 and only the CSV
import feeds sales.

## Configuration

Market file section `agents`: `defaultRateBps`, `maxRateBps`, `codeTtlHours`, `codeMaxTtlHours`,
`referralBackdateDays`; `allowedOrigins.agent`; `identity.sessions.agent`. Environment:
`AGENTS_KEY` (required outside development and test), `AGENTS_SALES_WEBHOOK_SECRET` (optional).

## Conversation

An agent and the admins talk in threads: the agent's general threads, or one about a shop (an
agent may name only a shop it referred). Admins share one side and one read marker. Each thread
keeps its unread count per side and its count of unresolved flags, so lists need no count query.
Reading a thread's last page of messages marks it read for the reader's side. Either side raises
an issue flag; only admins acknowledge it (optionally naming who takes it on) and resolve it,
with a note the agent sees. Messages are plain text (no markup, no control characters), at most
4000 characters, and stay as written: they are the record, so nothing here is audited or
published as an event. There is no push stream yet: clients poll `messages?after=<last id>` and
the thread list's `unread`.
