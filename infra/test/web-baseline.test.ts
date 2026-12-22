import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// #650: a PR's browser tests run in parts, and the screenshot comment lists only what differs
// from main when every part compared with the same set of main's screenshots. Main can save a
// newer set while the parts start, so one job picks the set and every part is given that one.
const workflow = readFileSync(
  join(__dirname, '..', '..', '.github', 'workflows', 'web.yml'),
  'utf8',
);

/** A job's lines: from its name to the next job's. */
function job(name: string): string {
  const [, rest] = workflow.split(`\n  ${name}:\n`);
  if (rest === undefined) throw new Error(`No job ${name} in web.yml`);
  return rest.split(/\n {2}[a-z][a-z-]*:\n/)[0] ?? '';
}

describe('the screenshots of main a PR is compared with (#650)', () => {
  it('are picked once, before the parts start', () => {
    const lint = job('lint');
    expect(lint).toMatch(/baseline: \$\{\{ steps\.baseline\.outputs\.cache-matched-key \}\}/);
    expect(lint).toContain('restore-keys: ui-screenshots-main-');
    // Looked up only: the set is some 400 MB, and this job does not compare.
    expect(lint).toContain('lookup-only: true');
  });

  it('are the same for every part, never each part’s own newest', () => {
    const parts = job('browser-tests');
    expect(parts).toMatch(/needs: \[lint, /);
    expect(parts).toMatch(/key: \$\{\{ needs\.lint\.outputs\.baseline \}\}/);
    expect(parts).not.toContain('ui-screenshots-main-');
  });
});
