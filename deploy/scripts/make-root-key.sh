#!/bin/sh
# Writes the sealed root key file of KEY_MANAGEMENT=sealed-root-key (package 53; go-live.md) for
# the one-VM stack: deploy/compose/secrets/keys/root-keys, one line `<id>:<base64 of 32 random
# bytes>`, owned by uid 1000 (the images' `node` user, which the api requires) with mode 400.
# Run it on the VM, from the checkout, with sudo, once; it refuses to overwrite.
#
#   sudo deploy/scripts/make-root-key.sh [key-id]     # default id: pilot-1
#
# Back the file up OFFLINE right away (the owner's password manager or a printed copy in a safe):
# losing it loses every encrypted personal field. Rotation: add a new first line and keep every
# old one (go-live.md "KEY_ROOT_KEYS_FILE").
set -eu

id=${1:-pilot-1}
case $id in
  *[!a-z0-9-]* | '') echo "make-root-key: the id must be lower-case letters, digits and -" >&2; exit 2 ;;
esac
if [ "$(id -u)" != 0 ]; then
  echo 'make-root-key: run with sudo, so the file can be given to uid 1000' >&2
  exit 1
fi

dir=$(cd "$(dirname "$0")/../compose" && pwd)/secrets/keys
file=$dir/root-keys
if [ -e "$file" ]; then
  echo "make-root-key: $file already exists; nothing written" >&2
  exit 1
fi

umask 077
mkdir -p "$dir"
if [ -L "$dir" ] || [ -L "$file" ]; then
  echo "make-root-key: $dir or the key file is a symlink; refusing" >&2
  exit 1
fi
# noclobber: the write fails rather than follow or replace anything planted since the check.
set -C
printf '%s:%s\n' "$id" "$(openssl rand -base64 32 | tr -d '\n')" > "$file"
chown 1000:1000 "$dir" "$file"
chmod 700 "$dir"
chmod 400 "$file"
echo "make-root-key: written $file (key id $id). Back it up offline now."
