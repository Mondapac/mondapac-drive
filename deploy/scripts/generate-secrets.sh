#!/bin/sh
# Prints fresh values for the secrets the stack generates itself (go-live.md "Kazem generates"),
# one KEY=value line each, for pasting into drive.env and panel.env on the VM. Nothing is written
# to disk and nothing is sent anywhere. Run it on the VM (or any trusted machine) and paste
# straight into the env files; do not put the output in a ticket, chat or commit.
#
#   deploy/scripts/generate-secrets.sh
#
# Rotating NOTIFICATIONS_WEBHOOK_KEY changes every merchant's webhook secret, and rotating
# DELIVERY_PIN_KEY invalidates the PINs of open deliveries (runbook "Rotate secrets").
set -eu

b64() { openssl rand -base64 32 | tr -d '\n'; }

client_address_secret=$(b64)
cat <<EOF
# drive.env
NOTIFICATIONS_WEBHOOK_KEY=$(b64)
DELIVERY_PIN_KEY=$(b64)
CLIENT_ADDRESS_KEYS=panel-1:172.30.1.0/24:$client_address_secret
# panel.env
BFF_CLIENT_ADDRESS_KEY_ID=panel-1
BFF_CLIENT_ADDRESS_SECRET=$client_address_secret
# database role passwords (deploy/db/bootstrap-production.sql; URL-safe)
DRIVE_API_PASSWORD=$(openssl rand -hex 24)
DRIVE_MIGRATOR_PASSWORD=$(openssl rand -hex 24)
EOF
