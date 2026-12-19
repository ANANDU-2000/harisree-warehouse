// k6 smoke test: ~20 concurrent users doing the everyday reads. Run on the server against the real Postgres:
//   k6 run -e BASE=http://127.0.0.1:8010 -e EMAIL=owner@example.com -e PASSWORD=... deploy/loadtest/smoke.js
// Reads only. It never creates or changes data. Pass thresholds mean: 95% of requests under 800 ms, under 1% errors.
import http from 'k6/http'
import { check, sleep } from 'k6'

export const options = {
  stages: [{ duration: '20s', target: 20 }, { duration: '60s', target: 20 }, { duration: '10s', target: 0 }],
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<800'] },
}

const BASE = __ENV.BASE || 'http://127.0.0.1:8010'
const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'harisree-app' }

export function setup() {
  const r = http.post(`${BASE}/v1/auth/login`, JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }), { headers: H })
  check(r, { 'login ok': (x) => x.status === 200 })
  const token = r.json('access_token')
  const biz = http.get(`${BASE}/v1/me/businesses`, { headers: { ...H, Authorization: `Bearer ${token}` } }).json()[0].id
  return { token, biz }
}

export default function (d) {
  const h = { headers: { ...H, Authorization: `Bearer ${d.token}` } }
  const b = `${BASE}/v1/businesses/${d.biz}`
  for (const path of ['/stock/list?per_page=50&sort=recent', '/stock/low-stock/operations?page=1&per_page=50&filter=all', '/notifications/unread-count', '/trade-purchases?limit=20']) {
    const r = http.get(b + path, h)
    check(r, { [`${path.split('?')[0]} 200`]: (x) => x.status === 200 })
    sleep(0.5)
  }
  sleep(1)
}
