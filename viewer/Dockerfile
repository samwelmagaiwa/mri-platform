# syntax=docker/dockerfile:1
# ── Stage 1: Build Angular app ────────────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

# lmdb (transitive dep via @angular/build) may need native compilation on musl
RUN apk add --no-cache python3 make g++

# Registry to download from. The lock file's checksums are verified whatever the source, so a
# mirror of the official registry is safe where registry.npmjs.org is blocked, e.g.
# NPM_REGISTRY=https://registry.yarnpkg.com/ in .env.
ARG NPM_REGISTRY=https://registry.npmjs.org/

COPY package.json package-lock.json ./
# Reproducible install of exactly the lock file's versions. The lock lists the native builds for
# every platform (linux/musl included), so nothing is re-resolved here. The cache mount keeps
# downloaded packages between builds, so a rebuild does not fetch them again.
RUN --mount=type=cache,target=/root/.npm \
    npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set fetch-timeout 300000 \
 && npm ci --registry="$NPM_REGISTRY" --no-audit --no-fund

COPY . .
RUN npm run build

# ── Stage 2: Serve static files via Nginx ─────────────────────────────────────
FROM nginx:stable-alpine AS runtime

# Remove default Nginx config — real config comes from infra/nginx/nginx.conf via main container
RUN rm /etc/nginx/conf.d/default.conf

COPY --from=build /app/dist/mri-platform-viewer/browser /usr/share/nginx/html

# Minimal Nginx config for static file serving (port 80, internal only).
# Caching: index.html (also served for every app route) must be revalidated on each
# load, otherwise browsers keep running the previous release after a deployment.
# Build outputs carry a content hash in their name (main-XXXXXXXX.js), so they can be
# cached for a year. The hash of a lazy chunk is base64url (it may hold `-` and `_`), and
# only Angular's own file names count. Set here, not in the edge proxy, so the proxy's
# security headers (CSP etc.) are not dropped by a location-level add_header.
RUN printf '%s\n' \
    'server {' \
    '    listen 80;' \
    '    listen [::]:80;' \
    '    root /usr/share/nginx/html;' \
    '    index index.html;' \
    '    location = /index.html { add_header Cache-Control "no-cache" always; }' \
    '    location ~* "^/(main|chunk|polyfills|styles)-[A-Z0-9_-]{8}\.(js|css)$" { add_header Cache-Control "public, max-age=31536000, immutable" always; }' \
    '    location /assets/ { try_files $uri =404; }' \
    '    location / { try_files $uri $uri/ /index.html; }' \
    '    location /health { return 200 "ok"; add_header Content-Type text/plain; }' \
    '}' \
    > /etc/nginx/conf.d/app.conf

EXPOSE 80

# Watchtower (server updates) sends SIGTERM unless told otherwise, but the nginx base image declares SIGQUIT.
# Docker then does not count the stop as deliberate: the restart policy starts nginx again at once and the update
# waits out its whole 60 s timeout before forcing the container away.
LABEL com.centurylinklabs.watchtower.stop-signal="SIGQUIT"

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/health || exit 1
