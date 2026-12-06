#!/bin/sh
# Prints fresh values for the secrets the stack generates itself (go-live.md "Kazem generates"),
# one KEY=value line each, for pasting into the env files on the VM. Nothing is written to disk
# and nothing is sent anywhere. Run it on the VM (or any trusted machine) and paste straight into
# the env files; do not put the output in a ticket, chat or commit.
#
#   deploy/scripts/generate-secrets.sh
#
# The database passwords come with their SCRAM-SHA-256 verifiers: bootstrap-production.sql takes
# the verifiers, so the plaintext reaches only the URLs in drive.env and migrate.env (Hassan M1).
# The verifiers need Node.js, or Docker to run it in the Node image.
#
# Rotating NOTIFICATIONS_WEBHOOK_KEY changes every merchant's webhook secret, and rotating
# DELIVERY_PIN_KEY invalidates the PINs of open deliveries (runbook "Rotate secrets").
set -eu

here=$(cd "$(dirname "$0")" && pwd)

b64() { openssl rand -base64 32 | tr -d '\n'; }

verifier() {
  if command -v node >/dev/null 2>&1; then
    printf %s "$1" | node "$here/scram-verifier.mjs"
  else
    printf %s "$1" | docker run --rm -i -v "$here/scram-verifier.mjs:/v.mjs:ro" \
      node:24.23.0-bookworm-slim node /v.mjs
  fi
}

client_address_secret=$(b64)
track_address_secret=$(b64)
api_password=$(openssl rand -hex 24)
migrator_password=$(openssl rand -hex 24)
cat <<EOF
# drive.env
NOTIFICATIONS_WEBHOOK_KEY=$(b64)
DELIVERY_PIN_KEY=$(b64)
AGENTS_KEY=$(b64)
# Only once the marketplace signs net-sales webhooks; the same value goes to the marketplace.
# AGENTS_SALES_WEBHOOK_SECRET=$(b64)
CLIENT_ADDRESS_KEYS=panel-1:172.30.1.2/32:$client_address_secret;track-1:172.30.1.3/32:$track_address_secret
# drive.env DATABASE_URL password (drive_api)
DRIVE_API_PASSWORD=$api_password
# migrate.env MIGRATION_DATABASE_URL password (drive_migrator)
DRIVE_MIGRATOR_PASSWORD=$migrator_password
# panel.env
BFF_CLIENT_ADDRESS_KEY_ID=panel-1
BFF_CLIENT_ADDRESS_SECRET=$client_address_secret
# track.env
BFF_CLIENT_ADDRESS_KEY_ID=track-1
BFF_CLIENT_ADDRESS_SECRET=$track_address_secret
# postgres.env (local-db only)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
# For bootstrap-production.sql only (-v api_verifier=... -v migrator_verifier=...). A verifier
# cannot sign anyone in, but do not keep it after the bootstrap.
API_VERIFIER='$(verifier "$api_password")'
MIGRATOR_VERIFIER='$(verifier "$migrator_password")'
EOF
