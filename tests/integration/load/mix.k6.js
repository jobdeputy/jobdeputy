// #168: the traffic seeded accounts make, at fixed arrival rates, spread over the test users:
// - web: the web app's reads (Matches, Applications, one job, Profile, past searches, connected
//   assistants) and the extension's (documents, applicant answers, saved questions);
// - mcp: an assistant's read tools through POST /mcp, under the `test` assistant's grant.
// Run by load/load.test.ts, which signs in, wipes and seeds the fixed accounts and passes their
// tokens and job IDs;
// never run against anything but a dev stack.
import { check } from 'k6';
import exec from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const API = __ENV.API_URL.replace(/\/$/, '');
const USERS = JSON.parse(open(__ENV.USERS_FILE));
const RATE = Number(__ENV.RATE);
const MCP_PER_MINUTE = Number(__ENV.MCP_PER_MINUTE);

// `job` is one of the user's own jobs (its own route: GET /me/jobs/:jobId).
const WEB = [
  '/me/matches',
  '/me/jobs?limit=50',
  '/me/applications',
  'job',
  '/me/profile',
  '/me/crawls',
  '/me/grants',
  '/me/documents',
  '/me/applicant',
  '/me/questions',
];
const TOOLS = ['list_matches', 'list_applications', 'get_profile', 'get_overview'];

/** Any 5xx: none is allowed (a gateway 429 is a failed request, counted below, not one of these). */
const serverErrors = new Counter('server_errors');

const scenarios = {
  web: {
    executor: 'constant-arrival-rate',
    exec: 'web',
    rate: RATE,
    timeUnit: '1s',
    duration: __ENV.DURATION,
    preAllocatedVUs: Math.max(10, RATE),
    maxVUs: Math.max(50, 4 * RATE),
  },
};
if (MCP_PER_MINUTE > 0) {
  scenarios.mcp = {
    executor: 'constant-arrival-rate',
    exec: 'mcp',
    rate: MCP_PER_MINUTE,
    timeUnit: '1m',
    duration: __ENV.DURATION,
    preAllocatedVUs: 5,
    maxVUs: 20,
  };
}

// Pass or fail: the gate #169 can use. Per kind: under 1% failed (a 429 counts), p95 under 1 s,
// p99 under 2 s, and no 5xx at all. Each route and tool gets a loose threshold too, only so the
// summary keeps its own p50/p95/p99.
const thresholds = {
  server_errors: ['count==0'],
  dropped_iterations: ['count==0'],
};
for (const kind of ['web', ...(MCP_PER_MINUTE > 0 ? ['mcp'] : [])]) {
  thresholds[`http_req_failed{kind:${kind}}`] = ['rate<0.01'];
  thresholds[`http_req_duration{kind:${kind}}`] = ['p(95)<1000', 'p(99)<2000'];
  thresholds[`checks{kind:${kind}}`] = ['rate>0.99'];
}
for (const name of [...WEB.map(routeName), ...(MCP_PER_MINUTE > 0 ? TOOLS : [])]) {
  thresholds[`http_req_duration{name:${name}}`] = ['max>=0'];
}

export const options = {
  scenarios,
  thresholds,
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max'],
};

function routeName(path) {
  return path === 'job' ? '/me/jobs/:jobId' : path.split('?')[0];
}

function auth(token) {
  return { authorization: `Bearer ${token}` };
}

function mcpCall(user, tool, tags) {
  return http.post(
    `${API}/mcp`,
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: tool, arguments: {} },
    }),
    {
      headers: {
        ...auth(user.token),
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      tags,
    },
  );
}

// Warm-up, outside the measured scenarios: each route and tool once per user, so cold starts
// (a second or two each) don't decide the p95 of a short run.
export function setup() {
  for (const user of USERS) {
    for (const path of WEB) {
      const url = path === 'job' ? `/me/jobs/${user.jobIds[0]}` : path;
      http.get(`${API}${url}`, { headers: auth(user.token), tags: { kind: 'warmup' } });
    }
    if (MCP_PER_MINUTE > 0) for (const tool of TOOLS) mcpCall(user, tool, { kind: 'warmup' });
  }
}

function counted(res) {
  if (res.status >= 500) serverErrors.add(1);
}

export function web() {
  // Across the whole scenario: each route in turn, and each user through every route.
  const i = exec.scenario.iterationInTest;
  const path = WEB[i % WEB.length];
  const user = USERS[Math.floor(i / WEB.length) % USERS.length];
  const url =
    path === 'job'
      ? `/me/jobs/${user.jobIds[Math.floor(i / WEB.length / USERS.length) % user.jobIds.length]}`
      : path;
  const res = http.get(`${API}${url}`, {
    headers: auth(user.token),
    tags: { kind: 'web', name: routeName(path) },
  });
  counted(res);
  check(res, { 'answered 200': (r) => r.status === 200 }, { kind: 'web' });
}

export function mcp() {
  const i = exec.scenario.iterationInTest;
  const tool = TOOLS[i % TOOLS.length];
  const user = USERS[Math.floor(i / TOOLS.length) % USERS.length];
  const res = mcpCall(user, tool, { kind: 'mcp', name: tool });
  counted(res);
  check(
    res,
    {
      // A tool error (rate_limited, consent_required…) is a failure here: the grant allows all.
      'answered with a result': (r) => {
        if (r.status !== 200) return false;
        try {
          return r.json('result.isError') !== true;
        } catch {
          return false;
        }
      },
    },
    { kind: 'mcp' },
  );
}
