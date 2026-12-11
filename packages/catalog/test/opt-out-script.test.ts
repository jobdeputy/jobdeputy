import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ADAPTERS } from '../src/registry.js';
import { sitemapHostKey } from '../src/resolve.js';

/**
 * #384: the opt-out script (`scripts/catalog-opt-out.sh`), run against a stand-in `aws` that
 * answers from a file and records every call, so no AWS account is reached. `FAKE_FAIL` names a
 * command that fails as AWS would (a refused condition, a throttle).
 */
const SCRIPT = new URL('../../../scripts/catalog-opt-out.sh', import.meta.url).pathname;
const FAKE_AWS = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
for a in "$@"; do
  case "$a" in
    get-item) cat "$FAKE_STATE"; exit 0 ;;
    put-item|update-item)
      if [[ "$a" == "$FAKE_FAIL" ]]; then
        echo "An error occurred (ConditionalCheckFailedException) when calling the $a operation" >&2
        exit 254
      fi
      if [[ "$a" == put-item ]]; then
        while [[ "$1" != --item ]]; do shift; done
        jq -n --argjson item "$2" '{Item: $item}' > "$FAKE_STATE"
      else
        jq '.Item.status.S = "opted_out"' "$FAKE_STATE" > "$FAKE_STATE.new"
        mv "$FAKE_STATE.new" "$FAKE_STATE"
      fi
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
  writeFileSync(join(dir, 'state'), '{}');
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

function run(args: string[], fail?: string) {
  const result = spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      FAKE_LOG: join(dir, 'log'),
      FAKE_STATE: join(dir, 'state'),
      FAKE_FAIL: fail ?? '',
    },
  });
  const log = readFileSync(join(dir, 'log'), 'utf8').trim();
  return { ...result, calls: log === '' ? [] : log.split('\n') };
}

const writes = (calls: string[]) =>
  calls.filter((call) => call.includes('put-item') || call.includes('update-item'));
const stored = () => JSON.parse(readFileSync(join(dir, 'state'), 'utf8')).Item;

describe('the opt-out script (#384)', () => {
  it('is valid bash', () => {
    execFileSync('bash', ['-n', SCRIPT]);
  });

  it('knows exactly the adapters in the registry', () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const listed = /adapters="([a-z0-9 -]+)"/.exec(script)?.[1]?.split(' ');
    expect(listed?.sort()).toEqual(ADAPTERS.map((a) => a.id).sort());
  });

  it('refuses a stack that is not ours, and anything that is not a board key, before any call', () => {
    for (const args of [
      ['other-stack', 'greenhouse:acme'],
      ['jobdeputy-dev-iad', 'ROBOTS#boards.greenhouse.io'],
      ['jobdeputy-dev-iad', 'LANE#boards.greenhouse.io'],
      ['jobdeputy-dev-iad', 'greenhouse:Acme'],
      ['jobdeputy-dev-iad', 'greenhouse:ac me'],
      ['jobdeputy-dev-iad', 'greenhouse:a"b'],
      ['jobdeputy-dev-iad', 'greenhouse:a\\b'],
      ['jobdeputy-dev-iad', 'acme'],
      ['jobdeputy-dev-iad', 'green-house:acme'],
      ['jobdeputy-dev-iad', 'smartrecruiters:acme'],
      // #462: a sitemap board's key is its host, as `sitemapHostKey` makes it: nothing else.
      ['jobdeputy-dev-iad', 'sitemap:careers-acme.icims.com/jobs'],
      ['jobdeputy-dev-iad', 'sitemap:careers.acme.com.'],
      ['jobdeputy-dev-iad', 'sitemap:acme'],
      ['jobdeputy-dev-iad', 'sitemap:93.184.216.34'],
      ['jobdeputy-dev-iad', 'sitemap:-acme.com'],
      ['jobdeputy-dev-iad', `sitemap:${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(10)}.com`],
      ['jobdeputy-dev-iad', 'greenhouse:jd-test-1234'],
      ['jobdeputy-dev-iad', `greenhouse:${'a'.repeat(500)}`],
    ]) {
      const result = run(args);
      expect(result.status, args.join(' ')).toBe(1);
      expect(result.calls, args.join(' ')).toEqual([]);
    }
  });

  it.skipIf(!hasJq)('sets a board it holds to opted_out, by its status only', () => {
    board('ok', 3);
    const result = run(['jobdeputy-dev-iad', 'greenhouse:acme', '--profile', 'jobdeputy-dev-iad']);
    expect(result.status).toBe(0);
    const [update, ...more] = writes(result.calls);
    expect(more).toEqual([]);
    expect(update).toContain('--profile jobdeputy-dev-iad dynamodb update-item');
    expect(update).toContain('--table-name jobdeputy-dev-iad-catalog-boards');
    expect(update).toContain('{"boardKey":{"S":"greenhouse:acme"}}');
    expect(update).toContain('--update-expression SET #s = :o');
    expect(update).toContain('--condition-expression attribute_exists(boardKey)');
    expect(update).toContain('{":o": {"S": "opted_out"}}');
    expect(result.stdout).toContain('Before: status ok, open jobs 3');
    expect(result.stdout).toContain('After: status opted_out, open jobs 3');
    expect(result.stdout).toContain('Waiting:');
  });

  it.skipIf(!hasJq)('stops on a board the catalog does not hold without --new-board', () => {
    const result = run(['jobdeputy-dev-iad', 'greenhouse:acmee', '--profile', 'p']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'greenhouse:acmee is not in the catalog: check the key, or pass --new-board to record an opt-out for a board the catalog does not hold yet.',
    );
    expect(writes(result.calls)).toEqual([]);
    expect(result.stdout).not.toContain('Done');
  });

  it.skipIf(!hasJq)(
    'records a board the catalog does not hold, with --new-board, only where no row is',
    () => {
      const result = run(['jobdeputy-dev-iad', 'lever:eu:acme', '--new-board', '--profile', 'p']);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain(
        'Not in the catalog: recording a new opted_out row for lever:eu:acme',
      );
      // The flag is the script's own, never passed on to aws.
      expect(result.calls.every((call) => !call.includes('--new-board'))).toBe(true);
      expect(result.calls.every((call) => call.startsWith('--profile p dynamodb'))).toBe(true);
      const [put, ...more] = writes(result.calls);
      expect(more).toEqual([]);
      expect(put).toContain('dynamodb put-item --table-name jobdeputy-dev-iad-catalog-boards');
      expect(put).toContain('--condition-expression attribute_not_exists(boardKey)');
      // The minimal row: what every reader needs to leave it alone, and nothing else.
      expect(stored()).toEqual({
        boardKey: { S: 'lever:eu:acme' },
        adapter: { S: 'lever' },
        status: { S: 'opted_out' },
        visit: { M: { state: { S: 'idle' }, seq: { N: '0' } } },
        counts: { M: { open: { N: '0' }, detailsWanted: { N: '0' } } },
        schemaVersion: { N: '1' },
      });
      expect(result.stdout).toContain('Before: not in the catalog');
      expect(result.stdout).toContain('After: status opted_out, open jobs 0, visit idle');
      expect(result.stdout).toContain('Done: no open job left');
    },
  );

  it.skipIf(!hasJq)(
    "records a sitemap board's opt-out (#462): every page of its host, for a person's crawl too",
    () => {
      // The key the API and the crawl worker read for a page on that host.
      const key = sitemapHostKey(new URL('https://careers-acme.icims.com/jobs/1234/job')) ?? '';
      expect(key).toBe('sitemap:careers-acme.icims.com');
      const result = run(['jobdeputy-dev-iad', key, '--new-board', '--profile', 'p']);
      expect(result.status).toBe(0);
      expect(stored()).toMatchObject({
        boardKey: { S: key },
        adapter: { S: 'sitemap' },
        status: { S: 'opted_out' },
      });
      expect(result.stdout).toContain(
        "A sitemap board: a person's crawl now requests no page of careers-acme.icims.com",
      );
      expect(result.stdout).toContain('Done: no open job left');
    },
  );

  it.skipIf(!hasJq)('changes nothing the second time, for a new board or one it held', () => {
    run(['jobdeputy-dev-iad', 'greenhouse:acme', '--new-board']);
    const again = run(['jobdeputy-dev-iad', 'greenhouse:acme', '--new-board']);
    expect(again.status).toBe(0);
    expect(writes(again.calls)).toHaveLength(1);
    board('opted_out', 0);
    writeFileSync(join(dir, 'log'), '');
    const held = run(['jobdeputy-dev-iad', 'greenhouse:acme']);
    expect(held.status).toBe(0);
    expect(writes(held.calls)).toEqual([]);
    expect(held.stdout).toContain('Done: no open job left');
  });

  it.skipIf(!hasJq)('never writes a new row over one that is there', () => {
    board('ok', 2);
    const result = run(['jobdeputy-dev-iad', 'greenhouse:acme', '--new-board']);
    expect(result.calls.some((call) => call.includes('put-item'))).toBe(false);
    expect(stored().status).toEqual({ S: 'opted_out' });
  });

  it.skipIf(!hasJq)('stops with a clear message when AWS refuses the write', () => {
    // A row written between the read and the put (the condition refuses it).
    const put = run(['jobdeputy-dev-iad', 'greenhouse:acme', '--new-board'], 'put-item');
    expect(put.status).toBe(1);
    expect(put.stderr).toContain('Could not record greenhouse:acme');
    expect(put.stdout).not.toContain('After:');
    // The update refused or throttled.
    board('ok', 1);
    const update = run(['jobdeputy-dev-iad', 'greenhouse:acme'], 'update-item');
    expect(update.status).toBe(1);
    expect(update.stderr).toContain('Could not set greenhouse:acme to opted_out');
    expect(update.stdout).not.toContain('After:');
  });
});
