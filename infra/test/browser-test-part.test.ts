import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// #622: the Web workflow deals the browser tests out to its parts one by one
// (scripts/browser-test-part.mjs), so each part gets its share of the slow ones. Playwright's
// own --shard gave each part tests in a row, and the slow ones come in a row.
const ROOT = join(__dirname, '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'browser-test-part.mjs');
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const part: any = await import(SCRIPT);

/** Playwright's list for `quick` quick tests, then `slow` screenshot tests, on each device. */
function listing(devices: string[], quick: number, slow: number): string {
  const lines = ['Listing tests:'];
  for (const device of devices) {
    for (let n = 1; n <= quick; n++) {
      lines.push(`  [${device}] › auth.spec.ts:${n}:1 › signs in, case ${n}`);
    }
    for (let n = 1; n <= slow; n++) {
      lines.push(`  [${device}] › screenshots.spec.ts:11:3 › screenshot: screen-${n}`);
    }
  }
  lines.push(`Total: ${devices.length * (quick + slow)} tests in 2 files`, '');
  return lines.join('\n');
}

const DEVICES = ['desktop-chrome', 'ipad', 'iphone', 'small-phone'];

describe('reading Playwright’s list', () => {
  it('takes each test’s line as Playwright’s --test-list reads it back', () => {
    const tests = part.parseList(listing(['iphone'], 1, 1));
    expect(tests).toEqual([
      '[iphone] › auth.spec.ts:1:1 › signs in, case 1',
      '[iphone] › screenshots.spec.ts:11:3 › screenshot: screen-1',
    ]);
  });

  it('refuses output that is not a list (a failed command, an error page)', () => {
    expect(() => part.parseList('Error: Cannot find module\n')).toThrow(/Total/);
    expect(() => part.parseList('')).toThrow(/Total/);
  });

  it('refuses a list it read fewer tests from than Playwright counted (a changed format)', () => {
    const text = 'Listing tests:\n  iphone > a.spec.ts > one\nTotal: 1 test in 1 file\n';
    expect(() => part.parseList(text)).toThrow(/Read 0 tests, but Playwright listed 1/);
  });
});

describe('dealing the tests out', () => {
  const tests = part.parseList(listing(DEVICES, 60, 86));

  it.each([5, 8, 10, 16])('gives every test to exactly one of %i parts', (parts) => {
    const dealt = Array.from({ length: parts }, (_, i) => part.partOf(tests, i + 1, parts));
    expect(dealt.flat().sort()).toEqual([...tests].sort());
    expect(new Set(dealt.flat()).size).toBe(tests.length);
    const sizes = dealt.map((each) => each.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });

  it.each([5, 8, 10, 16])('gives each of %i parts its share of the slow tests', (parts) => {
    const slow = Array.from(
      { length: parts },
      (_, i) =>
        part.partOf(tests, i + 1, parts).filter((test: string) => test.includes('screenshot:'))
          .length,
    );
    // 344 slow tests: 43 a part of 8. In a row (--shard) some parts had none and some only them.
    expect(Math.max(...slow) - Math.min(...slow)).toBeLessThanOrEqual(DEVICES.length);
    expect(Math.min(...slow)).toBeGreaterThan(0);
  });

  it('is the same deal every time (each part works it out for itself)', () => {
    expect(part.partOf(tests, 3, 8)).toEqual(part.partOf([...tests], 3, 8));
  });

  it('refuses a part that does not exist, and a part with nothing to run', () => {
    for (const [n, of] of [
      [0, 8],
      [9, 8],
      [1, 0],
      [1.5, 8],
    ]) {
      expect(() => part.partOf(tests, n, of), `${n}/${of}`).toThrow(/No part/);
    }
    expect(() => part.partOf(tests.slice(0, 3), 4, 8)).toThrow(/has no tests/);
  });
});

describe('checking Playwright found the part’s tests', () => {
  const all = listing(['iphone'], 4, 4);
  const mine = part.partOf(part.parseList(all), 1, 2).join('\n');

  it('passes when Playwright lists every test of the part', () => {
    const found = `Listing tests:\n${mine
      .split('\n')
      .map((line: string) => `  ${line}`)
      .join('\n')}\nTotal: 4 tests in 2 files\n`;
    expect(part.checkPart(found, `${mine}\n`)).toBe(4);
  });

  it('fails when Playwright found fewer: a title with › in it matches nothing in a list', () => {
    // Playwright reads a line back by splitting it at each ›, so "Matches › opens the pane" as
    // one title is looked for as a suite "Matches" with a test "opens the pane", and not found.
    const withSign = `${mine}\n[iphone] › x.spec.ts:5:1 › Matches › opens the pane\n`;
    const found = `Listing tests:\n${mine
      .split('\n')
      .map((line: string) => `  ${line}`)
      .join('\n')}\nTotal: 4 tests in 2 files\n`;
    expect(() => part.checkPart(found, withSign)).toThrow(
      /has 5 tests, but Playwright found 4 of them/,
    );
  });

  it('fails when the second listing is not a list at all', () => {
    expect(() => part.checkPart('Error: No tests found\n', mine)).toThrow(/Total/);
  });
});

describe('as the workflow runs it', () => {
  const run = (args: string[], input: string) =>
    spawnSync('node', [SCRIPT, ...args], { input, encoding: 'utf8' });

  it('prints the part’s tests, one a line', () => {
    const out = execFileSync('node', [SCRIPT, '2', '4'], {
      input: listing(['iphone'], 4, 4),
      encoding: 'utf8',
    });
    expect(out.trim().split('\n')).toEqual([
      '[iphone] › auth.spec.ts:2:1 › signs in, case 2',
      '[iphone] › screenshots.spec.ts:11:3 › screenshot: screen-2',
    ]);
  });

  it('fails, with nothing on stdout, when the list could not be made', () => {
    const result = run(['1', '8'], 'Error: Cannot find module\n');
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/Total/);
  });

  it('fails on arguments that are not a part and a count', () => {
    expect(run(['one', '8'], listing(['iphone'], 4, 4)).status).toBe(2);
    expect(run([], listing(['iphone'], 4, 4)).status).toBe(2);
  });

  it('is what the Web workflow’s parts run, with the list made under the same filter', () => {
    const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
    const job = web.slice(web.indexOf('\n  browser-tests:\n'), web.indexOf('\n  looks:\n'));
    expect(job).toContain('playwright test --list --grep-invert "$invert"');
    expect(job).toContain('node scripts/browser-test-part.mjs "$SHARD" "$TOTAL"');
    expect(job).toContain('test:e2e --test-list="$list" --grep-invert "$invert"');
    // And between the two, the check that Playwright finds every test of the part.
    const check = job.indexOf('node scripts/browser-test-part.mjs check "$list"');
    expect(check).toBeGreaterThan(
      job.indexOf('node scripts/browser-test-part.mjs "$SHARD" "$TOTAL"'),
    );
    expect(check).toBeLessThan(job.indexOf('test:e2e --test-list="$list"'));
    expect(job).not.toContain('--shard=');
  });

  it('runs in 5 parts on a pull request and 10 on main, which fit beside each other (#648)', () => {
    const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
    const totals = web.match(/devices="pr"; total=(\d+); else devices="all"; total=(\d+); fi/);
    const [pr, main] = [Number(totals?.[1]), Number(totals?.[2])];
    expect([pr, main]).toEqual([5, 10]);
    // The organisation runs 20 jobs at once. Measured on 2026-12-21, with 8 and 16 parts, the
    // places were all taken 40% of the time and a PR waited 8 minutes of its 18 for a runner.
    // main's parts and two PRs' leave none over; more parts than this bring the waiting back.
    expect(main + 2 * pr).toBeLessThanOrEqual(20);
    // main runs about twice a PR's tests, so twice the parts end at about the same time.
    expect(main).toBe(2 * pr);
  });
});

// "Last run's failures first" is skipped on every push to main and on a PR's first push. GitHub
// then skips every job below it that has no status check of its own in its `if`, however its
// own needs ended: "Keep main's screenshots" never ran after 2026-12-06 for that reason, and
// PRs were compared with screenshots two weeks old.
describe('jobs below one that is often skipped (web.yml)', () => {
  const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
  const jobs = web
    .slice(web.indexOf('\njobs:\n'))
    .split(/\n {2}(?=[a-z-]+:\n)/)
    .slice(1);
  const named = (name: string) => jobs.find((job) => job.startsWith(`${name}:\n`)) ?? '';
  /** The job's own `if:`, with a folded one's lines joined. */
  const condition = (job: string) =>
    job.match(/\n {4}if: (>-\n(?: {6}.*\n)+|.*\n)/)?.[1]?.replace(/\s+/g, ' ') ?? '';

  it('finds the jobs', () => {
    expect(named('last-failed')).toContain("github.event_name == 'pull_request'");
    expect(named('browser-tests')).toContain('needs: [lint, last-failed]');
  });

  it('each say for themselves when they run', () => {
    const below = jobs.filter((job) => /\n {4}needs: .*\b(browser-tests|last-failed)\b/.test(job));
    expect(below.map((job) => job.split(':')[0]).sort()).toEqual(
      ['baseline', 'browser-tests', 'gate', 'release-hold', 'screenshots'].sort(),
    );
    for (const job of below) {
      expect(condition(job), job.split(':')[0]).toMatch(/always\(\)|!cancelled\(\)/);
    }
  });

  it('main’s screenshots are kept after a run whose every part passed, and only then', () => {
    const keep = condition(named('baseline'));
    expect(keep).toContain("github.event_name == 'push'");
    expect(keep).toContain("needs.browser-tests.result == 'success'");
  });
});

describe('the time a part has', () => {
  it('is a third more than the slowest took, so a slow runner is not cut off', () => {
    const web = readFileSync(join(ROOT, '.github', 'workflows', 'web.yml'), 'utf8');
    const part = web.split(/\n {2}(?=[\w-]+:\n)/).find((job) => job.startsWith('browser-tests:'));
    const limit = Number(part?.match(/^ {4}timeout-minutes: (\d+)$/m)?.[1]);
    // Measured on main, 2026-12-28 to 30: 28 or 29 minutes.
    expect(limit).toBeGreaterThanOrEqual(Math.ceil((29 * 4) / 3));
  });
});
