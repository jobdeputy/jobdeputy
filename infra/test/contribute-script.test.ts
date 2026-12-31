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
if [ -e "$DIR/deny" ] && grep -qE "$(cat "$DIR/deny")" <<< "$*"; then echo "Rate exceeded" >&2; exit 254; fi
if [ -e "$DIR/only" ] && [ "$AWS_REGION" != "$(cat "$DIR/only")" ] && [[ "$*" != *get-caller-identity* ]] && [[ "$*" != configure* ]]; then
  echo "AccessDenied: with an explicit deny in a service control policy" >&2; exit 254
fi
echo "$AWS_REGION" > "$DIR/region"
if [ -e "$DIR/made-in" ] && [ "$AWS_REGION" != "$(cat "$DIR/made-in")" ]; then elsewhere=1; fi
missing() { echo "An error occurred ($1): $name does not exist" >&2; exit 254; }
case "$*" in
  *get-caller-identity*) echo 111111111111 ;;
  "configure get region"*) cat "$DIR/home" 2>/dev/null ;;
  *describe-stacks*) [ -z "$elsewhere" ] && [ -e "$DIR/stack-$name" ] || missing ValidationError ;;
  *describe-stack-resources*KMS::Key*) [ -e "$DIR/stack-$name" ] && cat "$DIR/key" ;;
  *describe-stack-resources*UserPool*) [ -e "$DIR/stack-$name" ] && cat "$DIR/pool" ;;
  *delete-stack*) rm "$DIR/stack-$name" ;;
  *put-parameter*) sed -E 's/.*--value //' <<< "$*" > "$DIR/noted" ;;
  *get-parameter*) cat "$DIR/noted" 2>/dev/null || missing ParameterNotFound ;;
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
    writeFileSync(join(dir, 'key'), 'key-1');
    writeFileSync(join(dir, 'pool'), 'pool-1');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const stacks = (...names: string[]) => {
    for (const name of names) writeFileSync(join(dir, `stack-${name}`), '');
  };
  const calls = () => readFileSync(join(dir, 'calls'), 'utf8');
  const remove = (input = 'y\n') =>
    spawnSync('bash', ['scripts/contribute.sh', '--remove'], {
      cwd: ROOT,
      env: { HOME: dir, DIR: dir, PATH: `${dir}:${process.env.PATH}` },
      input,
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

  // AWS's newer sign-up locks an account to one Region, chosen by country (decision 0037).
  it('works in the one Region the account may use', () => {
    writeFileSync(join(dir, 'only'), 'us-east-2');
    stacks('jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
    const result = remove();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Region us-east-2');
    expect(readFileSync(join(dir, 'region'), 'utf8').trim()).toBe('us-east-2');
  });

  it('works in a home Region this script does not know, as the AWS CLI saved it', () => {
    writeFileSync(join(dir, 'only'), 'xx-new-1');
    writeFileSync(join(dir, 'home'), 'xx-new-1');
    stacks('jobdeputy-dev-iad-keys');
    expect(remove().stdout).toContain('Region xx-new-1');
  });

  it('finds what was made in another Region before the account was opened to all', () => {
    writeFileSync(join(dir, 'made-in'), 'us-east-2');
    stacks('jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
    const result = remove();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('Region us-east-2');
    expect(calls()).toContain('schedule-key-deletion --key-id key-1');
  });

  it('looks for JobDeputy’s own stacks in its own Region, whatever the home Region', () => {
    writeFileSync(join(dir, 'home'), 'us-west-2');
    stacks('jobdeputy-dev-iad');
    expect(remove().stderr).toContain('runs JobDeputy itself');
    expect(readFileSync(join(dir, 'region'), 'utf8').trim()).toBe('us-east-1');
  });

  it('stops where no Region is allowed', () => {
    writeFileSync(join(dir, 'only'), 'none');
    const result = remove();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('in any AWS Region');
    expect(calls()).not.toMatch(changes);
  });

  it('does not take an AWS error for a Region that is not allowed', () => {
    writeFileSync(join(dir, 'deny'), 'list-stacks');
    const result = remove();
    expect(result.stderr).toContain('AWS could not be read');
    expect(calls().match(/list-stacks/g)).toHaveLength(1);
  });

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
    expect(calls()).not.toContain('delete-user-pool --user-pool-id');

    expect(remove().status).toBe(0);
    expect(calls()).toContain('delete-user-pool --user-pool-id pool-1');
    expect(calls()).toContain('schedule-key-deletion --key-id key-1');
    expect(existsSync(join(dir, 'noted'))).toBe(false);
  });

  it('also removes what a set-up made after a remove that stopped part way', () => {
    stacks('jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
    writeFileSync(join(dir, 'fail-once'), '');
    remove();
    stacks('jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys', 'jobdeputy-dev-iad-test-users');
    writeFileSync(join(dir, 'key'), 'key-2');
    writeFileSync(join(dir, 'pool'), 'pool-2');
    expect(remove().status).toBe(0);
    for (const n of [1, 2]) {
      expect(calls()).toContain(`schedule-key-deletion --key-id key-${n}`);
      expect(calls()).toContain(`delete-user-pool --user-pool-id pool-${n}`);
    }
  });

  it.each(['describe-stacks', 'describe-stack-resources', 'get-parameter'])(
    'stops, and deletes nothing, when AWS does not answer %s',
    (call) => {
      stacks('jobdeputy-dev-iad', 'jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys');
      if (call !== 'describe-stacks') rmSync(join(dir, 'stack-jobdeputy-dev-iad'));
      writeFileSync(join(dir, 'deny'), call);
      const result = remove();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('AWS could not be read');
      expect(calls()).not.toMatch(changes);
    },
  );

  it.each([
    ['Enter', '\n'],
    ['the end of input', ''],
  ])('takes %s as a no', (_what, input) => {
    stacks('jobdeputy-fork-ci', 'jobdeputy-dev-iad-keys');
    expect(remove(input).status).toBe(1);
    expect(calls()).not.toMatch(changes);
  });

  it('removes the paid key of a set-up that stopped before the rest was made', () => {
    stacks('jobdeputy-dev-iad-keys');
    expect(remove().status).toBe(0);
    expect(calls()).toContain('schedule-key-deletion --key-id key-1');
    expect(calls()).not.toContain('delete-user-pool');
  });
});

it('takes only the fork itself for the fork’s git remote', () => {
  const awk = readFileSync(join(ROOT, 'scripts', 'contribute.sh'), 'utf8').match(
    /awk -v f="\$fork" '([^']+)'/,
  )?.[1] as string;
  const remote = (url: string) =>
    spawnSync('awk', ['-v', 'f=ann/jobdeputy', awk], {
      input: `it\t${url} (push)\n`,
      encoding: 'utf8',
    }).stdout.trim();
  for (const url of [
    'https://github.com/ann/jobdeputy.git',
    'https://github.com/Ann/jobdeputy',
    'git@github.com:ann/jobdeputy.git',
    'ssh://git@github.com/ann/jobdeputy.git',
  ]) {
    expect(remote(url), url).toBe('it');
  }
  for (const url of [
    'https://github.com/joann/jobdeputy.git',
    'https://github.com/ann/jobdeputy-archive.git',
    'https://github.com/jobdeputy/jobdeputy.git',
  ]) {
    expect(remote(url), url).toBe('');
  }
});
