# syntax=docker/dockerfile:1.7
#
# The Mondapac Drive server images (docs/runbooks/deploy.md). One Dockerfile, one target per
# image; build them with deploy/scripts/build-images.sh, never per pull request in Actions.
#
#   api      the NestJS monolith; APP_ROLE=api (HTTP) or APP_ROLE=worker (relay, dispatcher,
#            scheduler). Also carries the operator commands identity-admin and audit-verify.
#   migrate  the one-shot release job: `prisma migrate deploy` with MIGRATION_DATABASE_URL only.
#   panel    the operations panel (Next.js behind its own server.mjs).
#   track    the recipient tracking page (apps/track, package 54). Builds only once apps/track
#            exists on the branch; the build script skips it before then.
#
# Rules (Hassan, secrets path): no secret, .env file or credential is copied into any layer
# (.dockerignore); configuration comes from the environment at run time. Every runtime image runs
# as the unprivileged `node` user, with production dependencies only and NODE_ENV=production.
# A build behind a TLS-intercepting proxy may pass its CA as the BuildKit secret `build_ca`; it is
# mounted for the install step only and never stored in a layer.

ARG NODE_IMAGE=node:24.23.0-bookworm-slim

# --- Build stages -------------------------------------------------------------------------------

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY package.json ./
RUN --mount=type=secret,id=build_ca,required=false \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    corepack enable && corepack install

# Every workspace except the courier app (not in the build context): the lockfile still lists
# it, which pnpm accepts for a workspace subset.
FROM base AS build
COPY . .
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=drive-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile
RUN pnpm --filter @mondapac-drive/shared-kernel build \
 && pnpm --filter @mondapac-drive/api build \
 # The dev seed is never part of an image (Hassan L3, package 35).
 && rm -rf apps/api/dist/dev-seed apps/api/dist/dev-seed.* \
 && test ! -e apps/api/dist/dev-seed.js

# The api's production dependencies only, installed from the lockfile in the workspace layout
# (the shared kernel stays a link to its built dist).
FROM base AS api-deploy
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY --from=build /repo/packages/shared-kernel/package.json packages/shared-kernel/package.json
COPY --from=build /repo/packages/shared-kernel/dist packages/shared-kernel/dist
COPY --from=build /repo/apps/api/package.json apps/api/package.json
COPY --from=build /repo/apps/api/dist apps/api/dist
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=drive-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@mondapac-drive/api..."

FROM build AS panel-build
RUN pnpm --filter @mondapac-drive/panel build \
 && rm -rf apps/panel/node_modules apps/panel/.next/cache apps/panel/test

# The panel keeps the workspace layout: server.mjs imports @mondapac-drive/panel-server as
# TypeScript source, which Node strips only outside node_modules, so the package stays a link to
# packages/panel-server instead of a copy. Production dependencies of the panel's graph only.
FROM base AS panel-deploy
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/panel-server packages/panel-server
COPY packages/ui packages/ui
COPY --from=panel-build /repo/apps/panel apps/panel
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=drive-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@mondapac-drive/panel..." \
 && rm -rf packages/*/test

FROM build AS track-build
RUN test -d apps/track || { echo 'apps/track is not on this branch yet (package 54)'; exit 1; }
RUN pnpm --filter @mondapac-drive/track build \
 && rm -rf apps/track/node_modules apps/track/.next/cache apps/track/test

FROM base AS track-deploy
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages packages
COPY --from=track-build /repo/apps/track apps/track
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=drive-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@mondapac-drive/track..." \
 && rm -rf packages/*/test

# The Prisma CLI and nothing else of the root's tooling: a root-only install.
FROM base AS migrate-deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=secret,id=build_ca,required=false \
    --mount=type=cache,id=drive-pnpm-store,target=/pnpm/store \
    if [ -s /run/secrets/build_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/build_ca; fi; \
    pnpm install --frozen-lockfile --filter mondapac-drive --ignore-scripts \
 && pnpm rebuild prisma @prisma/engines

# --- Runtime images -----------------------------------------------------------------------------

FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
# npm and corepack are not needed at run time. No init process is baked in: Compose sets
# `init: true` (other runtimes have their own), and both roles handle SIGTERM themselves.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app

FROM runtime AS api
ARG DRIVE_VERSION=dev
LABEL org.opencontainers.image.title="mondapac-drive-api" \
      org.opencontainers.image.version="${DRIVE_VERSION}"
ENV DRIVE_VERSION=${DRIVE_VERSION} \
    PORT=3100
# apps/api/dist/platform/config resolves the Market, service-area and locale files at /app/config.
COPY --from=api-deploy --chown=root:root /repo /app
COPY --chown=root:root config /app/config
WORKDIR /app/apps/api
USER node
EXPOSE 3100
# Only the api role serves HTTP; a worker container overrides or disables this check.
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3100)+'/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]

FROM runtime AS migrate
ARG DRIVE_VERSION=dev
LABEL org.opencontainers.image.title="mondapac-drive-migrate" \
      org.opencontainers.image.version="${DRIVE_VERSION}"
ENV DRIVE_VERSION=${DRIVE_VERSION}
COPY --from=migrate-deps --chown=root:root /repo/node_modules /app/node_modules
COPY --chown=root:root package.json prisma.config.ts /app/
COPY --chown=root:root prisma /app/prisma
USER node
# Reads MIGRATION_DATABASE_URL only (prisma.config.ts); there is no .env in the image.
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM runtime AS panel
ARG DRIVE_VERSION=dev
LABEL org.opencontainers.image.title="mondapac-drive-panel" \
      org.opencontainers.image.version="${DRIVE_VERSION}"
ENV DRIVE_VERSION=${DRIVE_VERSION} \
    PORT=3002
COPY --from=panel-deploy --chown=root:root /repo /app
WORKDIR /app/apps/panel
USER node
EXPOSE 3002
HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3002)+'/sign-in',{redirect:'manual'}).then(r=>process.exit(r.status<500?0:1),()=>process.exit(1))"
CMD ["node", "server.mjs"]

FROM runtime AS track
ARG DRIVE_VERSION=dev
LABEL org.opencontainers.image.title="mondapac-drive-track" \
      org.opencontainers.image.version="${DRIVE_VERSION}"
ENV DRIVE_VERSION=${DRIVE_VERSION} \
    PORT=3003
COPY --from=track-deploy --chown=root:root /repo /app
WORKDIR /app/apps/track
USER node
EXPOSE 3003
CMD ["sh", "-c", "exec node node_modules/next/dist/bin/next start -p \"$PORT\""]
