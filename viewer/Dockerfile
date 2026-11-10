# ── Stage 1: Build Angular app ────────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build

# ── Stage 2: Serve static files via Nginx ─────────────────────────────────────
FROM nginx:stable-alpine AS runtime

# Remove default Nginx config — real config comes from infra/nginx/nginx.conf via main container
RUN rm /etc/nginx/conf.d/default.conf

COPY --from=build /app/dist/mri-platform-viewer/browser /usr/share/nginx/html

# Minimal Nginx config for static file serving (port 80, internal only)
RUN echo 'server { \
    listen 80; \
    root /usr/share/nginx/html; \
    index index.html; \
    location / { try_files $uri $uri/ /index.html; } \
    location /health { return 200 "ok"; add_header Content-Type text/plain; } \
}' > /etc/nginx/conf.d/app.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
    CMD wget -qO- http://localhost:80/health || exit 1
