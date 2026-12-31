# AgricPlatform API (NestJS) image — npm workspaces aware.
# Build from the REPOSITORY ROOT:
#   docker build -f infra/docker/api.Dockerfile .
#
# BASE-IMAGE DIGEST POLICY: before the first cloud deployment, pin every
# `FROM node:20-alpine` below to an immutable digest, e.g.
#   FROM node:20-alpine@sha256:<digest>
# Obtain the current digest with a verified pull, e.g.
#   docker buildx imagetools inspect node:20-alpine
# Do NOT invent a digest — only pin one observed from the registry. Once
# pinned, Dependabot (docker ecosystem in .github/dependabot.yml) opens PRs
# to advance the digest; CI's container build + Trivy scan gates each bump.
# The tag is intentionally unpinned for now because Docker is unavailable in
# the authoring environment and no digest has been verified yet.

# ---- deps: install workspace dependencies with a reproducible lockfile ----
FROM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json apps/api/package.json
COPY packages/shared/package.json packages/shared/package.json
# Pin npm 11 (see web.Dockerfile — npm 10 can leave a partial node_modules).
RUN npm install -g npm@11 && npm ci --workspace=apps/api --include-workspace-root

# ---- build: compile shared contracts, then the NestJS production bundle ----
FROM node:26-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
# package-lock.json must be present here: `npm prune --omit=dev` below
# re-resolves the tree from scratch without it and aborts with ERESOLVE
# peer-conflict errors (eslint 9 hoisted vs nested @eslint/js 10 peer).
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN npm run build --workspace=packages/shared --if-present \
    && npm run build --workspace=apps/api \
    && npm prune --omit=dev
# Strip yarn.lock files bundled inside published packages: they record each
# package author's years-old dev environment, are never read at runtime, and
# only generate false-positive findings in the Trivy image gate.
RUN find /app/node_modules -name yarn.lock -delete

# ---- runtime: production deps only, non-root ----
FROM node:26-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3001
# Runtime hardening: apply Alpine security updates (e.g. libcrypto3/libssl3)
# and remove the npm CLI — the runtime only executes `node`, and npm's bundled
# dependencies (tar, glob, minimatch, …) carry unfixed CVEs that fail the
# Trivy CRITICAL/HIGH gate without adding any runtime capability.
RUN apk upgrade --no-cache \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
    && addgroup -S agric && adduser -S agric -G agric
COPY --from=build --chown=agric:agric /app/node_modules ./node_modules
COPY --from=build --chown=agric:agric /app/packages/shared ./packages/shared
COPY --from=build --chown=agric:agric /app/apps/api/package.json ./apps/api/package.json
COPY --from=build --chown=agric:agric /app/apps/api/dist ./apps/api/dist
USER agric
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD wget -qO- http://127.0.0.1:3001/api/v1/health >/dev/null 2>&1 || exit 1
CMD ["node", "apps/api/dist/main.js"]
