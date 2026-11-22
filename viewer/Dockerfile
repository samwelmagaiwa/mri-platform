# ── Stage 1: Build Angular app ────────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

# lmdb (transitive dep via @angular-devkit) requires native compilation
RUN apk add --no-cache python3 make g++

COPY package*.json ./
# Delete the Windows-generated lock file so npm re-resolves for linux/musl
# (fixes missing @rollup/rollup-linux-x64-musl optional dependency)
RUN npm config set fetch-timeout 300000 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && rm -f package-lock.json \
 && npm install --no-audit --no-fund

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
# cached for a year. Set here, not in the edge proxy, so the proxy's security headers
# (CSP etc.) are not dropped by a location-level add_header.
RUN printf '%s\n' \
    'server {' \
    '    listen 80;' \
    '    listen [::]:80;' \
    '    root /usr/share/nginx/html;' \
    '    index index.html;' \
    '    location = /index.html { add_header Cache-Control "no-cache" always; }' \
    '    location ~* "-[A-Z0-9]{8}\.(js|css)$" { add_header Cache-Control "public, max-age=31536000, immutable" always; }' \
    '    location /assets/ { try_files $uri =404; }' \
    '    location / { try_files $uri $uri/ /index.html; }' \
    '    location /health { return 200 "ok"; add_header Content-Type text/plain; }' \
    '}' \
    > /etc/nginx/conf.d/app.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/health || exit 1
