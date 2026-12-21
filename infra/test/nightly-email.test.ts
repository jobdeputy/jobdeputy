import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The nightly email is the only notice of a failed night (and, since #622, of a secret found in
// the whole-history scan). SNS refuses a subject of 100 characters or more, and the subject used
// to carry every part's verdict: no failed night's email was sent (2026-12-17 and 18). This runs
// the workflow's own step with a stand-in `aws` and reads what it would publish.
const workflow = readFileSync(
  join(__dirname, '..', '..', '.github', 'workflows', 'nightly.yml'),
  'utf8',
);

/** The `run:` script of the step named `name`, as bash would get it. */
function script(name: string): string {
  const step = workflow.slice(workflow.indexOf(`- name: ${name}\n`));
  const lines = step.slice(step.indexOf('        run: |\n')).split('\n').slice(1);
  const end = lines.findIndex((line) => line.trim() !== '' && !line.startsWith('          '));
  return (end === -1 ? lines : lines.slice(0, end)).map((line) => line.slice(10)).join('\n');
}

const PARTS = ['INTEGRATION', 'MODEL', 'AUDIT', 'BOARDS', 'SECRETS'] as const;
const NAMES = ['integration', 'model check', 'audit', 'real boards', 'secret scan'];

describe('the nightly email (nightly.yml, "Email the alert list")', () => {
  let dir: string;
  let step: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'nightly-email-'));
    // A stand-in `aws`: writes the subject and the message it was given, one file each.
    writeFileSync(
      join(dir, 'aws'),
      `#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  case "$1" in
    --subject) printf '%s' "$2" > "$OUT/subject"; shift ;;
    --message) printf '%s' "$2" > "$OUT/message"; shift ;;
  esac
  shift
done
`,
    );
    chmodSync(join(dir, 'aws'), 0o755);
    step = join(dir, 'step.sh');
    writeFileSync(step, script('Email the alert list'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function email(results: string[]) {
    const env: Record<string, string> = {
      PATH: `${dir}:${process.env.PATH}`,
      OUT: dir,
      JD_ACCOUNT_DEV_IAD: '000000000000',
      RUN_URL: 'https://github.com/jobdeputy/jobdeputy/actions/runs/1',
    };
    PARTS.forEach((part, i) => {
      env[part] = results[i] ?? 'success';
    });
    // As Actions runs a step: bash -e.
    execFileSync('bash', ['-e', step], { env });
    return {
      subject: readFileSync(join(dir, 'subject'), 'utf8'),
      message: readFileSync(join(dir, 'message'), 'utf8'),
    };
  }

  it('finds the step', () => {
    expect(script('Email the alert list')).toContain('aws sns publish');
  });

  it('says PASSED when every part passed', () => {
    expect(email([]).subject).toBe('JobDeputy nightly PASSED (dev-iad)');
  });

  it('names the part that failed, and only that', () => {
    const { subject, message } = email(['success', 'success', 'success', 'success', 'failure']);
    expect(subject).toBe('JobDeputy nightly FAILED: secret scan (dev-iad)');
    expect(message).toContain('Secret scan (whole history): FAILED');
    expect(message).toContain('Integration tests: PASSED');
    expect(message).toContain('Nightly secret scan failed');
  });

  it('keeps the subject under SNS’s 100 characters for every mix of results', () => {
    const results = ['success', 'failure', 'cancelled', 'skipped'];
    let longest = '';
    // Each part passing or failing (32 mixes), then every part with each other result.
    const mixes: string[][] = [];
    for (let bits = 0; bits < 2 ** PARTS.length; bits++) {
      mixes.push(PARTS.map((_, i) => (bits & (1 << i) ? 'failure' : 'success')));
    }
    for (const result of results) mixes.push(PARTS.map(() => result));
    for (const mix of mixes) {
      const { subject } = email(mix);
      expect(subject.length, subject).toBeLessThan(100);
      expect(subject, subject).toMatch(/^[\x20-\x7e]+$/);
      const failed = NAMES.filter((_, i) => mix[i] !== 'success');
      if (failed.length > 0) {
        expect(subject).toBe(`JobDeputy nightly FAILED: ${failed.join(', ')} (dev-iad)`);
      }
      if (subject.length > longest.length) longest = subject;
    }
    expect(longest).toBe(
      'JobDeputy nightly FAILED: integration, model check, audit, real boards, secret scan (dev-iad)',
    );
  });

  it('says a part did not run, with the reason, in the message', () => {
    const { subject, message } = email(['cancelled', 'success', 'success', 'success', 'success']);
    expect(subject).toBe('JobDeputy nightly FAILED: integration (dev-iad)');
    expect(message).toContain('Integration tests: DID NOT RUN (cancelled)');
  });
});
