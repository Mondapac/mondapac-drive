#!/bin/sh
# Writes a private CA, a server certificate for the compose service `redis`, and a random
# password, for the optional local-redis profile (deploy/compose/compose.yaml). Run it on the VM,
# from the repository root, once; it refuses to overwrite existing files.
#
#   deploy/scripts/make-redis-tls.sh
#
# Output (all under deploy/compose/secrets/, which git and the image build context ignore):
#   redis/ca.crt redis/redis.crt redis/redis.key redis/password   read by the redis container
#   ca/redis-ca.crt                                               the CA only, for the api
# Then set in drive.env:
#   REDIS_URL=rediss://:<redis/password>@redis:6379
#   NODE_EXTRA_CA_CERTS=/run/drive-ca/redis-ca.crt
set -eu

dir=$(cd "$(dirname "$0")/../compose" && pwd)/secrets
redis_dir=$dir/redis
ca_dir=$dir/ca

if [ -e "$redis_dir/ca.crt" ] || [ -e "$redis_dir/password" ]; then
  echo "make-redis-tls: $redis_dir already holds a CA or password; nothing written" >&2
  exit 1
fi

umask 077
mkdir -p "$redis_dir" "$ca_dir"
work=$(mktemp -d)
trap 'rm -f "$work"/*; rmdir "$work"' EXIT

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 \
  -subj '/CN=mondapac-drive local redis CA' \
  -keyout "$work/ca.key" -out "$redis_dir/ca.crt" 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes \
  -subj '/CN=redis' -keyout "$redis_dir/redis.key" -out "$work/redis.csr" 2>/dev/null
printf 'subjectAltName=DNS:redis\nextendedKeyUsage=serverAuth\n' > "$work/ext"
openssl x509 -req -in "$work/redis.csr" -CA "$redis_dir/ca.crt" -CAkey "$work/ca.key" \
  -CAserial "$work/ca.srl" -CAcreateserial -days 825 -extfile "$work/ext" -out "$redis_dir/redis.crt" 2>/dev/null
# Hex keeps the password URL-safe in REDIS_URL.
openssl rand -hex 32 > "$redis_dir/password"
cp "$redis_dir/ca.crt" "$ca_dir/redis-ca.crt"

# The redis image runs as uid 999: it alone may read the key and password (Hassan L2; gid 999 is
# often a host group such as docker, so the files are owned by the user, not shared by group).
chmod 644 "$redis_dir/ca.crt" "$redis_dir/redis.crt" "$ca_dir/redis-ca.crt"
chmod 400 "$redis_dir/redis.key" "$redis_dir/password"
chmod 755 "$ca_dir"
if [ "$(id -u)" = 0 ]; then
  chown 999:999 "$redis_dir/redis.key" "$redis_dir/password"
  chmod 711 "$redis_dir"
else
  echo "make-redis-tls: run with sudo so the key and password can be given to uid 999" >&2
  exit 1
fi
echo "make-redis-tls: written to $dir (the CA key was discarded)"
