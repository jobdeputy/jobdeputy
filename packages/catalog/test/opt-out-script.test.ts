import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * #384: the opt-out script (`scripts/catalog-opt-out.sh`), run against a stand-in `aws` that
 * answers `get-item` from a file and records every call, so no AWS account is reached.
 */
const SCRIPT = new URL('../../../scripts/catalog-opt-out.sh', import.meta.url).pathname;
const FAKE_AWS = `#!/usr/bin/env bash
echo "$*" >> "$FAKE_LOG"
for a in "$@"; do
  case "$a" in
    get-item) cat "$FAKE_STATE"; exit 0 ;;
    update-item)
      jq '.Item.status.S = "opted_out"' "$FAKE_STATE" > "$FAKE_STATE.new"
      mv "$FAKE_STATE.new" "$FAKE_STATE"
      echo '{}'; exit 0 ;;
  esac
done
exit 2
`;
const hasJq = spawnSync('jq', ['--version']).status === 0;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'opt-out-'));
  writeFileSync(join(dir, 'aws'), FAKE_AWS);
  chmodSync(join(dir, 'aws'), 0o755);
  writeFileSync(join(dir, 'log'), '');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function board(status: string, open: number) {
  writeFileSync(
    join(dir, 'state'),
    JSON.stringify({
      Item: {
        boardKey: { S: 'greenhouse:acme' },
        status: { S: status },
        visit: { M: { state: { S: 'idle' } } },
        counts: { M: { open: { N: String(open) } } },
      },
    }),
  );
}

function run(...args: string[]) {
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_LOG: join(dir, 'log'),
      FAKE_STATE: join(dir, 'state'),
    },
  });
  return { ...result, calls: readFileSync(join(dir, 'log'), 'utf8').trim().split('\n') };
}

describe('the opt-out script (#384)', () => {
  it('is valid bash', () => {
    execFileSync('bash', ['-n', SCRIPT]);
  });

  it('refuses a stack that is not ours, and anything that is not a board key, before any call', () => {
    for (const args of [
      ['other-stack', 'greenhouse:acme'],
      ['jobdeputy-dev-iad', 'ROBOTS#boards.greenhouse.io'],
      ['jobdeputy-dev-iad', 'LANE#boards.greenhouse.io'],
      ['jobdeputy-dev-iad', 'greenhouse:Acme'],
      ['jobdeputy-dev-iad', 'greenhouse:ac me'],
      ['jobdeputy-dev-iad', 'greenhouse:a"b'],
      ['jobdeputy-dev-iad', 'acme'],
      ['jobdeputy-dev-iad', `greenhouse:${'a'.repeat(500)}`],
    ]) {
      const result = run(...args);
      expect(result.status, args.join(' ')).toBe(1);
      expect(result.calls).toEqual(['']);
    }
  });

  it.skipIf(!hasJq)('sets a board to opted_out, and says its jobs are still to close', () => {
    board('ok', 3);
    const result = run('jobdeputy-dev-iad', 'greenhouse:acme', '--profile', 'jobdeputy-dev-iad');
    expect(result.status).toBe(0);
    const update = result.calls.find((call) => call.includes('update-item'));
    expect(update).toContain('--profile jobdeputy-dev-iad dynamodb update-item');
    expect(update).toContain('--table-name jobdeputy-dev-iad-catalog-boards');
    expect(update).toContain('{"boardKey":{"S":"greenhouse:acme"}}');
    expect(update).toContain('SET #s = :o');
    expect(update).toContain('{":o": {"S": "opted_out"}}');
    expect(result.stdout).toContain('Before: status ok, open jobs 3');
    expect(result.stdout).toContain('After: status opted_out, open jobs 3');
    expect(result.stdout).toContain('Waiting:');
  });

  it.skipIf(!hasJq)('changes nothing the second time, and says when no job is left open', () => {
    board('opted_out', 0);
    const result = run('jobdeputy-dev-iad', 'greenhouse:acme');
    expect(result.status).toBe(0);
    expect(result.calls.some((call) => call.includes('update-item'))).toBe(false);
    expect(result.stdout).toContain('Done: no open job left');
  });

  it.skipIf(!hasJq)('writes nothing for a board the catalog does not hold', () => {
    writeFileSync(join(dir, 'state'), '{}');
    const result = run('jobdeputy-dev-iad', 'greenhouse:acme');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('is not in jobdeputy-dev-iad-catalog-boards');
    expect(result.calls.some((call) => call.includes('update-item'))).toBe(false);
  });
});
