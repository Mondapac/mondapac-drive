# Deploy, roll back and rotate secrets (Brisbane pilot)

How a Drive release goes from a git tag to a running stack. The provider is not chosen yet (owner),
so everything here is provider-neutral: the images run anywhere that runs containers, and the
one-VM recipe in `deploy/compose/` is the pilot's cheapest path and the staging stack for the
end-to-end tests (package 59). Every variable is described in [go-live.md](go-live.md), which is
the contract; this runbook says where each value goes.

**Status (package 52, 2026-12-06):** the images build and the stack runs end to end in
`NODE_ENV=production` (Caddy, api, worker, panel, migrations, PostgreSQL+PostGIS, Redis over TLS,
the sealed root key of package 53, `first-admin`).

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

1. A VM with Docker and the Compose plugin (2 vCPU, 4 GB RAM is enough for the pilot), DNS A
   records (IPv4 only, see "Known limits") for the API, panel and tracking hosts pointing at it, and a firewall that allows 22 (your IP
   only), 80 and 443.
2. Copy the repository (or just `deploy/`) to the VM. In `deploy/compose/`:
   ```sh
   for f in stack drive panel migrate; do cp $f.env.example $f.env; done
   chmod 600 *.env
   ../scripts/generate-secrets.sh   # paste each value where its comment says; never save the output elsewhere
   ```
   The database passwords go into the URLs of `drive.env` (`drive_api`) and `migrate.env`
   (`drive_migrator`); their SCRAM verifiers are for step 3 only. Edit the files with an editor
   rather than `export`-ing values in the shell, so no secret lands in shell history.
   Fill in `stack.env` (tag, hosts, ACME e-mail), `drive.env`, `panel.env` and `migrate.env`
   (and `track.env` from `track.env.example` for the tracking page: it signs the client address
   with its own `track-1` key from 172.30.1.3 on the bff network).
   These files are git-ignored and must never be committed or copied into a ticket.
3. **Database.** Managed PostgreSQL 17 with PostGIS (recommended), or `--profile local-db`
   (then also `cp postgres.env.example postgres.env` and set the generated `POSTGRES_PASSWORD`).
   Create the database and its roles once, as the administrative role, passing the two
   **verifiers** (never the passwords: the server never sees a plaintext password, so none can
   reach its logs, `pg_stat_statements` or `pgaudit`):
   ```sh
   # local-db:
   docker compose --env-file stack.env --profile local-db up -d postgres
   docker compose --env-file stack.env exec -T postgres psql -U postgres -c 'CREATE DATABASE drive'
   docker compose --env-file stack.env exec -T postgres psql -U postgres -d drive \
     -v api_verifier='SCRAM-SHA-256$4096:...' -v migrator_verifier='SCRAM-SHA-256$4096:...' \
     -f /drive-db/bootstrap-production.sql
   ```
   On a managed database run the same `deploy/db/bootstrap-production.sql` with `psql` and
   `sslmode=verify-full`. It refuses to run without two SCRAM verifiers, and refuses roles that
   already carry unexpected memberships.
4. **Redis.** Production requires `rediss://`. Use a managed Redis with TLS, or
   `--profile local-redis`: run `sudo deploy/scripts/make-redis-tls.sh` once, then set
   `REDIS_URL=rediss://:<secrets/redis/password>@redis:6379` and
   `NODE_EXTRA_CA_CERTS=/run/drive-ca/redis-ca.crt` in `drive.env`.
5. **Root key** (`KEY_MANAGEMENT=sealed-root-key`, package 53): `sudo deploy/scripts/make-root-key.sh`
   once, then **back the file up offline at once** (it lives in a git-ignored folder of the
   checkout, so `git clean -fdx` would delete it): losing it loses every encrypted personal
   field. It stays on the VM only, mounted read-only into the api and worker. (With
   `KEY_MANAGEMENT=aws-kms`, set the `AWS_KMS_*` variables of go-live.md instead.) Set the
   `OBJECT_STORE_*` group in `drive.env` when the owner's bucket exists; until then uploads of
   courier documents and proof photos answer "unavailable".
6. **Migrate, then start:**
   ```sh
   docker compose --env-file stack.env run --rm migrate
   docker compose --env-file stack.env up -d          # add --profile local-db / local-redis / track as used
   docker compose --env-file stack.env ps             # api and panel "healthy"
   curl -fsS https://$API_HOST/health/ready
   ```
   The worker seeds the roles at its first start (`identity.seed-roles`).
7. **First admin** (go-live.md "Before the first courier signs in"):
   ```sh
   sudo install -d -m 700 /var/log/mondapac-drive   # once
   docker compose --env-file stack.env run --rm \
     -e OPERATOR_OS_USER="$(id -un)" -e OPERATOR_HOST="$(hostname)" api \
     node dist/identity-admin.js first-admin --market AU --email <owner's address> \
     2> >(sudo tee -a /var/log/mondapac-drive/operator.log >&2)
   ```
   (bash; `run --rm` deletes the container's own log, so the `tee` keeps the record on the host.)
   The operator line (your user and host as claimed, the container's own, the command, Market and
   correlation id; never the address) goes to standard error and so into `operator.log`: it is the
   external operator record of platform-audit 9.2 until the log sink of package 58 exists. The
   result is the standard-output line that starts with `{"command":` (the api's own log lines
   are mixed in). Exit 0 issued, 2 declined (for example
   `invitation.already-pending`), 1 refused. `reset-admin-second-factor` works the same way.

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
   # local-db (on a managed database, the same with psql and a connection file, not a URL argument):
   docker compose --env-file stack.env exec -T postgres psql -U drive_migrator -d drive \
     -v ON_ERROR_STOP=1 -1 < ../../prisma/migrations/<newest>/down.sql
   docker compose --env-file stack.env exec -T postgres psql -U drive_migrator -d drive \
     -c "DELETE FROM _prisma_migrations WHERE migration_name = '<newest>'"
   ```
   A `down.sql` can drop data written since the release. Take a backup first, and ask Mojtaba
   (database) before running one in production. Never automate this.
3. If data is damaged, restore the backup taken before the release (managed: point-in-time
   restore; local-db: `pg_restore`).

### Backups (local-db only; a managed database does this itself)

A dump holds every courier's and recipient's personal data: keep it out of the checkout, readable
by root only, and encrypted before it leaves the VM.

```sh
sudo install -d -m 700 /var/backups/mondapac-drive   # once
docker compose --env-file stack.env exec -T postgres pg_dump -U postgres -Fc drive \
  | sudo sh -c 'umask 077; cat > /var/backups/mondapac-drive/drive-$(date +%F).dump'
# before copying off the VM: encrypt to the owner's public key, for example
# age -r <owner's age public key> -o drive-<date>.dump.age drive-<date>.dump
```

Run it daily from root's cron, keep 14 days, and copy only the encrypted files off the VM (object
storage of package 53). Test a restore into a scratch database once before the pilot starts.
`*.dump` is ignored by git and by the image build, in case one lands in the checkout anyway.

## Road travel times (OSRM)

Smart dispatch (handoff 80) ranks couriers by road travel time. The stack serves it itself, at no
per-call cost: the `osrm` service of compose.yaml (the official
`ghcr.io/project-osrm/osrm-backend` image, pinned to `v26.11.0-debian` and its digest; car
profile, MLD) on the internal `routing` network, which only the api and the worker join. No port
is published. The api and worker find it through `OSRM_URL=http://osrm:5000` in `drive.env`. CI
never needs it: the tests use a fake.

**Data.** Geofabrik has no Queensland extract; the smallest official one that covers it is
`australia-oceania/australia-latest.osm.pbf` (all of Australia). Prepare it once before the first
`up`, from `deploy/` on the VM (only the region of `scripts/osrm-region.env` is built, see below):

```sh
sudo scripts/osrm-prepare.sh           # download, MD5 check, osrm-extract/-partition/-customize
cd compose && docker compose --env-file stack.env up -d osrm   # or `restart osrm` after a refresh
docker compose --env-file stack.env ps osrm                    # "healthy" once the graph is loaded
```

The script keeps the download in `/var/lib/mondapac-drive/osrm` (override with `OSRM_WORK_DIR`),
builds into the `mondapac-drive-osrm-data` volume beside the graph being served, and switches
`current` to the new build only when every step has passed, so a failed run changes nothing. Run
again with the same extract, it does nothing. If you change the image tag in compose.yaml, set the
same one in the script (`OSRM_IMAGE`) and rebuild: the files must come from the same OSRM version.

**Sizes (estimates).** The Australia extract is 938 MB (Geofabrik's
[Australia and Oceania page](https://download.geofabrik.de/australia-oceania.html), 2026-12-16).
OSRM's [Disk and Memory Requirements](https://github.com/Project-OSRM/osrm-backend/wiki/Disk-and-Memory-Requirements)
page gives only the planet (61 GiB extract, OSRM 5.26: 415 GiB of disk during the car extract,
about 300 GB of finished files, about 123 GiB of RAM to serve) and says the sizes scale roughly
linearly. Scaled to 938 MB (about 1.5 % of the planet), that is an estimate of:

| | Australia, car, MLD (estimate) |
| --- | --- |
| Download | ~1 GB |
| Disk while `osrm-extract` runs | ~6-7 GB |
| Finished graph | ~4-5 GB (twice that while a refresh keeps the previous build) |
| RAM to serve | ~2 GB; served with `--mmap`, the container is limited to 2.5 GB |
| RAM while preparing | not published; plan 6-8 GB (our assumption, check on the first run) |

Those are whole-Australia numbers. **The stack builds only the operating region** (owner decision
2026-12-16): `scripts/osrm-region.env` sets `OSRM_CLIP_BBOX` to South East Queensland, and the
script clips the download to that box with `osmium extract` (osmium-tool in a throw-away
`debian:trixie-slim` container) before `osrm-extract`. The region is a small share of the
country, so preparing and serving it fit beside the stack on the 4 GB VM of "First deploy", at no
extra cost; measure it on the first run (`docker stats` while the script runs, `docker stats osrm`
after) and note the numbers here. A drop-off or courier outside the box gets no road route, and
dispatch and the maps fall back to the straight line for it, as below. For a new city widen the
box (or add the city's box and keep one graph per region later), then run the script again: a new
box always builds a new graph. `OSRM_CLIP_BBOX=` (empty) on the command line builds all of the
extract; that needs the sizes above, about 15 GB of free disk and an 8 GB VM (about USD 24 more a
month at the providers of option A), or a bigger machine to prepare on and the volume's contents
copied across.

**Monthly refresh.** Geofabrik updates the extract daily; roads change slowly, so refresh once a
month, at a quiet hour: run `sudo scripts/osrm-prepare.sh`, then `docker compose --env-file
stack.env restart osrm` (the restart takes about a minute, during which dispatch falls back as
below). A root cron entry for the first Sunday of the month is enough.

**When OSRM is down** (stopped, not prepared, unhealthy, or slower than the Market's timeout):
nothing fails. Dispatch keeps the straight-line ETA for each call that fails, logs
`routing.osrm-failed` and counts it in `drive_dispatch_eta_fallback_total{source="osrm"}`; after
repeated failures the Market's circuit breaker stops asking OSRM for a while.
`drive_dispatch_eta_source_total` shows the share of choices made on the straight line. The api
logs `routing.osrm-missing` at start when `OSRM_URL` is unset. (A bicycle always keeps the
straight line: OSRM serves the car profile only.) Check with `docker compose --env-file stack.env ps osrm` and `logs osrm`,
then restart it or run the prepare script again.

**Google is the paid exception.** With the Market's `dispatch.smart.eta.source` at `hybrid`,
Google's route matrix (`GOOGLE_MAPS_API_KEY`) is asked only for the best 3 candidates
(`googleTop`) and only under the Market's monthly cap of elements (`googleMonthlyCap`, counted
per Market and calendar month (UTC) in `dispatch.routing_usage`, so it holds across api
processes and restarts); over the cap, without a key, or when the count cannot be read, OSRM's
times stand. `SELECT * FROM dispatch.routing_usage` shows the month's use. OSRM does the rest of the
ranking.

## Rotate secrets

Edit the env file, then recreate only the services that read it
(`docker compose --env-file stack.env up -d --force-recreate api worker` or `panel`).

| Secret | How | Effect |
| --- | --- | --- |
| `CLIENT_ADDRESS_KEYS` / `BFF_CLIENT_ADDRESS_*` | Add a second key (`panel-2:172.30.1.2/32:<new>`, separated by `;`) to drive.env, recreate api; switch panel.env to `panel-2`, recreate panel; remove `panel-1`, recreate api | None if done in this order |
| Database passwords | `generate-secrets.sh` for new passwords and verifiers; re-run `bootstrap-production.sql` with both verifiers (it sets both roles together); update `drive.env` and `migrate.env`; recreate api and worker; after a leak also end old sessions: `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename IN ('drive_api','drive_migrator')` | Sessions opened with the old password stay open until ended |
| `postgres` superuser (local-db) | `ALTER ROLE postgres PASSWORD '<SCRAM verifier>'` as postgres, then update `postgres.env` (the file is read only when the volume is first created) | None |
| Redis password | Write the new password into `secrets/redis/password` keeping its owner and mode (`sudo install -o 999 -g 999 -m 400`), recreate redis, update `REDIS_URL`, recreate api and worker | Live positions are rebuilt from the next courier pings |
| `NOTIFICATIONS_WEBHOOK_KEY` | New value, recreate api and worker | **Every merchant's webhook signing secret changes**: tell merchants first |
| `DELIVERY_PIN_KEY` | New value, recreate api and worker | **PINs of open deliveries stop working**: rotate when none are open |
| Sealed root key | Add a new first line to `secrets/keys/root-keys` (keep every old line; owner and mode stay 1000 and 400), recreate api and worker | Throttle and rate-limit counters reset; pending invitation acceptances are voided. Old keys can never be removed yet (go-live.md) |
| Provider keys (Google Maps, Twilio, Stripe, Expo) | Create the new key at the provider, swap it in, recreate api and worker, then revoke the old one | None |
| `STRIPE_WEBHOOK_SECRETS` | Add the new secret after a comma, recreate; remove the old one after Stripe switches | None |

After any rotation check `/health/ready` and the worker log. A leaked secret is an incident:
rotate first, then tell Hassan.

## Known limits of the one-VM recipe

- **Client addresses on the public API.** Fixed in package 59: compose.yaml sets `EDGE_CIDRS` (Caddy's
  fixed address) and `EDGE_CLIENT_ADDRESS_HEADER=x-drive-edge-client` on the api, so each courier
  and merchant keeps their own rate limits and sign-in throttles. Express's `trust proxy` stays off
  and `X-Forwarded-For` is never read. If Caddy's address changes, change `EDGE_CIDRS` with it:
  otherwise every request through Caddy is refused with `client-address.untrusted`.
- **What Caddy keeps off the public api host** (package 59): the admin and agent cookie routes
  (`/identity/admin`, `/identity/agent`, `/agents/admin`, `/agents/me`, `/agents/join` and every
  `/<module>/admin` path) answer 404 there, because only the panel uses them and it reaches the api
  on the `bff` network. `/health/ready` answers 404 too; point an outside uptime monitor at
  `/health`. Caddy's access log cuts tracking tokens out of `/tracking/links/...` and `/t/...`.
- **IPv4 only.** Caddy's ports are published on IPv4 only and the DNS has no AAAA records: Docker's
  IPv6 proxy would show Caddy the bridge gateway as every IPv6 client's address, so all IPv6 users
  would share one panel sign-in throttle. Adding IPv6 means an IPv6 subnet on the `edge` network
  (`enable_ipv6`) with the Docker daemon's `ip6tables`, then the AAAA records.
- **One VM is one failure domain.** Fine for a pilot; the managed database keeps the data safe if
  the VM is lost, and a new VM is a `docker compose up` away.
- The worker has no HTTP health check; watch for `worker.heartbeat` (go-live.md "Alerts").
- Security follow-ups from the package 52 review (Hassan): pin third-party images by digest and
  add memory and pid limits (L6); let `identity-admin` read `--email` from standard input so the
  address stays out of shell history (L7); slim the `migrate` image to the Prisma CLI only (L9);
  re-check Caddy's access log for tokens in URLs once the tracking page (package 54) lands.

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
