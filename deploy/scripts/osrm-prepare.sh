#!/usr/bin/env bash
# Prepares (and refreshes) the road graph the `osrm` service of deploy/compose/compose.yaml serves:
# downloads the Geofabrik Australia extract (the smallest official extract that covers
# Queensland), checks it against Geofabrik's MD5, and runs osrm-extract (car profile),
# osrm-partition and osrm-customize (MLD) into the `mondapac-drive-osrm-data` volume.
# Runbook: docs/runbooks/deploy.md "Road travel times (OSRM)".
#
#   deploy/scripts/osrm-prepare.sh            # first time, and monthly
#   docker compose --env-file stack.env restart osrm   # in deploy/compose/, to serve the new graph
#
# Idempotent: when the extract on Geofabrik is the one already built, it does nothing. A new graph
# is built beside the served one and switched in at the end, so a failed run leaves the current
# graph untouched. Needs Docker, curl and md5sum on the host; about 15 GB free disk and 8 GB RAM
# while it runs (estimates, runbook).
#
# Environment (all optional):
#   OSRM_EXTRACT_URL  the .osm.pbf to build (default: Geofabrik australia-latest)
#   OSRM_WORK_DIR     where the download is kept between runs (default /var/lib/mondapac-drive/osrm)
#   OSRM_IMAGE        must be the image compose.yaml serves with (the same OSRM version)
#   OSRM_VOLUME       the named volume of compose.yaml
set -euo pipefail

EXTRACT_URL="${OSRM_EXTRACT_URL:-https://download.geofabrik.de/australia-oceania/australia-latest.osm.pbf}"
WORK_DIR="${OSRM_WORK_DIR:-/var/lib/mondapac-drive/osrm}"
IMAGE="${OSRM_IMAGE:-ghcr.io/project-osrm/osrm-backend:v26.11.0-debian@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b}"
VOLUME="${OSRM_VOLUME:-mondapac-drive-osrm-data}"

NAME="$(basename "$EXTRACT_URL" .osm.pbf)"
PBF="$WORK_DIR/$NAME.osm.pbf"
MD5_FILE="$WORK_DIR/$NAME.osm.pbf.md5"

log() { printf '[osrm-prepare] %s\n' "$*" >&2; }

for tool in docker curl md5sum; do
  command -v "$tool" >/dev/null || { log "$tool is required"; exit 1; }
done
case "$EXTRACT_URL" in
  https://*.osm.pbf) ;;
  *) log "OSRM_EXTRACT_URL must be an https URL of an .osm.pbf file"; exit 1 ;;
esac

mkdir -p "$WORK_DIR"
docker volume create "$VOLUME" >/dev/null

# 1. The published checksum first: it names the extract the server has now.
curl -fsSL --retry 3 -o "$MD5_FILE.new" "$EXTRACT_URL.md5"
EXPECTED="$(awk '{ print $1; exit }' "$MD5_FILE.new")"
if ! [[ "$EXPECTED" =~ ^[0-9a-f]{32}$ ]]; then
  log "unexpected checksum file from $EXTRACT_URL.md5"
  exit 1
fi
BUILD="build-$EXPECTED"

# 2. Nothing to do when the graph served is already built from this extract.
SERVED="$(docker run --rm --network none -v "$VOLUME:/data:ro" --entrypoint sh "$IMAGE" \
  -c 'readlink /data/current 2>/dev/null || true')"
if [ "$SERVED" = "$BUILD" ]; then
  log "up to date: the served graph is built from extract $EXPECTED"
  rm -f "$MD5_FILE.new"
  exit 0
fi

# 3. Download (again) only when the file kept here is not that extract, then check it.
have_md5() { [ -f "$PBF" ] && [ "$(md5sum "$PBF" | awk '{ print $1 }')" = "$EXPECTED" ]; }
if ! have_md5; then
  log "downloading $EXTRACT_URL"
  curl -fSL --retry 3 -o "$PBF.part" "$EXTRACT_URL"
  mv -f "$PBF.part" "$PBF"
fi
if ! have_md5; then
  log "checksum mismatch for $PBF: Geofabrik may have published a new extract meanwhile; run again"
  rm -f "$PBF"
  exit 1
fi
mv -f "$MD5_FILE.new" "$MD5_FILE"

# 4. Build beside the served graph: extract (car), partition, customize (MLD). The container has
#    no network; the extract is mounted read-only.
log "building $BUILD (this takes a while)"
docker run --rm --network none \
  -v "$VOLUME:/data" -v "$WORK_DIR:/input:ro" \
  -e NAME="$NAME" -e BUILD="$BUILD" -e SERVED="$SERVED" \
  --entrypoint bash "$IMAGE" -euo pipefail -c '
    rm -rf "/data/$BUILD.tmp"
    mkdir -p "/data/$BUILD.tmp"
    cd "/data/$BUILD.tmp"
    ln -s "/input/$NAME.osm.pbf" "$NAME.osm.pbf"
    osrm-extract -p /opt/car.lua "$NAME.osm.pbf"
    rm "$NAME.osm.pbf"
    osrm-partition "$NAME.osrm"
    osrm-customize "$NAME.osrm"
    chmod -R a+rX .
    cd /data
    rm -rf "$BUILD"
    mv "$BUILD.tmp" "$BUILD"
    # Switch in one step (rename over the old link). The build served until now stays until the
    # next run (osrm-routed still reads it until restarted); older ones go.
    ln -sfn "$BUILD" current.next
    mv -T current.next current
    for old in build-*; do
      case "$old" in "$BUILD" | "$SERVED") ;; *) rm -rf "$old" ;; esac
    done
  '

log "built $BUILD; restart the osrm service to serve it:"
log "  (in deploy/compose/) docker compose --env-file stack.env restart osrm"
