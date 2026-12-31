import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(import.meta.dirname, '..', '..', 'scripts', 'merge-coverage.mjs');
// biome-ignore lint/suspicious/noExplicitAny: a plain .mjs script, without types.
const { coverageFiles, isMeasured, mergeCoverage }: any = await import(SCRIPT);

// CI's one coverage report for every workspace (scripts/merge-coverage.mjs, in place of nyc).
describe('merge-coverage', () => {
  let root = '';
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'jd-coverage-'));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const at = { start: { line: 1, column: 0 }, end: { line: 1, column: 9 } };
  /** One workspace's report: each file with one statement, run `hits` times. */
  const wrote = (folder: string, files: Record<string, number>) => {
    const report = join(root, folder, 'coverage', 'coverage-final.json');
    mkdirSync(dirname(report), { recursive: true });
    const entries = Object.entries(files).map(([name, hits]) => {
      const path = join(root, name);
      const none = { fnMap: {}, branchMap: {}, f: {}, b: {} };
      return [path, { path, statementMap: { 0: at }, s: { 0: hits }, ...none }];
    });
    writeFileSync(report, JSON.stringify(Object.fromEntries(entries)));
  };

  it('adds the workspaces together, and counts a file two of them ran once', () => {
    wrote('apps/api', { 'apps/api/src/a.ts': 1, 'packages/shared/src/b.ts': 0 });
    wrote('packages/shared', {
      'packages/shared/src/b.ts': 2,
      'packages/shared/src/c.ts': 0,
      'packages/shared/test/helper.ts': 1,
    });
    wrote('apps/api/node_modules/other', { 'other.ts': 1 });
    expect(coverageFiles(root)).toHaveLength(2);
    expect(mergeCoverage(root, join(root, 'report'))).toBe(2);
    const xml = readFileSync(join(root, 'report', 'cobertura-coverage.xml'), 'utf8');
    expect(xml).toContain('lines-valid="3" lines-covered="2"');
    expect(xml).not.toContain('helper.ts');
  });

  it('fails when there is no coverage, rather than reporting none', () => {
    expect(() => mergeCoverage(root, join(root, 'report'))).toThrow('No coverage-final.json');
  });

  it('measures code, not data, types or tests', () => {
    expect(['apps/web/src/a.tsx', 'scripts/b.mjs'].every(isMeasured)).toBe(true);
    const left = ['a.json', 'a.d.ts', 'packages/x/test/a.ts', 'test/a.ts', 'src/a.test.ts'];
    expect(left.some(isMeasured)).toBe(false);
  });
});
