import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * #546: `scripts/picks-email-key.sh`, run against a stand-in `aws` that records every call and
 * keeps what put-parameter was given, so no AWS account is reached. `FAKE_GET` says how
 * get-parameter answers: `found`, `missing` (ParameterNotFound) or `denied` (any other error).
 */
const SCRIPT = new URL('../../scripts/picks-email-key.sh', import.meta.url).pathname;
const FAKE_AWS = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "sts get-caller-identity") echo 111122223333; exit 0 ;;
  "ssm get-parameter")
    case "$FAKE_GET" in
      found) echo 1; exit 0 ;;
      missing) echo "An error occurred (ParameterNotFound) when calling the GetParameter operation:" >&2; exit 254 ;;
      *) echo "An error occurred (AccessDeniedException) when calling the GetParameter operation" >&2; exit 254 ;;
    esac ;;
  "ssm put-parameter")
    for a in "$@"; do
      case "$a" in file://*) cp "\${a#file://}" "$FAKE_PUT" ;; esac
    done
    echo '{}'; exit 0 ;;
esac
exit 2
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'picks-key-'));
  writeFileSync(join(dir, 'aws'), FAKE_AWS);
  chmodSync(join(dir, 'aws'), 0o755);
  writeFileSync(join(dir, 'log'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(get: 'found' | 'missing' | 'denied', ...args: string[]) {
  const result = spawnSync('bash', [SCRIPT, 'jobdeputy-dev-iad', ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_LOG: join(dir, 'log'),
      FAKE_PUT: join(dir, 'put.json'),
      FAKE_GET: get,
    },
  });
  const calls = readFileSync(join(dir, 'log'), 'utf8');
  let put: { Name: string; Type: string; Overwrite: boolean; Value: string } | undefined;
  try {
    put = JSON.parse(readFileSync(join(dir, 'put.json'), 'utf8'));
  } catch {
    put = undefined;
  }
  return { status: result.status, stderr: result.stderr, calls, put };
}

describe('the picks email key script (#546)', () => {
  it('writes a new key, never overwriting, when none is there', () => {
    const { status, put } = run('missing');
    expect(status).toBe(0);
    expect(put).toMatchObject({
      Name: '/jobdeputy/jobdeputy-dev-iad/daily-picks-email-key',
      Type: 'SecureString',
      Overwrite: false,
    });
    expect(put?.Value).toMatch(/^[0-9a-f]{64}$/);
  });

  it('refuses to replace a key already there without --rotate', () => {
    const { status, stderr, calls } = run('found');
    expect(status).toBe(1);
    expect(stderr).toMatch(/there already/);
    expect(calls).not.toMatch(/put-parameter/);
  });

  it('replaces it with --rotate, and only then overwrites', () => {
    const { status, put } = run('found', '--rotate');
    expect(status).toBe(0);
    expect(put?.Overwrite).toBe(true);
  });

  it('stops on any error but "not found", writing nothing, even with --rotate', () => {
    for (const args of [[], ['--rotate']]) {
      const { status, stderr, calls } = run('denied', ...args);
      expect(status).toBe(1);
      expect(stderr).toMatch(/Could not check/);
      expect(calls).not.toMatch(/put-parameter/);
    }
  });
});
