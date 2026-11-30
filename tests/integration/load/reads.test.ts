import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, expect, it } from 'vitest';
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
const dir = mkdtempSync(join(tmpdir(), 'jd-load-'));

afterAll(async () => {
  // One at a time: the cleanup retries the stage's throttle, and parallel deletes trip it.
  for (const user of users) await user.delete();
  rmSync(dir, { recursive: true, force: true });
});

it('keeps the read routes within their thresholds', async () => {
  if (!stackName().startsWith('jobdeputy-dev-'))
    throw new Error('Load tests run on dev stacks only.');
  expect(USERS).toBeGreaterThan(0);
  expect(RATE).toBeGreaterThan(0);
  const outputs = await stackOutputs();
  for (let i = 0; i < USERS; i += 1) users.push(await createTestUser(outputs));

  const tokensFile = join(dir, 'tokens.json');
  const summaryFile = join(dir, 'summary.json');
  // Only the runner's temporary folder, deleted afterwards; tokens expire within the hour.
  writeFileSync(tokensFile, JSON.stringify(users.map((u) => u.accessToken)), { mode: 0o600 });
  const run = spawnSync('k6', ['run', '--quiet', '--summary-export', summaryFile, SCRIPT], {
    env: {
      ...process.env,
      API_URL: outputs.ApiUrl ?? '',
      TOKENS_FILE: tokensFile,
      RATE: String(RATE),
      DURATION,
    },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (run.error) throw new Error(`k6 did not start (is it installed?): ${run.error.message}`);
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
      failed: summary.metrics.http_req_failed?.value,
      p50: read?.['p(50)'],
      p95: read?.['p(95)'],
      max: read?.max,
    }),
  );
  // k6 exits 99 when a threshold fails.
  expect(run.status, run.stderr.slice(-2000)).toBe(0);
});
