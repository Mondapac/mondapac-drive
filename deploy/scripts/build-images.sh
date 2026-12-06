#!/bin/sh
# Builds the Drive server images from the repository's Dockerfile, locally (never per pull
# request in Actions: the owner's zero-GitHub-cost rule). Run from anywhere inside the checkout.
#
#   deploy/scripts/build-images.sh [--tag v0.1.0] [--registry ghcr.io/mondapac/mondapac-drive]
#                                  [--push] [--platform linux/amd64] [--only api,panel]
#                                  [-- <extra docker build arguments>]
#
# Images: <registry>/api, <registry>/migrate, <registry>/panel and, once apps/track exists,
# <registry>/track, each tagged <tag> (default: the short commit, with -dirty for local changes).
# A release is tagged from a clean checkout of a git tag; --push refuses a dirty tree.
# Behind a TLS-intercepting proxy, set BUILD_CA_FILE to its CA bundle: it is passed as the
# BuildKit secret `build_ca` and never lands in a layer.
set -eu

root=$(git rev-parse --show-toplevel)
cd "$root"

registry=${DRIVE_REGISTRY:-mondapac-drive}
tag=
push=false
platform=
only=

while [ $# -gt 0 ]; do
  case $1 in
    --tag) tag=$2; shift 2 ;;
    --registry) registry=$2; shift 2 ;;
    --push) push=true; shift ;;
    --platform) platform=$2; shift 2 ;;
    --only) only=$2; shift 2 ;;
    --) shift; break ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "build-images: unknown argument $1" >&2; exit 2 ;;
  esac
done

dirty=
if [ -n "$(git status --porcelain)" ]; then dirty=-dirty; fi
if [ -z "$tag" ]; then tag=$(git rev-parse --short=12 HEAD)$dirty; fi
if $push && [ -n "$dirty" ]; then
  echo 'build-images: refusing to push images built from uncommitted changes' >&2
  exit 1
fi

targets=${only:-api,migrate,panel,track}
revision=$(git rev-parse HEAD)

# What is left after `--` goes to every docker build unchanged.
if [ -n "$platform" ]; then set -- "$@" --platform "$platform"; fi
if [ -n "${BUILD_CA_FILE:-}" ]; then set -- "$@" --secret "id=build_ca,src=$BUILD_CA_FILE"; fi

for target in $(echo "$targets" | tr ',' ' '); do
  if [ "$target" = track ] && [ ! -d apps/track ]; then
    echo 'build-images: skipping track (apps/track is not on this branch yet; package 54)'
    continue
  fi
  image="$registry/$target:$tag"
  echo "build-images: $image"
  docker build "$@" \
    --target "$target" \
    --build-arg "DRIVE_VERSION=$tag" \
    --label "org.opencontainers.image.revision=$revision" \
    --label "org.opencontainers.image.source=https://github.com/Mondapac/mondapac-drive" \
    --tag "$image" \
    .
  if $push; then docker push "$image"; fi
done

echo "build-images: done (tag $tag)"
