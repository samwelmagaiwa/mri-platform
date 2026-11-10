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

# Minimal Nginx config for static file serving (port 80, internal only)
RUN printf 'server {\n    listen 80;\n    listen [::]:80;\n    root /usr/share/nginx/html;\n    index index.html;\n    location / { try_files $uri $uri/ /index.html; }\n    location /health { return 200 "ok"; add_header Content-Type text/plain; }\n}\n' \
    > /etc/nginx/conf.d/app.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://127.0.0.1/health || exit 1
