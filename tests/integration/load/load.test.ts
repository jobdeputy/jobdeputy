import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { ensureFixedAccount, type FixedAccount, fixedAccount } from '../src/fixed-accounts.js';
import { durationMinutes, LOAD_LIMITS, LOAD_ROLES, mcpPerMinuteLimit } from '../src/load-limits.js';
import { stackName, stackOutputs } from '../src/stack.js';
import { type SeededUser, seedUser } from './seed.js';

/**
 * #168: a load test of what seeded accounts do most. Signs in JD_LOAD_USERS of the stack's fixed
 * accounts (at most 3: no new logins, #232), wipes them, and gives each a realistic account
 * (load/seed.ts: a list run of the test site with no AI, applications, an assistant's grant).
 * Then k6 sends the web and extension reads at JD_LOAD_RATE requests a second and an assistant's
 * MCP reads at JD_LOAD_MCP_PER_MINUTE calls a minute, for JD_LOAD_DURATION, and the test passes
 * only if k6's thresholds hold. The accounts are wiped again afterwards. Dev stacks only. At a dev
 * stage's limit (5 a second) it is a smoke test; on a personal stack deployed with
 * `-c throttle=prod` it measures prod's limits (docs/runbooks/load-test.md).
 */
const USERS = Number(process.env.JD_LOAD_USERS ?? 3);
const RATE = Number(process.env.JD_LOAD_RATE ?? 3);
const MCP_PER_MINUTE = Number(process.env.JD_LOAD_MCP_PER_MINUTE ?? 0);
const DURATION = process.env.JD_LOAD_DURATION ?? '60s';
const SCRIPT = fileURLToPath(new URL('./mix.k6.js', import.meta.url));
const users: FixedAccount[] = [];
let running: ChildProcess | undefined;
const dir = mkdtempSync(join(tmpdir(), 'jd-load-'));

afterAll(
  async () => {
    // A k6 still running (a timeout, Ctrl-C) stops before its users go.
    running?.kill('SIGINT');
    // The fixed accounts stay (they are never deleted); their data goes, every one even when one
    // fails. Signed in again first: the run may have outlasted the first token.
    const errors: unknown[] = [];
    for (const user of users) {
      try {
        await user.signIn();
        await user.reset();
      } catch (error) {
        errors.push(error);
      }
    }
    rmSync(dir, { recursive: true, force: true });
    if (errors.length > 0)
      throw new AggregateError(errors, `${errors.length} fixed accounts not wiped`);
  },
  60_000 + LOAD_LIMITS.maxUsers * 120_000,
);

/** Runs k6 without blocking the test runner; keeps only the end of its error output. */
function k6(
  args: string[],
  env: Record<string, string>,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn('k6', args, {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    running = child;
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });
    child.on('error', (error) => reject(new Error(`k6 could not run: ${error.message}`)));
    child.on('close', (code) => {
      running = undefined;
      resolve({ code: code ?? -1, stderr });
    });
  });
}

it('keeps seeded accounts’ reads and an assistant’s calls within their thresholds', async () => {
  if (!stackName().startsWith('jobdeputy-dev-'))
    throw new Error('Load tests run on dev stacks only.');
  const minutes = durationMinutes(DURATION);
  if (minutes === undefined || minutes > LOAD_LIMITS.maxMinutes) {
    throw new Error(`JD_LOAD_DURATION must be like 60s or 5m, at most ${LOAD_LIMITS.maxMinutes}m.`);
  }
  for (const [name, value, max] of [
    ['JD_LOAD_USERS', USERS, LOAD_LIMITS.maxUsers],
    ['JD_LOAD_RATE', RATE, LOAD_LIMITS.maxRate],
  ] as const) {
    if (!Number.isInteger(value) || value < 1 || value > max) {
      throw new Error(`${name} must be a whole number from 1 to ${max}.`);
    }
  }
  // Each user's grant allows 20 calls a minute: the MCP rate stays under that, spread over them.
  const mcpMax = mcpPerMinuteLimit(USERS);
  if (!Number.isInteger(MCP_PER_MINUTE) || MCP_PER_MINUTE < 0 || MCP_PER_MINUTE > mcpMax) {
    throw new Error(
      `JD_LOAD_MCP_PER_MINUTE must be a whole number from 0 to ${mcpMax} for ${USERS} users.`,
    );
  }
  const outputs = await stackOutputs();
  const api = outputs.ApiUrl;
  const testSite = outputs.TestSiteUrl;
  if (!api || !testSite) throw new Error(`${stackName()} has no ApiUrl or TestSiteUrl output.`);
  // Made once in the stack's pool if missing (as the integration suite's global setup does), then
  // reused by every later run: never more than these 3 logins.
  for (const role of LOAD_ROLES.slice(0, USERS)) {
    await ensureFixedAccount(outputs, role);
    users.push(await fixedAccount(outputs, role));
  }
  const seedStart = Date.now();
  await Promise.all(users.map((u) => u.reset()));
  const seeded: SeededUser[] = await Promise.all(
    users.map((u) => seedUser(api, testSite, u.accessToken)),
  );
  const seedSeconds = Math.round((Date.now() - seedStart) / 1000);

  const usersFile = join(dir, 'users.json');
  const summaryFile = join(dir, 'summary.json');
  // Only the runner's temporary folder, deleted afterwards; the tokens expire within the hour,
  // longer than seeding and the longest run together.
  writeFileSync(usersFile, JSON.stringify(seeded), { mode: 0o600 });
  const run = await k6(['run', '--quiet', '--summary-export', summaryFile, SCRIPT], {
    API_URL: api,
    USERS_FILE: usersFile,
    RATE: String(RATE),
    MCP_PER_MINUTE: String(MCP_PER_MINUTE),
    DURATION,
  });
  // k6 exits 99 when a threshold fails (a summary was written); anything else is its own error.
  if (!existsSync(summaryFile)) throw new Error(`k6 failed (exit ${run.code}): ${run.stderr}`);
  const summary = JSON.parse(readFileSync(summaryFile, 'utf8')) as {
    metrics: Record<string, Record<string, number>>;
  };
  const m = summary.metrics;
  const stats = (metric: Record<string, number> | undefined) =>
    metric && {
      p50: Math.round(metric['p(50)'] ?? 0),
      p95: Math.round(metric['p(95)'] ?? 0),
      p99: Math.round(metric['p(99)'] ?? 0),
      max: Math.round(metric.max ?? 0),
    };
  const byName = Object.fromEntries(
    Object.entries(m)
      .filter(([key]) => key.startsWith('http_req_duration{name:'))
      .map(([key, value]) => [key.slice('http_req_duration{name:'.length, -1), stats(value)]),
  );
  const report = JSON.stringify(
    {
      rate: RATE,
      mcpPerMinute: MCP_PER_MINUTE,
      duration: DURATION,
      users: USERS,
      seedSeconds,
      matchesPerUser: Math.round(seeded.reduce((n, u) => n + u.jobIds.length, 0) / seeded.length),
      requests: m.http_reqs?.count,
      dropped: m.dropped_iterations?.count ?? 0,
      serverErrors: m.server_errors?.count ?? 0,
      web: {
        failed: m['http_req_failed{kind:web}']?.value,
        ...stats(m['http_req_duration{kind:web}']),
      },
      mcp: MCP_PER_MINUTE
        ? {
            failed: m['http_req_failed{kind:mcp}']?.value,
            ...stats(m['http_req_duration{kind:mcp}']),
          }
        : undefined,
      byName,
    },
    null,
    1,
  );
  // Vitest keeps a passing test's console to itself: the report also goes to a file when asked
  // (the workflow prints it into the run's summary).
  console.log(report);
  if (process.env.JD_LOAD_REPORT) writeFileSync(process.env.JD_LOAD_REPORT, `${report}\n`);
  // The summary marks each threshold true when it was crossed: name them in the failure.
  const crossed = Object.entries(summary.metrics).flatMap(([metric, values]) =>
    Object.entries((values as { thresholds?: Record<string, boolean> }).thresholds ?? {})
      .filter(([, failed]) => failed)
      .map(([threshold]) => `${metric} ${threshold}`),
  );
  expect(run.code, `thresholds crossed: ${crossed.join('; ') || 'none'}\n${run.stderr}`).toBe(0);
});
