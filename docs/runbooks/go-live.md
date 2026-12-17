# Go-live checklist (Brisbane pilot)

Everything a deployed Drive stack needs that the repository cannot hold: secrets, provider
accounts and hosts. **Owner** means the project owner signs up for the account and hands over the
key. **Kazem** (devops) puts every value into the stack's secret store and environment.
Nothing here may be committed. `.env.example` lists the local stand-ins.

A stack refuses to start in `NODE_ENV=production` while a stand-in it depends on is still in
place. Those are marked **blocks start**.

## API (`apps/api`, roles `api` and `worker`)

| Variable | What it is for | Who | Notes |
| --- | --- | --- | --- |
| `NODE_ENV=production` | Turns off every local stand-in, and the mail catcher | Kazem | Must be set explicitly; unset fails closed |
| `APP_ROLE` | `api` (HTTP) or `worker` (relay, dispatcher, scheduler) | Kazem | One deployment per role |
| `HOSTED_MARKETS=AU` | Markets this Region Stack serves | Kazem | |
| `DATABASE_URL` | The application login (`drive_api`, member of `drive_app`) | Kazem | Never the migrator; the app refuses `MIGRATION_DATABASE_URL` in its env |
| `MIGRATION_DATABASE_URL` | The migration role, for `pnpm db:migrate` in the release job only | Kazem | Not in the api or worker env |
| `DATABASE_POOL_MAX` | Pool size per process (default 10) | Kazem | |
| `REDIS_URL` | Live courier positions, route cache | Kazem | **Must be `rediss://`** (TLS) in production |
| `OSRM_URL` | Self-hosted OSRM for smart dispatch's road ETAs (`http://osrm:5000` in the one-VM stack) | Kazem | Prepare the data first (deploy.md "Road travel times (OSRM)"). Unset or down: straight-line ETAs, counted in `drive_dispatch_eta_fallback_total` |
| `GOOGLE_MAPS_API_KEY` | Road routing, ETAs and geocoding for AU (`routing.google.apiKeyEnv`) | Owner (Google Cloud account) → Kazem | Restrict the key to the Routes and Geocoding APIs and the stack's egress IPs; set a daily quota. Unset: straight-line estimates |
| `AI_BEDROCK_API_KEY` | AI suggestions (docs/adr/0002, 0003) through Amazon Bedrock in Sydney (`ap-southeast-2`), processed in Australia | Owner (AWS account, Bedrock API key) → Kazem | Optional. Unset: every AI suggestion is off. Also needs the catalogue's data terms recorded and an admin to switch a suggestion on with caps |
| `AI_ANTHROPIC_API_KEY` | AI through Anthropic's own API (Claude direct), processed globally, mostly in the United States | Owner (Claude Console organisation with zero data retention) → Kazem | Optional. Allowed in AU outside the region (owner decision 2026-12-17, ADR-0003); also needs the catalogue's data terms recorded |
| `AI_OPENAI_API_KEY` | AI through OpenAI's API: `gpt-6-luna` on the Australian residency host (`au.api.openai.com`), other models global | Owner (OpenAI organisation approved for data residency and zero data retention) → Kazem | Optional. A global OpenAI route runs in AU only when an admin allows OpenAI outside the region in Settings > AI |
| `AI_GEMINI_API_KEY` | AI through Google's Gemini API, processed globally | Owner (paid Gemini API project, zero data retention approved) → Kazem | Optional. Runs in AU only when an admin allows Gemini outside the region in Settings > AI |
| `AI_KILL_SWITCH` | `true` turns every AI suggestion off on this server | Kazem | Unset or `false` in normal running; any other value (`1`, `TRUE`) stops the server from starting. Takes effect on restart. The panel's emergency stop (Settings > AI) needs no restart: the process that saved it applies it at once, the others within 15 seconds |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Recipient SMS (tracking link, delivery PIN) | Owner (Twilio account, AU sender) → Kazem | Both or neither. Unset: SMS are retried, then dead-lettered |
| `NOTIFICATIONS_WEBHOOK_KEY` | Root key for every merchant webhook signing secret (base64, 32+ random bytes) | Kazem generates | **Blocks start.** Rotating it changes every merchant's secret |
| `DELIVERY_PIN_KEY` | HMAC key for recipient proof-of-delivery PINs | Kazem generates | **Blocks start.** Rotating it invalidates the PINs of open deliveries |
| `AGENTS_KEY` | Agent hub: hashes verification codes and contacts (base64, 32+ random bytes) | Kazem generates (`generate-secrets.sh`) | **Blocks start** outside development and test. Rotating it voids every unredeemed agent code. Agent commission transfers need `STRIPE_SECRET_KEY` too; without it approving a statement leaves it approved with `agents.payouts-disabled` |
| `STRIPE_SECRET_KEY` | Stripe Connect: courier and agent onboarding links, courier payouts and agent commission transfers | Owner (Stripe Connect platform account) → Kazem | Test-mode key for the pilot until the owner says live. Both this and `STRIPE_WEBHOOK_SECRETS`, or neither |
| `STRIPE_WEBHOOK_SECRETS` | Signing secrets of Stripe's webhook to `payouts/AU/provider-webhook` (comma-separated, for rotation) | Kazem, from the Stripe dashboard | Both or neither, with `STRIPE_SECRET_KEY` |
| `EXPO_ACCESS_TOKEN` | Push notifications for courier offers (package 33) | Owner (Expo account) → Kazem | Only after package 33 merges |
| `TRUSTED_BFF_CIDRS`, `CLIENT_ADDRESS_KEYS` | Let the panel's BFF pass the real client address (rate limits, sign-in throttles) | Kazem | Both or neither |
| `EDGE_CIDRS`, `EDGE_CLIENT_ADDRESS_HEADER` | The public reverse proxy's address and the header it overwrites with the client's address, so couriers and merchants behind it keep their own rate limits and sign-in throttles | Kazem (set in deploy/compose/compose.yaml) | Both or neither. May not overlap `TRUSTED_BFF_CIDRS`. The proxy must overwrite the header, never append to it |
| `MAIL_CATCHER_URL` | Local Mailpit only | — | **Must be unset**; refused in production |
| `OBJECT_STORE_BUCKET`, `OBJECT_STORE_ENDPOINT`, `OBJECT_STORE_REGION` | S3-compatible store for courier documents and proof photos (AWS S3 `https://s3.ap-southeast-2.amazonaws.com` + `ap-southeast-2`, or Cloudflare R2 `https://<account>.r2.cloudflarestorage.com` + `auto`) | Owner (cloud account) → Kazem | Private bucket, no public access, versioning on. `https` only in production. Unset: uploads answer "unavailable" |
| `OBJECT_STORE_ACCESS_KEY_ID`, `OBJECT_STORE_SECRET_ACCESS_KEY` (`OBJECT_STORE_SESSION_TOKEN`) | The store's credentials | Kazem | Scoped to this bucket only: `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, `s3:ListBucket` (without ListBucket a missing file reads as an error) |
| `OBJECT_STORE_SSE` (`OBJECT_STORE_SSE_KMS_KEY_ID`) | Encryption at rest: `AES256` or `aws:kms` (AWS S3), `provider` (R2, which always encrypts) | Kazem | **Required in production**; `none` is refused |
| `OBJECT_STORE_PATH_STYLE`, `OBJECT_STORE_TIMEOUT_MS` | `true` (default) for R2 and MinIO-style hosts; `false` for AWS virtual-hosted buckets. Timeout default 10000 | Kazem | |
| `OBJECT_STORE_DIR` | Local disk stand-in for development | — | **Refused in production**; set the `OBJECT_STORE_BUCKET` group instead |
| `KEY_MANAGEMENT` | What protects personal-data keys (subject keys) and derives the throttle and rate-limit secrets: `sealed-root-key` (single-VM pilot) or `aws-kms` | Kazem | **Blocks start** when unset: the local stand-ins refuse production |
| `KEY_ROOT_KEYS_FILE` (or `KEY_ROOT_KEYS`) | With `sealed-root-key`: root keys, `<id>:<base64 of 32 random bytes>`, one per line, current first. Generate with `node -e "console.log('pilot-1:'+require('crypto').randomBytes(32).toString('base64'))"` | Kazem generates | File mode 600, owned by the service user (production refuses a file others can read); never in an image or the database. **Back it up offline**: losing it loses every encrypted personal field. Production refuses `KEY_ROOT_KEYS` (environment variables leak). Rotation: add a new first line and keep every old one; nothing re-wraps subject keys yet, so an old root key cannot be retired (a re-wrap job is a follow-up). Rotating also resets throttle and rate-limit counters and voids pending invitation acceptances. Moving to `aws-kms` later needs that re-wrap job too |
| `AWS_KMS_REGION`, `AWS_KMS_KEY_ID`, `AWS_KMS_HMAC_KEY_ID`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (`AWS_SESSION_TOKEN`, `AWS_KMS_ENDPOINT`, `AWS_KMS_TIMEOUT_MS`) | With `aws-kms`: a symmetric key for subject keys and an `HMAC_256` key for the stack secrets, both in `ap-southeast-2` | Owner (AWS account) → Kazem | Grant only `kms:Encrypt`, `kms:Decrypt` on the first and `kms:GenerateMac` on the second. Turn on automatic rotation for the symmetric key; never delete either |
| `LOG_LEVEL` | `info` (the worker requires info, debug or trace) | Kazem | |
| `API_DOCS_ENABLED` | Swagger UI | Kazem | `false` in production |
| `PORT` | HTTP port of the api role | Kazem | |
| `METRICS_PORT`, `METRICS_HOST` | Internal Prometheus `/metrics` listener of the api and the worker (package 58) | Kazem | Never published to the internet. `METRICS_HOST` defaults to `127.0.0.1`; `0.0.0.0` only on a private network. See [observability.md](observability.md) |

Subject key wrapping, the identity throttle and second-factor secrets and the rate-limit secret
all come from `KEY_MANAGEMENT` (package 53). Their local stand-ins still **block start** in
production, so a stack without `KEY_MANAGEMENT` does not start.

## Market configuration (`config/markets/AU.json`)

Not secrets, but they must hold the real values before go-live (a code change, reviewed):

- `allowedOrigins.admin`: the dispatch panel's host. `courier` and `merchant` stay as decided.
  It is empty today, so every unsafe admin request is refused.
- `identity.links.targets`: the real panel and courier-app link pages
  (`*.drive.mondapac.test` today).
- `fleet.courierApp.supportPhone`: the real AU support line (placeholder `+61700000000`;
  **owner**).
- `tracking.recipientSupportPhone`: the number the recipient's tracking page offers
  (placeholder `+61700000000`; **owner**).
- `events.inboxRetentionDays` (30): handled inbox rows are purged after this many days
  (`platform.inbox-retention`).

## Operations panel (`apps/panel`)

| Variable | What it is for | Who |
| --- | --- | --- |
| `API_BASE_URL` | The API the BFF calls | Kazem |
| `PANEL_HOSTS` | `origin=MARKET` pairs the panel serves (for example `https://dispatch.au.drive.mondapac.com=AU`) | Kazem |
| `PANEL_LOCALE`, `PANEL_MARKET_NAME`, `PANEL_SUPPORT_EMAIL`, `PANEL_PASSWORD_LENGTH` | What the panel shows per Market | Kazem, from the owner |
| `PANEL_TIME_ZONE` | The Market's IANA zone (`timezone` in `config/markets/<CODE>.json`); every time in the panel is shown in it | Kazem |
| `PANEL_MAP_DATA_DIR` | The self-hosted base map (handoff 61): `<CODE>.pmtiles`, fonts and sprites from `pnpm map:fetch --market <CODE>` (area in `config/maps/<CODE>.json`); no provider, no key | Kazem |
| `PANEL_MAP_STYLE_URL`, `PANEL_MAP_ORIGINS` | Optional: a paid provider's style instead of the self-hosted map, and the hosts its tiles load from (CSP) | Owner (map provider account) → Kazem |
| `PANEL_MAP_CENTERS`, `PANEL_MAP_ZOOM` | The map's starting view per Market | Kazem |

## Recipient tracking page (`apps/track`, package 54)

Serves `notifications.sms.trackingPageUrl` (`https://track.mondapac.com.au/t/{token}`). It
calls the API like the panel's BFF: its network joins `TRUSTED_BFF_CIDRS` and its signing key
joins `CLIENT_ADDRESS_KEYS`, so the API's limits count each recipient, not the page server.

| Variable | What it is for | Who |
| --- | --- | --- |
| `API_BASE_URL` | The API the page calls | Kazem |
| `TRACK_HOSTS` | `origin=MARKET` pairs (`https://track.mondapac.com.au=AU`) | Kazem |
| `TRACK_TIME_ZONE`, `TRACK_LOCALE` | The arrival window's time zone (`Australia/Brisbane`) and language (`en`) | Kazem |
| `BFF_CLIENT_ADDRESS_KEY_ID`, `BFF_CLIENT_ADDRESS_SECRET` | Signs the recipient's address for the API; required on a real host | Kazem |
| `TRACK_MAP_STYLE_URL`, `TRACK_MAP_ORIGINS`, `TRACK_MAP_ZOOM` | Optional map (a key restricted to the track host). Unset: the page describes the courier in words | Owner (map provider) → Kazem |

## Courier app (`apps/courier`, EAS builds)

| Variable | What it is for | Who |
| --- | --- | --- |
| `EXPO_PUBLIC_API_URL` | The API the release build calls (a release build refuses the mock) | Kazem |
| `EXPO_PUBLIC_MARKET_ID=AU` | The Market the build signs in to | Kazem |
| Apple Developer and Google Play accounts, EAS credentials | Store builds (package 40) | **Owner** |

## Before the first courier signs in

1. Run migrations with the migration role (`pnpm db:migrate`); start one worker, so the roles
   get seeded at start (`identity.seed-roles`).
2. Create the first admin with the operator routine `first-admin --market AU --email <owner's
   address>`. Never use `pnpm dev:seed`: it refuses production and non-local databases, and it is
   not part of any image.
3. Configure alerts (next section), then check `GET /health/ready` on every api instance.

## Alerts

Set up collection and alerting as in [observability.md](observability.md) (free tier: Grafana
Cloud + Alloy, optionally Uptime Kuma). The metric rules are in
[alerts/drive-alerts.rules.yml](alerts/drive-alerts.rules.yml).

| Alert | Source | Action |
| --- | --- | --- |
| A dead-lettered event (`msg: event-delivery.dead`, `alert: true`; rule `DriveEventDeadLettered`) | worker log and metrics | [stuck-courier.md](stuck-courier.md) when the subscriber is `fleet.*`; otherwise the owning module's runbook |
| A courier job open for more than 12 hours (`fleet.courier-job-stuck`, `alert: true`; rule `DriveCourierJobStuck`) | the worker job `fleet.watch-stuck-jobs`, every 15 min | [stuck-courier.md](stuck-courier.md) |
| Any other error line with `alert: true` (audit chain findings, `platform/audit/audit-alerts.ts`) | api and worker logs | Escalate to Hassan |
| A payout line `unresolved` or `held` | the panel's payouts screen | [payouts-unresolved-line.md](payouts-unresolved-line.md) |
| The worker is down (rule `DriveWorkerDown`; was: `worker.heartbeat` missing for 3 minutes) | metrics scrape | Restart the worker; check the database |
| An api instance is down, 5xx above 5%, or slow (rules `DriveApiDown`, `DriveApiServerErrors`, `DriveApiSlow`) | metrics scrape | [observability.md](observability.md#an-api-or-worker-is-down) |
| Outbox behind by a minute, a job failing (rules `DriveOutboxLagging`, `DriveScheduledJobFailing`) | metrics | [observability.md](observability.md#outbox-lag) |
| Deliveries nobody takes, slow assignment, low acceptance, no courier on shift (rules `DriveDispatch*`, `DriveSlowToAssign`, `DriveLowOfferAcceptance`, `DriveNoCouriersOnline`) | metrics | [observability.md](observability.md#deliveries-with-no-courier) |
