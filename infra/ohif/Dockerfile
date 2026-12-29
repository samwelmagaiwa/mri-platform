# syntax=docker/dockerfile:1
# ── MNH OHIF image: OHIF Viewer v3.13.15 built from source, plus MNH extensions and modes ──
#
# Mirrors OHIF's own Dockerfile at the same tag (same Node, pnpm, nginx base and build steps),
# pinned to the exact commit of v3.13.15. MNH additions come from this folder:
#   build/index-head-extra.html  MNH styles/script inserted into index.html (was a mounted copy)
#   extensions/mnh, modes/mnh-reading  MNH extension (hanging protocols, toolbar) and MNH Reading mode
#   build/register-plugins.mjs   registers them with the OHIF app before the install
# app-config.js, mnh-logo.png etc. are still mounted at runtime by docker-compose.
#
# Build:  docker compose build ohif   (first build: ~15-30 min, needs ~8 GB RAM for Docker)

# ── Stage 1: build OHIF from source ─────────────────────────────────────────────
# Full (not -slim) image: it already has git, python3 and the C/C++ toolchain that native
# packages need, so no apt-get (Debian mirrors are not reachable from every hospital network).
FROM node:24.22.2 AS builder

ARG NPM_REGISTRY=https://registry.npmjs.org/
# Exactly the pnpm OHIF pins ("packageManager": "pnpm@12.8.1"): any other version makes pnpm
# download that one itself, straight from registry.npmjs.org, ignoring NPM_REGISTRY.
ARG PNPM_VERSION=12.8.1
RUN npm install -g "pnpm@$PNPM_VERSION" --registry="$NPM_REGISTRY" --allow-scripts=pnpm \
 && test "$(pnpm --version)" = "$PNPM_VERSION" \
 && git --version && python3 --version && make --version | head -1

# OHIF v3.13.15 (tag) — pinned by commit so the build cannot drift.
ARG OHIF_REPO=https://github.com/OHIF/Viewers.git
ARG OHIF_COMMIT=d112c9e1dce2586bfa4359c06c9258e1a03c9813
WORKDIR /usr/src/app
RUN git init -q . \
 && git remote add origin "$OHIF_REPO" \
 && git fetch -q --depth 1 origin "$OHIF_COMMIT" \
 && git checkout -q FETCH_HEAD \
 && test "$(git rev-parse HEAD)" = "$OHIF_COMMIT"

# MNH extension and mode join the OHIF workspace. Only their manifests are copied before the
# install, so editing MNH code does not invalidate the (slow) install layer below.
COPY extensions/mnh/package.json extensions/mnh/package.json
COPY modes/mnh-reading/package.json modes/mnh-reading/package.json
COPY build/register-plugins.mjs /mnh-build/register-plugins.mjs
RUN node /mnh-build/register-plugins.mjs /usr/src/app

# Packages come from NPM_REGISTRY (above). The lock file's checksums are verified whatever the
# source, so an official mirror is safe where registry.npmjs.org is blocked (NPM_REGISTRY in .env).
ENV PATH=/usr/src/app/node_modules/.bin:$PATH
# Cypress (OHIF's browser tests) is never used in the image: skip its large binary download.
ENV CYPRESS_INSTALL_BINARY=0
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm config set registry "$NPM_REGISTRY" \
 && pnpm config set fetch-retries 5 \
 && pnpm install --no-frozen-lockfile

COPY extensions/mnh/ extensions/mnh/
COPY modes/mnh-reading/ modes/mnh-reading/

ENV QUICK_BUILD=true
ARG APP_CONFIG=config/default.js
ARG PUBLIC_URL=/
ENV PUBLIC_URL=${PUBLIC_URL}
RUN pnpm run build

# MNH page customisations (title, app-config cache-buster, styles/script).
ARG APP_CONFIG_VERSION=13
COPY build/ /mnh-build/
RUN node /mnh-build/finalize-index.mjs platform/app/dist/index.html /mnh-build/index-head-extra.html "$APP_CONFIG_VERSION"

RUN chmod u+x .docker/compressDist.sh && ./.docker/compressDist.sh

# ── Stage 2: serve with the same nginx base as the official ohif/app image ─────
FROM nginx/nginx-unprivileged:1.30.7-alpine AS final
ARG PUBLIC_URL=/
ENV PUBLIC_URL=${PUBLIC_URL}
ARG PORT=80
ENV PORT=${PORT}
RUN rm /etc/nginx/conf.d/default.conf
USER nginx
COPY --from=builder --chown=nginx:nginx /usr/src/app/.docker/Viewer-v3.x /usr/src
RUN chmod 777 /usr/src/entrypoint.sh
COPY --from=builder /usr/src/app/platform/app/dist /usr/share/nginx/html${PUBLIC_URL}
COPY --from=builder /usr/src/app/platform/app/dist/dicom-microscopy-viewer /usr/share/nginx/html/dicom-microscopy-viewer
USER root
RUN chown -R nginx:nginx /usr/share/nginx/html && chmod -R 777 /usr/share/nginx/html
USER nginx
# Watchtower (server updates) sends SIGTERM unless told otherwise, but the nginx base image declares SIGQUIT.
# Docker then does not count the stop as deliberate: the restart policy starts nginx again at once and the update
# waits out its whole 60 s timeout before forcing the container away.
LABEL com.centurylinklabs.watchtower.stop-signal="SIGQUIT"
ENTRYPOINT ["/usr/src/entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
