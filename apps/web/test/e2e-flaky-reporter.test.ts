// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestCase, TestResult } from '@playwright/test/reporter';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import FlakyReporter from '../e2e/flaky-reporter.ts';

// #622: CI tries a failed browser test once more; one that needed it is named, not hidden.
const test = (...path: string[]) => ({ titlePath: () => ['', ...path] }) as unknown as TestCase;
const result = (status: TestResult['status'], retry: number) => ({ status, retry }) as TestResult;

let dir: string;
let lines: string[];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jd-e2e-flaky-'));
  lines = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const reporter = (summaryFile?: string) =>
  new FlakyReporter({
    flakyFile: join(dir, 'results', 'flaky.txt'),
    summaryFile,
    write: (line) => lines.push(line),
  });

describe('the browser tests’ flaky reporter', () => {
  it('names a test that passed only on its second try: warning, summary, and the marker file', () => {
    const summary = join(dir, 'summary.md');
    const r = reporter(summary);
    const flaky = test('iphone', 'landing.spec.ts', 'the hero fits');
    r.onTestEnd(flaky, result('failed', 0));
    r.onTestEnd(flaky, result('passed', 1));
    r.onTestEnd(test('iphone', 'landing.spec.ts', 'the footer links'), result('passed', 0));
    r.onEnd();
    expect(lines).toEqual([
      '::warning title=Flaky test::Passed only on its second try: iphone > landing.spec.ts > the hero fits',
    ]);
    expect(readFileSync(join(dir, 'results', 'flaky.txt'), 'utf8')).toBe(
      '- iphone > landing.spec.ts > the hero fits\n',
    );
    const written = readFileSync(summary, 'utf8');
    expect(written).toContain('### Flaky tests');
    expect(written).toContain('- iphone > landing.spec.ts > the hero fits');
    expect(written).not.toContain('the footer links');
  });

  it('writes nothing when every test passed first time or failed both times', () => {
    const r = reporter(join(dir, 'summary.md'));
    r.onTestEnd(test('iphone', 'a.spec.ts', 'passes'), result('passed', 0));
    const failing = test('iphone', 'a.spec.ts', 'fails');
    r.onTestEnd(failing, result('failed', 0));
    r.onTestEnd(failing, result('failed', 1));
    r.onTestEnd(test('iphone', 'a.spec.ts', 'skipped'), result('skipped', 0));
    r.onEnd();
    expect(lines).toEqual([]);
    expect(() => readFileSync(join(dir, 'results', 'flaky.txt'))).toThrow();
    expect(() => readFileSync(join(dir, 'summary.md'))).toThrow();
  });

  it('lists each flaky test once, in order, and keeps a title’s "::" out of the command', () => {
    const r = reporter(undefined);
    r.onTestEnd(test('pixel', 'b.spec.ts', 'z::last'), result('passed', 1));
    r.onTestEnd(test('desktop-chrome', 'a.spec.ts', 'first'), result('passed', 1));
    r.onTestEnd(test('desktop-chrome', 'a.spec.ts', 'first'), result('passed', 1));
    r.onEnd();
    expect(lines).toEqual([
      '::warning title=Flaky test::Passed only on its second try: desktop-chrome > a.spec.ts > first',
      '::warning title=Flaky test::Passed only on its second try: pixel > b.spec.ts > z: last',
    ]);
  });
});
