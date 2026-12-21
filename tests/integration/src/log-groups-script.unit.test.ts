import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * #622: `scripts/cleanup-log-groups.sh stack`, run against a stand-in `aws`. A PR that closes
 * while its Integration run is still deleting its stack has two jobs deleting the same log
 * groups; the second must pass when a group is already gone, and still fail on anything else.
 */
const SCRIPT = new URL('../../../scripts/cleanup-log-groups.sh', import.meta.url).pathname;
const STACK = 'jobdeputy-dev-pr12-iad';
// `aws logs describe-log-groups …` lists two groups; `aws logs delete-log-group` answers as
// FAKE_DELETE says: ok, gone (another job deleted it first) or denied.
const FAKE_AWS = `#!/usr/bin/env bash
case "$2" in
  describe-log-groups) printf '/aws/lambda/${STACK}-a\\t/aws/lambda/${STACK}-b\\n' ;;
  delete-log-group)
    case "\${FAKE_DELETE:-ok}" in
      ok) exit 0 ;;
      gone) echo "An error occurred (ResourceNotFoundException) when calling the DeleteLogGroup operation: The specified log group does not exist." >&2; exit 254 ;;
      *) echo "An error occurred (AccessDeniedException) when calling the DeleteLogGroup operation" >&2; exit 254 ;;
    esac ;;
esac
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'jd-log-groups-'));
  writeFileSync(join(dir, 'aws'), FAKE_AWS);
  chmodSync(join(dir, 'aws'), 0o755);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (how: string, stack = STACK) =>
  spawnSync('bash', [SCRIPT, 'stack', stack], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FAKE_DELETE: how },
    encoding: 'utf8',
  });

describe('cleanup-log-groups.sh stack', () => {
  it('deletes each of the stack’s log groups', () => {
    const result = run('ok');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Deleted /aws/lambda/${STACK}-a`);
    expect(result.stdout).toContain(`Deleted /aws/lambda/${STACK}-b`);
  });

  it('passes when another job deleted a group first', () => {
    const result = run('gone');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Already gone: /aws/lambda/${STACK}-a`);
    expect(result.stdout).toContain(`Already gone: /aws/lambda/${STACK}-b`);
  });

  it('still fails on any other error, and shows it', () => {
    const result = run('denied');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('AccessDeniedException');
  });

  it('refuses a stack that is not a PR stack', () => {
    const result = run('ok', 'jobdeputy-dev-iad');
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain('Refusing jobdeputy-dev-iad');
  });
});
