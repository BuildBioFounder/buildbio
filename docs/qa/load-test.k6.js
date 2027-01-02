// BuildBio pre-launch QA, Layer 2 (load). Run by .github/workflows/qa-site-checks.yml.
//
// What it does: opens the public profile page and the three public reads behind it
// (get_build, public_profiles, vehicle_scan_count), the way a phone does after a QR scan.
// It reads only. k6 does not run page JavaScript, so no analytics or funnel rows are made,
// and the QR address /v/<id> is never opened, so no scan rows are written.
//
// Scenarios, from the written QA protocol:
//   A  10 people at once for 45 s    pass: 95% of profile views under 2 s, under 1% errors
//   B  50 people at once for 45 s    pass: 95% under 3 s, no 5xx                ("car show spike")
//   C  ramp to 200 people, hold 45 s pass: site stays up; list what slows or refuses ("launch day")
//
// Known limits, so results are read correctly:
// 1. The QR address /v/<id> allows 30 lookups a minute per internet address (database rule).
//    One test machine is one address, so this script does not go through /v/.
// 2. Hosting is on free plans. Their own abuse protection may slow or refuse a burst from one
//    address. A refusal there is a result to report, not something to work around.

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate, Trend, Counter } from 'k6/metrics';

const SITE = __ENV.SITE || 'https://buildbio.app';
const API = __ENV.API || 'https://bicmwjtkncjkguumbidq.supabase.co';
// Publishable (public) key, the same one every page of the site ships to browsers.
const KEY = __ENV.KEY || 'sb_publishable_vt_RE80rfii-6Pb6wtPLhA_t_hyYiTE';
// The public demo build.
const VEHICLE_ID = __ENV.VEHICLE_ID || '9a9385b0-86eb-4dc0-8f21-e8e92003356e';
const OWNER_ID = __ENV.OWNER_ID || 'ca126687-a7d9-4678-8e76-8b8511340f07';
const SCENARIO = (__ENV.SCENARIO || 'A').toUpperCase();

const UA = 'Mozilla/5.0 (Linux; Android 14; SM-S921U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 BuildBioQA/1';

const errors = new Rate('bb_errors');
const refused = new Rate('bb_refused_429');
const serverErrors = new Counter('bb_5xx');
const viewTime = new Trend('bb_profile_view_ms', true);

const plans = {
  A: { stages: [{ duration: '5s', target: 10 }, { duration: '45s', target: 10 }, { duration: '5s', target: 0 }], p95: 2000 },
  B: { stages: [{ duration: '5s', target: 50 }, { duration: '45s', target: 50 }, { duration: '5s', target: 0 }], p95: 3000 },
  C: { stages: [{ duration: '60s', target: 200 }, { duration: '45s', target: 200 }, { duration: '10s', target: 0 }], p95: 5000 },
};
const plan = plans[SCENARIO] || plans.A;

export const options = {
  stages: plan.stages,
  userAgent: UA,
  thresholds: {
    bb_profile_view_ms: [`p(95)<${plan.p95}`],
    bb_errors: ['rate<0.01'],
  },
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'max'],
};

const apiHeaders = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };

function ok(res, name) {
  const good = check(res, { [`${name} 2xx`]: (r) => r.status >= 200 && r.status < 300 });
  errors.add(!good && res.status !== 429);
  refused.add(res.status === 429);
  if (res.status >= 500 || res.status === 0) serverErrors.add(1, { name: name });
  return good;
}

export default function () {
  const t0 = Date.now();
  group('profile view', () => {
    ok(http.get(`${SITE}/vehicle-profile.html?id=${VEHICLE_ID}`, { tags: { name: 'page' } }), 'page');
    ok(http.post(`${API}/rest/v1/rpc/get_build`, JSON.stringify({ p_id: VEHICLE_ID }), { headers: apiHeaders, tags: { name: 'get_build' } }), 'get_build');
    ok(http.get(`${API}/rest/v1/public_profiles?id=eq.${OWNER_ID}&select=id,username,owned_by,based_in,membership_tier,founder_member`, { headers: apiHeaders, tags: { name: 'owner' } }), 'owner');
    ok(http.post(`${API}/rest/v1/rpc/vehicle_scan_count`, JSON.stringify({ p_vehicle_id: VEHICLE_ID }), { headers: apiHeaders, tags: { name: 'scan_count' } }), 'scan_count');
  });
  viewTime.add(Date.now() - t0);

  if (SCENARIO === 'C') {
    // Launch-day mix: some people browse instead of opening a build.
    const r = Math.random();
    if (r < 0.3) ok(http.get(`${SITE}/home.html`, { tags: { name: 'home' } }), 'home');
    else if (r < 0.5) ok(http.get(`${SITE}/start.html`, { tags: { name: 'start' } }), 'start');
    else if (r < 0.65) ok(http.get(`${SITE}/search.html?make=Toyota`, { tags: { name: 'search' } }), 'search');
  }
  sleep(1 + Math.random() * 2); // a person reads for a moment before the next tap
}

// One line the workflow log can be searched for, plus k6's own summary.
export function handleSummary(data) {
  const m = data.metrics;
  const v = (name, stat) => (m[name] && m[name].values && m[name].values[stat] !== undefined ? Math.round(m[name].values[stat] * 100) / 100 : null);
  const line = {
    scenario: SCENARIO,
    peak_visitors: plan.stages.reduce((a, s) => Math.max(a, s.target), 0),
    profile_views: v('iterations', 'count'),
    view_p95_ms: v('bb_profile_view_ms', 'p(95)'),
    view_med_ms: v('bb_profile_view_ms', 'med'),
    view_max_ms: v('bb_profile_view_ms', 'max'),
    target_p95_ms: plan.p95,
    request_p95_ms: v('http_req_duration', 'p(95)'),
    requests: v('http_reqs', 'count'),
    error_rate: v('bb_errors', 'rate'),
    refused_429_rate: v('bb_refused_429', 'rate'),
    server_errors_5xx: v('bb_5xx', 'count') || 0,
    failed_rate: v('http_req_failed', 'rate'),
    mb_received: m.data_received ? Math.round(m.data_received.values.count / 1048576 * 10) / 10 : null,
  };
  return { stdout: '\nQA-LOAD ' + JSON.stringify(line) + '\n' };
}
