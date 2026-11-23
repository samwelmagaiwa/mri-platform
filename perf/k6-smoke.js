/**
 * k6 smoke test — verifies the API can sustain 10 VUs for 30 s.
 * Run: k6 run --env BASE_URL=http://localhost:8080 perf/k6-smoke.js
 *
 * Prerequisites:
 *   - k6 installed  (https://grafana.com/docs/k6/latest/get-started/installation/)
 *   - E2E_ADMIN_USER / E2E_ADMIN_PASS in env, or edit the credentials below
 *   - The API must be running and accessible at BASE_URL
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const LOGIN     = __ENV.E2E_ADMIN_USER || 'admin';
const PASSWORD  = __ENV.E2E_ADMIN_PASS || '';

export const options = {
  vus: 10,
  duration: '30s',
  thresholds: {
    'http_req_duration': ['p(95)<2000'],  // 95th percentile under 2 s
    'http_req_failed':   ['rate<0.01'],   // less than 1% errors
  },
};

/** Shared state: one token per VU, obtained at setup. */
let TOKEN = '';

export function setup() {
  const res = http.post(`${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ login: LOGIN, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  check(res, { 'login 200': r => r.status === 200 });
  return { token: res.json('accessToken') };
}

export default function (data) {
  TOKEN = data.token;
  const headers = {
    Authorization: `Bearer ${TOKEN}`,
    'Content-Type': 'application/json',
  };

  // ── Health check ───────────────────────────────────────────────────
  const health = http.get(`${BASE_URL}/api/v1/health`);
  check(health, { 'health 200': r => r.status === 200 });

  // ── Worklist (first page) ──────────────────────────────────────────
  const worklist = http.get(`${BASE_URL}/api/v1/studies?page=0&size=20`, { headers });
  check(worklist, {
    'worklist 200':     r => r.status === 200,
    'worklist has body': r => r.body.length > 2,
  });

  // ── Feature permissions ────────────────────────────────────────────
  const perms = http.get(`${BASE_URL}/api/v1/admin/feature-permissions`, { headers });
  check(perms, { 'perms 200': r => r.status === 200 });

  sleep(1);
}
