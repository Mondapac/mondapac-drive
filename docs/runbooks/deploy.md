# Deploy, roll back and rotate secrets (Brisbane pilot)

How a Drive release goes from a git tag to a running stack. The provider is not chosen yet (owner),
so everything here is provider-neutral: the images run anywhere that runs containers, and the
one-VM recipe in `deploy/compose/` is the pilot's cheapest path and the staging stack for the
end-to-end tests (package 59). Every variable is described in [go-live.md](go-live.md), which is
the contract; this runbook says where each value goes.

**Status (package 52, 2026-12-06):** the images build and the stack runs end to end (Caddy, api,
worker, panel, migrations, PostgreSQL+PostGIS, Redis over TLS, `first-admin`) with
`NODE_ENV=development`. A `NODE_ENV=production` start is refused until the production adapters of
package 53 merge (subject keys, identity and rate-limit secrets: go-live.md "Local stand-ins").
That refusal is on purpose; do not work around it.

## What gets deployed

One `Dockerfile` at the repository root, one target per image:

| Image | Runs | Notes |
| --- | --- | --- |
| `api` | `node dist/main.js` with `APP_ROLE=api` (HTTP on `PORT`, default 3100) or `APP_ROLE=worker` | Health check on `/health/ready` (api role only). Also carries the operator commands `dist/identity-admin.js` and `dist/audit-verify.js`. The dev seed is removed from the image. |
| `migrate` | `prisma migrate deploy` | The release job. Reads `MIGRATION_DATABASE_URL` only. |
| `panel` | `node server.mjs` (port 3002) | Never `next start`: `server.mjs` sets the client address (ADR-0037). |
| `track` | the recipient tracking page (port 3003) | Built once `apps/track` merges (package 54); the build script skips it before then. |

Every image runs as the unprivileged `node` user with production dependencies only and
`NODE_ENV=production`. No `.env` file, key or credential is in any layer (`.dockerignore`); all
configuration is read from the environment at run time. The Market files (`config/`) are in the
api image, so a Market configuration change is a new release.

Images are **not** built in GitHub Actions per pull request (the owner's zero-cost rule). Build
them on a workstation or on the VM:

```sh
# from a clean checkout of the release tag
git checkout v0.1.0
deploy/scripts/build-images.sh --tag v0.1.0 --registry ghcr.io/mondapac/mondapac-drive --push
# one image, or for an arm64 VM:
deploy/scripts/build-images.sh --only api --platform linux/arm64
```

`--push` refuses a dirty working tree. Without `--tag` the tag is the short commit. A free
registry is enough for the pilot (GitHub Container Registry; keep the packages private and give
the VM a read-only token). Building on the VM itself and skipping the registry also works.

## The one-VM stack (`deploy/compose/`)

Caddy (automatic HTTPS from Let's Encrypt) in front of the api, panel and track; the worker; the
`migrate` job; optionally PostgreSQL+PostGIS (`--profile local-db`) and Redis with TLS
(`--profile local-redis`) on the same VM. Containers run read-only, with no Linux capabilities and
`no-new-privileges`. Only ports 80 and 443 are published.

Three networks keep the trust boundaries of the code: `edge` (Caddy to the apps), `bff` (only the
panel and the api: the api trusts the panel's signed client address from this subnet alone) and
`data` (api, worker, migrate job, database, Redis).

### First deploy

1. A VM with Docker and the Compose plugin (2 vCPU, 4 GB RAM is enough for the pilot), DNS records
   for the API, panel and tracking hosts pointing at it, and a firewall that allows 22 (your IP
   only), 80 and 443.
2. Copy the repository (or just `deploy/`) to the VM. In `deploy/compose/`:
   ```sh
   for f in stack drive panel migrate; do cp $f.env.example $f.env; done
   chmod 600 *.env
   ../scripts/generate-secrets.sh   # paste each value into drive.env / panel.env; never save the output elsewhere
   ```
   Fill in `stack.env` (tag, hosts, ACME e-mail), `drive.env`, `panel.env` and `migrate.env`.
   These files are git-ignored and must never be committed or copied into a ticket.
3. **Database.** Managed PostgreSQL 17 with PostGIS (recommended), or `--profile local-db`
   (then also `cp postgres.env.example postgres.env` and set its password). Create the database
   and its roles once, as the administrative role:
   ```sh
   # local-db:
   docker compose --env-file stack.env --profile local-db up -d postgres
   docker compose --env-file stack.env exec -T postgres psql -U postgres -c 'CREATE DATABASE drive'
   docker compose --env-file stack.env exec -T postgres psql -U postgres -d drive \
     -v api_password="$DRIVE_API_PASSWORD" -v migrator_password="$DRIVE_MIGRATOR_PASSWORD" \
     -f /drive-db/bootstrap-production.sql
   ```
   On a managed database run the same `deploy/db/bootstrap-production.sql` with `psql` and
   `sslmode=verify-full`. It refuses to run without both passwords (24+ characters).
4. **Redis.** Production requires `rediss://`. Use a managed Redis with TLS, or
   `--profile local-redis`: run `sudo deploy/scripts/make-redis-tls.sh` once, then set
   `REDIS_URL=rediss://:<secrets/redis/password>@redis:6379` and
   `NODE_EXTRA_CA_CERTS=/run/drive-ca/redis-ca.crt` in `drive.env`.
5. **Migrate, then start:**
   ```sh
   docker compose --env-file stack.env run --rm migrate
   docker compose --env-file stack.env up -d          # add --profile local-db / local-redis / track as used
   docker compose --env-file stack.env ps             # api and panel "healthy"
   curl -fsS https://$API_HOST/health/ready
   ```
   The worker seeds the roles at its first start (`identity.seed-roles`).
6. **First admin** (go-live.md "Before the first courier signs in"):
   ```sh
   docker compose --env-file stack.env run --rm api \
     node dist/identity-admin.js first-admin --market AU --email <owner's address>
   ```
   The operator line (OS user, host, command, Market, correlation id; never the address) goes to
   standard error; the result is the last JSON line on standard output. Exit 0 issued, 2 declined
   (for example `invitation.already-pending`), 1 refused. Keep the operator line with the deploy
   log: it is the external operator record of platform-audit 9.2 until the log sink of package 58
   exists. `reset-admin-second-factor` works the same way.

### Release (every new tag)

1. Build and push the images for the tag (above). Read the release's pull requests for migrations
   and new variables in go-live.md; add new variables to the env files first.
2. Back up the database (managed: take a snapshot; local-db: `pg_dump -Fc`, below).
3. `sed -i 's/^DRIVE_TAG=.*/DRIVE_TAG=v0.2.0/' stack.env`
4. `docker compose --env-file stack.env pull`
5. `docker compose --env-file stack.env run --rm migrate`. If it fails, stop here: the old
   release is still running. Prisma records the failed migration and refuses further ones until
   it is resolved; fix it with Mojtaba (database), then
   `docker compose --env-file stack.env run --rm migrate node node_modules/prisma/build/index.js migrate resolve --rolled-back <name>`.
6. `docker compose --env-file stack.env up -d`, then check `ps`, `/health/ready` and the worker's
   `worker.heartbeat` in `docker compose logs worker`.

Migrations are written to be compatible with the previous release (expand first, contract in a
later release), so the old api keeps working between steps 5 and 6.

### Roll back

1. Put the previous tag back in `stack.env` and run `docker compose --env-file stack.env up -d`.
   That is the whole rollback in almost every case: the schema of the new release still serves
   the old one.
2. Only when a migration itself must be undone, and only by hand: every migration folder has a
   `down.sql`. Run them newest first as the migration role, then remove their rows from
   `_prisma_migrations`:
   ```sh
   psql "$MIGRATION_DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f prisma/migrations/<newest>/down.sql
   psql "$MIGRATION_DATABASE_URL" -c "DELETE FROM _prisma_migrations WHERE migration_name = '<newest>'"
   ```
   A `down.sql` can drop data written since the release. Take a backup first, and ask Mojtaba
   (database) before running one in production. Never automate this.
3. If data is damaged, restore the backup taken before the release (managed: point-in-time
   restore; local-db: `pg_restore`).

### Backups (local-db only; a managed database does this itself)

```sh
docker compose --env-file stack.env exec -T postgres pg_dump -U postgres -Fc drive > drive-$(date +%F).dump
```

Run it daily from cron, keep 14 days, and copy the files off the VM (object storage of package 53).
Test a restore into a scratch database once before the pilot starts.

## Rotate secrets

Edit the env file, then recreate only the services that read it
(`docker compose --env-file stack.env up -d --force-recreate api worker` or `panel`).

| Secret | How | Effect |
| --- | --- | --- |
| `CLIENT_ADDRESS_KEYS` / `BFF_CLIENT_ADDRESS_*` | Add a second key (`panel-2:172.30.1.0/24:<new>`, separated by `;`) to drive.env, recreate api; switch panel.env to `panel-2`, recreate panel; remove `panel-1`, recreate api | None if done in this order |
| Database passwords | Re-run `bootstrap-production.sql` with the new passwords, update `drive.env` and `migrate.env`, recreate api and worker | Open connections end at the recreate |
| Redis password | Replace `secrets/redis/password`, recreate redis, update `REDIS_URL`, recreate api and worker | Live positions are rebuilt from the next courier pings |
| `NOTIFICATIONS_WEBHOOK_KEY` | New value, recreate api and worker | **Every merchant's webhook signing secret changes**: tell merchants first |
| `DELIVERY_PIN_KEY` | New value, recreate api and worker | **PINs of open deliveries stop working**: rotate when none are open |
| Provider keys (Google Maps, Twilio, Stripe, Expo) | Create the new key at the provider, swap it in, recreate api and worker, then revoke the old one | None |
| `STRIPE_WEBHOOK_SECRETS` | Add the new secret after a comma, recreate; remove the old one after Stripe switches | None |

After any rotation check `/health/ready` and the worker log. A leaked secret is an incident:
rotate first, then tell Hassan.

## Known limits of the one-VM recipe

- **Client addresses on the public API.** The api does not trust `X-Forwarded-For` (`trust proxy`
  is off), so behind Caddy every request that does not come through the panel has Caddy's address.
  Per-address rate limits and sign-in throttles of the courier app and merchant API then share one
  bucket. Fix before the pilot opens to many couriers: an api-side edge setting like the panel's
  `CLIENT_ADDRESS_SOURCE=edge` (follow-up for the platform owner; not in package 52's paths).
- **One VM is one failure domain.** Fine for a pilot; the managed database keeps the data safe if
  the VM is lost, and a new VM is a `docker compose up` away.
- The worker has no HTTP health check; watch for `worker.heartbeat` (go-live.md "Alerts").

## Provider options (owner's decision)

Rough monthly costs in USD for the pilot's size, checked 2026-12-06; confirm on the providers'
pricing pages before signing up. All three run these images unchanged.

| Option | Shape | Rough cost / month | For | Against |
| --- | --- | --- | --- | --- |
| **A. One Sydney VM** (DigitalOcean, Vultr or Linode Sydney; or AWS Lightsail ap-southeast-2) | This Compose stack; managed PostgreSQL from the same provider, or local-db with backups off the VM | VM 2 vCPU/4 GB ~$24, + managed PostgreSQL ~$15-30, + backups ~$5 → **~$30-60** | Cheapest, simplest, data stays in Australia, ready today | Single VM; we patch the OS |
| **B. AWS ap-southeast-2** | ECS Fargate or one EC2 for api/worker/panel, RDS PostgreSQL (PostGIS), ElastiCache (TLS), S3, KMS | **~$120-200** | Managed everything; KMS for package 53's key adapter; easy to grow | Most expensive and most setup; AWS account and IAM work |
| **C. Fly.io `syd`** | One Fly app per image, Fly Managed Postgres, Upstash Redis (TLS) | **~$50-100** | No VM to patch; deploys from the same images | PostGIS support and the AU data residency of each add-on must be checked; less control |

Recommendation: **A** for the pilot (Sydney VM plus the same provider's managed PostgreSQL),
moving to **B** when the pilot grows or a customer asks for AWS. The images and env files carry
over unchanged.
