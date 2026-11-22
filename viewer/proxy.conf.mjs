/**
 * Angular dev-server proxy configuration (ESM module format).
 *
 * Uses http-proxy-middleware v3 (bundled with Angular 18 / @angular-devkit).
 * The JS format lets us set socket-level keepAlive and timeout options that
 * the plain JSON format does not support — these are essential for large DICOM
 * uploads that take longer than the default 2-second socket idle timeout.
 *
 * Key knobs for upload reliability:
 *   proxyTimeout  — how long the proxy waits for the TARGET to respond (ms)
 *   timeout       — how long the proxy waits for the CLIENT to send data (ms)
 *   agent         — a keepAlive HTTP agent so the socket stays open between
 *                   the chunked upload and the Spring Boot response
 */

import http from 'node:http';

/** Shared keepAlive agent — reuses the TCP connection for all proxied calls */
const keepAliveAgent = new http.Agent({
  keepAlive: false,         // fresh connection per request — avoids ECONNRESET after restart
  timeout: 600_000,         // socket inactivity timeout: 10 min
  maxSockets: 50,
});

/** @type {import('@angular-devkit/build-angular').ProxyConfig} */
export default [
  // ── Spring Boot API (all /api/** routes, including /api/v1/upload) ──────────
  {
    context: ['/api'],
    target: 'http://127.0.0.1:8080',
    secure: false,
    changeOrigin: true,
    proxyTimeout: 600_000,   // 10 min — large DICOM ZIP uploads
    timeout: 600_000,        // 10 min — slow client send (mobile / hospital Wi-Fi)
    agent: keepAliveAgent,
    on: {
      error(err, req, res) {
        // Log proxy errors with enough context to diagnose — no PHI in paths
        const url = req.url ?? '(unknown)';
        const method = req.method ?? 'GET';
        console.error(`[proxy] ${method} ${url} → ${err.code ?? err.message}`);

        // Return a proper JSON error instead of crashing the browser request
        if (res && !res.headersSent && typeof res.writeHead === 'function') {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            error: 'proxy_error',
            code: err.code,
            message: err.message,
          }));
        }
      },
      proxyReq(proxyReq, req) {
        // Forward the real client IP so Spring Boot audit logs are accurate
        const clientIp = req.socket?.remoteAddress ?? '127.0.0.1';
        proxyReq.setHeader('X-Forwarded-For', clientIp);
        proxyReq.setHeader('X-Forwarded-Proto', 'http');
      },
    },
  },

  // ── OHIF viewer (proxied through Nginx on port 80) ───────────────────────────
  {
    context: ['/ohif'],
    target: 'http://127.0.0.1',
    secure: false,
    changeOrigin: true,
    proxyTimeout: 60_000,
  },

  // ── Grafana monitoring (Monitoring page) — via Nginx, which checks the session ─
  {
    context: ['/grafana'],
    target: 'http://127.0.0.1',
    secure: false,
    changeOrigin: true,
    ws: true,                // Grafana live updates
    proxyTimeout: 300_000,
  },

  // ── OHIF root-level bundle assets ────────────────────────────────────────────
  // OHIF v3 builds with PUBLIC_URL=/ so ALL its bundles are served at root paths:
  // /app-config.js, /app.bundle.*.js, /app.bundle.css, /NNN.bundle.*.js, /NNN.css
  // Nginx routes these to the OHIF container (see infra/nginx/nginx.conf).
  // However the Angular dev server (Vite) intercepts *.js requests before the
  // proxy middleware. Using devMode=true in viewer.component.ts bypasses this
  // by pointing the OHIF iframe directly at http://localhost (Nginx port 80),
  // so these proxy entries are only a fallback for edge cases.
  {
    context: [
      '/app-config.js',
      '/app.bundle.css',
      '/init-service-worker.js',
      '/manifest.json',
    ],
    target: 'http://127.0.0.1',
    secure: false,
    changeOrigin: true,
  },
];
