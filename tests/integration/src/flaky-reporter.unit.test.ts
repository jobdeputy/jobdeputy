import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestCase } from 'vitest/node';
import FlakyReporter, { BAIL, RETRY } from './flaky-reporter.js';

// #622: CI tries a failed integration test once more; one that needed it is named, not hidden.
const testCase = (name: string, state: 'passed' | 'failed', flaky: boolean) =>
  ({
    fullName: name,
    module: { relativeModuleId: 'src/crawls.test.ts' },
    result: () => ({ state }),
    diagnostic: () => ({ flaky, retryCount: flaky ? 1 : 0 }),
  }) as unknown as TestCase;

let dir: string;
let lines: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jd-flaky-'));
  lines = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the flaky-test reporter', () => {
  it('names a test that passed only on its second try: a warning and the run’s summary', () => {
    const summary = join(dir, 'summary.md');
    const reporter = new FlakyReporter((line) => lines.push(line), summary);
    reporter.onTestCaseResult(testCase('crawls > finishes', 'passed', true));
    reporter.onTestCaseResult(testCase('crawls > lists', 'passed', false));
    reporter.onTestRunEnd();
    expect(lines).toEqual([
      '::warning title=Flaky test::Passed only on its second try: src/crawls.test.ts > crawls > finishes',
    ]);
    const written = readFileSync(summary, 'utf8');
    expect(written).toContain('### Flaky tests');
    expect(written).toContain('- src/crawls.test.ts > crawls > finishes');
    expect(written).not.toContain('crawls > lists');
  });

  it('says nothing when every test passed first time, or failed both times', () => {
    const reporter = new FlakyReporter((line) => lines.push(line), join(dir, 'summary.md'));
    reporter.onTestCaseResult(testCase('crawls > lists', 'passed', false));
    reporter.onTestCaseResult(testCase('crawls > fails', 'failed', false));
    reporter.onTestRunEnd();
    expect(lines).toEqual([]);
    expect(() => readFileSync(join(dir, 'summary.md'))).toThrow();
  });

  it('warns without a summary file (outside GitHub Actions)', () => {
    const reporter = new FlakyReporter((line) => lines.push(line), undefined);
    reporter.onTestCaseResult(testCase('a::b', 'passed', true));
    reporter.onTestRunEnd();
    expect(lines).toEqual([
      '::warning title=Flaky test::Passed only on its second try: src/crawls.test.ts > a: b',
    ]);
  });
});

describe('which failures get a second try', () => {
  it('one more try for a failure that came at once', () => {
    expect(RETRY.count).toBe(1);
    for (const message of ['expected 502 to be 200', 'Upload start failed: 503', '']) {
      expect(RETRY.condition.test(message), message).toBe(true);
    }
  });

  it('none after a wait that ran out, which already took minutes', () => {
    for (const message of [
      'Timed out after 180000 ms: last seen {"status":"queued"}',
      'Test timed out in 600000ms.',
      'Hook timed out in 120000ms.',
      'expected the crawl to end\nTimed out after 300000 ms',
    ]) {
      expect(RETRY.condition.test(message), message).toBe(false);
    }
  });
});

describe('when a run stops early in CI', () => {
  it('after five failed tests, not at the first: one run shows what a change breaks', () => {
    expect(BAIL).toBe(5);
    const config = readFileSync(join(import.meta.dirname, '..', 'vitest.config.ts'), 'utf8');
    expect(config).toContain('bail: process.env.CI ? BAIL : 0');
  });
});
