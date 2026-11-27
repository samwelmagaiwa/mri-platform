/**
 * k6 load test — ramp to 50 VUs over 2 min, hold for 5 min, then ramp down.
 * Run: k6 run --env BASE_URL=http://localhost:8080 perf/k6-load.js
 *
 * SLOs for the MRI platform (adjust to reflect your actual SLA):
 *   - p(95) < 3 s for the worklist
 *   - p(99) < 8 s for any endpoint
 *   - Error rate < 0.5 %
 */
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const LOGIN     = __ENV.E2E_ADMIN_USER || 'admin';
const PASSWORD  = __ENV.E2E_ADMIN_PASS || '';

export const options = {
  stages: [
    { duration: '2m', target: 50 },   // ramp up
    { duration: '5m', target: 50 },   // hold
    { duration: '1m', target: 0  },   // ramp down
  ],
  thresholds: {
    'http_req_duration{name:worklist}': ['p(95)<3000', 'p(99)<8000'],
    'http_req_duration{name:health}':   ['p(95)<200'],
    'http_req_failed':                  ['rate<0.005'],
  },
};

export function setup() {
  const res = http.post(`${BASE_URL}/api/v1/auth/login`,
    JSON.stringify({ login: LOGIN, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  check(res, { 'setup login 200': r => r.status === 200 });
  return { token: res.json('accessToken') };
}

export default function (data) {
  const headers = {
    Authorization: `Bearer ${data.token}`,
    'Content-Type': 'application/json',
  };

  http.get(`${BASE_URL}/api/v1/health`, { tags: { name: 'health' } });

  http.get(`${BASE_URL}/api/v1/studies?page=0&size=20`, {
    headers,
    tags: { name: 'worklist' },
  });

  sleep(Math.random() * 2 + 1);  // 1–3 s think time
}
