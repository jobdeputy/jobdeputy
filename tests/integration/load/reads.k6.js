// #168: the read traffic most people make (Matches, Applications, Profile, past searches),
// spread over the test users, at a fixed arrival rate. Run by load/reads.test.ts, which makes the
// users and passes their tokens; never run against anything but a dev stack.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';

const API = __ENV.API_URL.replace(/\/$/, '');
const TOKENS = JSON.parse(open(__ENV.TOKENS_FILE));
const PATHS = ['/me/matches', '/me/applications', '/me/profile', '/me/crawls'];

export const options = {
  scenarios: {
    reads: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.RATE),
      timeUnit: '1s',
      duration: __ENV.DURATION,
      // Enough VUs for the rate at up to 2 s a request; fewer would drop iterations.
      preAllocatedVUs: 10,
      maxVUs: Math.max(50, 2 * Number(__ENV.RATE)),
    },
  },
  // Pass or fail: the gate #169 will use. Gateway throttling (429) counts as failure, so a run
  // above the stage's limit fails on purpose.
  thresholds: {
    'http_req_failed{kind:read}': ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<1000'],
    'checks{kind:read}': ['rate>0.99'],
    // Every planned request was sent: a run that could not keep up must not pass.
    dropped_iterations: ['count==0'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'max'],
};

// Warm-up, outside the measured scenario: each route once per user, so cold starts (a second or
// two each) don't decide the p95 of a short run.
export function setup() {
  for (const token of TOKENS) {
    for (const path of PATHS) {
      http.get(`${API}${path}`, {
        headers: { authorization: `Bearer ${token}` },
        tags: { kind: 'warmup', name: path },
      });
    }
  }
}

export default function () {
  // Across the whole test (not per VU): each route in turn, and each user through every route.
  const i = exec.scenario.iterationInTest;
  const path = PATHS[i % PATHS.length];
  const token = TOKENS[Math.floor(i / PATHS.length) % TOKENS.length];
  const res = http.get(`${API}${path}`, {
    headers: { authorization: `Bearer ${token}` },
    tags: { kind: 'read', name: path },
  });
  check(res, { 'answered 200': (r) => r.status === 200 });
}
