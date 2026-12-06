# Pilot end-to-end run (package 59)

`pnpm e2e:pilot --market AU` (and `--market ZZ`) drives one pilot delivery through the real HTTP
routes of the **built** API and worker, started as two processes the way the one-VM stack runs
them. It runs on a developer machine only, never per pull request (zero-cost CI rules).

| Step | What it proves |
| --- | --- |
| Admin signs in (password + authenticator code) | Panel sign-in, second factor |
| Seed delivery cancelled | Admin cancel; fleet frees the courier |
| Webhook subscription | Merchant API key; signing secret shown once |
| Courier online at the pickup | Courier session, settings, shift, live position |
| Quote, then a chilled booking | Carrier API used by the marketplace |
| Dispatch offers it (time from booking) | Outbox relay, dispatch job, matching on live positions |
| Courier accepts | Offer answer, delivery assignment |
| Recipient tracking link | Token view without contact details; unknown token 404 |
| Pickup with cold-chain reading | Courier events, Market cold-chain limit |
| Recipient view moves on | Tracking follows delivery events |
| Wrong PIN refused, right PIN delivers | Proof of delivery |
| Merchant reads DELIVERED | Merchant view and history |
| Webhook calls queued for the merchant | Notifications subscriber and webhook queue |
| Tracking link ends (410) | Link closes with the delivery |
| Earning recorded, admin sees the balance | Payouts subscriber and ledger |
| Courier offline, signed out, token refused | Session revocation |

The recipient PIN and tracking link travel by SMS in production; the run reads them through the
dev seed's operator runner in-process (`lib/operator.mjs`), never from an image. Webhooks go to
`https://hooks.example.com/...`: the transport refuses private hosts by design, so the run checks
the queued calls in the database, not a receiver.

## Run it

```sh
# A fresh local database whose name ends in _dev or _test, PostGIS, Redis (see docs/runbooks/dev-seed.md)
export DATABASE_URL=postgresql://drive_api:drive_api@localhost:5432/drive_test
export HOSTED_MARKETS=AU,ZZ NODE_ENV=test REDIS_URL=redis://localhost:6379
export $(node scripts/dev-config.mjs)
pnpm --filter @mondapac-drive/shared-kernel build && pnpm --filter @mondapac-drive/api build
MIGRATION_DATABASE_URL=postgresql://drive_migrator:drive_migrator@localhost:5432/drive_test pnpm db:migrate
pnpm e2e:pilot --market ZZ
pnpm e2e:pilot --market AU      # each run seeds a Market once; use a fresh database to repeat
```

Options: `--port <n>` (default 3190), `--logs` (print the API and worker logs). The report, with
every step's time and answers, goes to `.dev/e2e/report-<market>.json` (git-ignored).

The API runs with `EDGE_CIDRS=127.0.0.1/32` and `EDGE_CLIENT_ADDRESS_HEADER=x-drive-edge-client`,
as behind Caddy, so the marketplace, the courier's phone, the recipient and the admin each have
their own client address and rate-limit buckets.
