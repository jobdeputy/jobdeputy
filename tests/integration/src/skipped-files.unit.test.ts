import { describe, expect, it } from 'vitest';
import { skippedFiles } from './skipped-files.js';

// #622: a PR's Integration run leaves its slowest files out by name (JD_SKIP).
const ROOT = new URL('..', import.meta.url).pathname;

describe('skippedFiles (JD_SKIP)', () => {
  it('leaves nothing out when unset or empty', () => {
    expect(skippedFiles(undefined, ROOT)).toEqual([]);
    expect(skippedFiles('', ROOT)).toEqual([]);
    expect(skippedFiles(' , ', ROOT)).toEqual([]);
  });

  it('names each file to leave out', () => {
    expect(skippedFiles('tailoring,grants, ping-jobs', ROOT)).toEqual([
      'src/tailoring.test.ts',
      'src/grants.test.ts',
      'src/ping-jobs.test.ts',
    ]);
  });

  it('fails on a name with no test file, so a renamed test is never skipped by a stale name', () => {
    expect(() => skippedFiles('tailoring,no-such-test', ROOT)).toThrow(/no-such-test/);
  });

  it('takes a plain name only: no path, no pattern', () => {
    for (const name of ['../src/grants', 'src/grants', '*', 'grants.test.ts', 'Grants']) {
      expect(() => skippedFiles(name, ROOT)).toThrow(/JD_SKIP/);
    }
  });
});
