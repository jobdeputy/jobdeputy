import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// #1228: `pnpm contribute --remove`, against a stand-in `aws` (the first on PATH): no test here
// reaches an AWS account. It keeps its state as files: `stack-<name>` for each stack that exists.
const ROOT = join(__dirname, '..', '..');
const AWS = `#!/bin/bash
echo "$*" >> "$DIR/calls"
name=$(sed -nE 's/.*--stack-name ([^ ]+).*/\\1/p' <<< "$*")
case "$*" in
  *get-caller-identity*) echo 111111111111 ;;
  *describe-stacks*) [ -e "$DIR/stack-$name" ] ;;
  *describe-stack-resources*KMS::Key*) [ -e "$DIR/stack-$name" ] && echo key-1 ;;
  *describe-stack-resources*UserPool*) [ -e "$DIR/stack-$name" ] && echo pool-1 ;;
  *delete-stack*) rm "$DIR/stack-$name" ;;
  *put-parameter*) sed -E 's/.*--value //' <<< "$*" > "$DIR/noted" ;;
  *get-parameter*) cat "$DIR/noted" 2>/dev/null ;;
  *delete-parameter*) rm "$DIR/noted" ;;
  *UserPool.Domain*) echo a-domain ;;
  *update-user-pool*) if [ -e "$DIR/fail-once" ]; then rm "$DIR/fail-once"; exit 1; fi ;;
  *describe-key*) echo Enabled ;;
esac
`;

describe('pnpm contribute --remove', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'contribute-'));
    writeFileSync(join(dir, 'aws'), AWS, { mode: 0o755 });
    writeFileSync(join(dir, 'calls'), '');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const stacks = (...names: string[]) => {
    for (const name of names) writeFileSync(join(dir, `stack-${name}`), '');
  };
  const calls = () => readFileSync(join(dir, 'calls'), 'utf8');
  const remove = () =>
    spawnSync('bash', ['scripts/contribute.sh', '--remove'], {
      cwd: ROOT,
      env: { HOME: dir, DIR: dir, PATH: `${dir}:${process.env.PATH}` },
      input: 'y\ny\n',
      encoding: 'utf8',
      timeout: 30_000,
    });
  const changes = /delete-|schedule-key|update-|put-/;

  it.each(['jobdeputy-dev-iad', 'jobdeputy-prod-iad'])(
    'changes nothing in an account that runs %s',
    (own) => {
      stacks(own, 'jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
      const result = remove();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('runs JobDeputy itself');
      expect(calls()).not.toMatch(changes);
    },
  );

  it('changes nothing where nothing was set up', () => {
    const result = remove();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Nothing set up');
    expect(calls()).not.toMatch(changes);
  });

  it('finds the key and the users again after stopping part way', () => {
    stacks('jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
    writeFileSync(join(dir, 'fail-once'), '');
    expect(remove().status).not.toBe(0);
    expect(calls()).not.toContain('schedule-key-deletion');

    expect(remove().status).toBe(0);
    expect(calls()).toContain('delete-user-pool --user-pool-id pool-1');
    expect(calls()).toContain('schedule-key-deletion --key-id key-1');
    expect(existsSync(join(dir, 'noted'))).toBe(false);
  });

  it('removes the paid key of a set-up that stopped before the rest was made', () => {
    stacks('jobdeputy-dev-iad-keys');
    expect(remove().status).toBe(0);
    expect(calls()).toContain('schedule-key-deletion --key-id key-1');
    expect(calls()).not.toContain('delete-user-pool');
  });
});
