import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
import { durationMinutes, LOAD_LIMITS } from '../src/load-limits.js';
import { createTestUser, stackName, stackOutputs, type TestUser } from '../src/stack.js';

/**
 * #168: a load test of the read routes. Makes JD_LOAD_USERS test users (the integration tests'
 * own kind: confirmed, in the test group, deleted through DELETE /me afterwards), runs k6 at
 * JD_LOAD_RATE requests a second for JD_LOAD_DURATION, and passes only if k6's thresholds hold.
 * Dev stacks only. At a dev stage's limit (5 a second) it is a smoke test; see docs/testing.md.
 */
const USERS = Number(process.env.JD_LOAD_USERS ?? 3);
const RATE = Number(process.env.JD_LOAD_RATE ?? 3);
const DURATION = process.env.JD_LOAD_DURATION ?? '60s';
const SCRIPT = fileURLToPath(new URL('./reads.k6.js', import.meta.url));

const users: TestUser[] = [];
let running: ChildProcess | undefined;
const dir = mkdtempSync(join(tmpdir(), 'jd-load-'));

afterAll(
  async () => {
    // A k6 still running (a timeout, Ctrl-C) stops before its users go.
    running?.kill('SIGINT');
    // Every user, even when one fails; one at a time, as parallel deletes trip the stage's throttle.
    const errors: unknown[] = [];
    for (const user of users) {
      try {
        await user.delete();
      } catch (error) {
        errors.push(error);
      }
    }
    rmSync(dir, { recursive: true, force: true });
    if (errors.length > 0)
      throw new AggregateError(errors, `${errors.length} test users not deleted`);
  },
  60_000 + LOAD_LIMITS.maxUsers * 30_000,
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

it('keeps the read routes within their thresholds', async () => {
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
  const outputs = await stackOutputs();
  const api = outputs.ApiUrl;
  if (!api) throw new Error(`${stackName()} has no ApiUrl output.`);
  for (let i = 0; i < USERS; i += 1) users.push(await createTestUser(outputs));

  const tokensFile = join(dir, 'tokens.json');
  const summaryFile = join(dir, 'summary.json');
  // Only the runner's temporary folder, deleted afterwards; the tokens expire within the hour,
  // longer than the longest run.
  writeFileSync(tokensFile, JSON.stringify(users.map((u) => u.accessToken)), { mode: 0o600 });
  const run = await k6(['run', '--quiet', '--summary-export', summaryFile, SCRIPT], {
    API_URL: api,
    TOKENS_FILE: tokensFile,
    RATE: String(RATE),
    DURATION,
  });
  // k6 exits 99 when a threshold fails (a summary was written); anything else is its own error.
  if (!existsSync(summaryFile)) throw new Error(`k6 failed (exit ${run.code}): ${run.stderr}`);
  const summary = JSON.parse(readFileSync(summaryFile, 'utf8')) as {
    metrics: Record<string, Record<string, number>>;
  };
  const read = summary.metrics['http_req_duration{kind:read}'] ?? summary.metrics.http_req_duration;
  console.log(
    JSON.stringify({
      rate: RATE,
      duration: DURATION,
      users: USERS,
      requests: summary.metrics.http_reqs?.count,
      failed: (summary.metrics['http_req_failed{kind:read}'] ?? summary.metrics.http_req_failed)
        ?.value,
      p50: read?.['p(50)'],
      p95: read?.['p(95)'],
      max: read?.max,
      dropped: summary.metrics.dropped_iterations?.count ?? 0,
      // New test users have no data, so these are the routes' floor, not real accounts' latency.
      accounts: 'empty',
    }),
  );
  // The summary marks each threshold true when it was crossed: name them in the failure.
  const crossed = Object.entries(summary.metrics).flatMap(([metric, values]) =>
    Object.entries((values as { thresholds?: Record<string, boolean> }).thresholds ?? {})
      .filter(([, failed]) => failed)
      .map(([threshold]) => `${metric} ${threshold}`),
  );
  expect(run.code, `thresholds crossed: ${crossed.join('; ') || 'none'}\n${run.stderr}`).toBe(0);
});
