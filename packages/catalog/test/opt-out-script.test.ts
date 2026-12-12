import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PINPOINT_RESERVED } from '../src/pinpoint.js';
import { ADAPTERS, adapterForUrl } from '../src/registry.js';
import { sitemapHostKey } from '../src/resolve.js';
import { DNS_NAME } from '../src/sitemap-adapter.js';
import { TEAMTAILOR_RESERVED } from '../src/teamtailor.js';
import { ZOHO_RECRUIT_RESERVED } from '../src/zohorecruit.js';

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

  // #462 review: a host a registered adapter names (its links, or its API) is that adapter's: a
  // `sitemap:` row there is never read, so the script refuses it and names the key to use.
  const PLATFORM_LINKS: Record<string, string[]> = {
    greenhouse: [
      'https://boards.greenhouse.io/acme',
      'https://job-boards.greenhouse.io/acme',
      'https://boards-api.greenhouse.io/v1/boards/acme/jobs',
    ],
    lever: [
      'https://jobs.lever.co/acme',
      'https://jobs.eu.lever.co/acme',
      'https://api.lever.co/v0/postings/acme',
      'https://api.eu.lever.co/v0/postings/acme',
    ],
    ashby: ['https://jobs.ashbyhq.com/acme', 'https://api.ashbyhq.com/posting-api/job-board/acme'],
    workable: ['https://apply.workable.com/acme'],
    workday: [
      'https://acme.wd5.myworkdayjobs.com/External',
      'https://wd3.myworkdaysite.com/recruiting/acme/External',
    ],
    gem: ['https://jobs.gem.com/acme'],
    teamtailor: ['https://acme.teamtailor.com/jobs'],
    pinpoint: ['https://acme.pinpointhq.com/'],
    zohorecruit: [
      'https://acme.zohorecruit.in/jobs/Careers',
      'https://acme.zohorecruit.com.au/jobs/Careers',
      'https://careers.zohocorp.com/jobs/Careers',
    ],
  };

  it('names a link of every registered adapter but sitemap in its table', () => {
    const ids = ADAPTERS.map((a) => a.id).filter((id) => id !== 'sitemap');
    expect(Object.keys(PLATFORM_LINKS).sort()).toEqual(ids.sort());
    for (const [id, links] of Object.entries(PLATFORM_LINKS)) {
      for (const link of links) expect(adapterForUrl(new URL(link))?.adapter.id, link).toBe(id);
    }
  });

  it("refuses a sitemap key on a host an adapter names, before any call, naming that adapter's key", () => {
    const hosts = new Map<string, string>();
    for (const [id, links] of Object.entries(PLATFORM_LINKS)) {
      for (const link of links) hosts.set(new URL(link).hostname, id);
    }
    // Every API host an adapter calls that is one fixed name (`/^api\.gem\.com$/`).
    for (const adapter of ADAPTERS) {
      for (const pattern of adapter.hosts) {
        const literal = /^\^((?:[a-z0-9-]|\\\.)+)\$$/.exec(pattern.source)?.[1];
        if (literal !== undefined) hosts.set(literal.replaceAll('\\.', '.'), adapter.id);
      }
    }
    expect(hosts.get('api.gem.com')).toBe('gem');
    for (const [host, id] of hosts) {
      const result = run(['jobdeputy-dev-iad', `sitemap:${host}`, '--new-board']);
      expect(result.status, host).toBe(1);
      expect(result.calls, host).toEqual([]);
      expect(result.stderr, host).toContain(`${host} is ${id}'s`);
      expect(result.stderr, host).toContain(`${id}:`);
    }
    // A Workday tenant: the board is a site of it, and its root is the known gap.
    const tenant = run(['jobdeputy-dev-iad', 'sitemap:acme.wd5.myworkdayjobs.com']);
    expect(tenant.stderr).toContain('workday:acme.wd5.myworkdayjobs.com/<site>');
    expect(tenant.stderr).toContain('root');
    // An employer's own host is still a sitemap board.
    expect(run(['jobdeputy-dev-iad', 'sitemap:careers.acme.com', '--new-board']).status).toBe(0);
  });

  it("takes a sitemap key on a platform's own subdomain, which no adapter claims (#512)", () => {
    // Bash has no lookahead: the script leaves out the labels each adapter's host pattern refuses
    // (`*_RESERVED`), so a sitemap row there, which a person's crawl reads, can still be written.
    const script = readFileSync(SCRIPT, 'utf8');
    const listed = (id: string) =>
      new RegExp(`${id}\\) echo '([a-z -]+)'`).exec(script)?.[1]?.split(' ');
    for (const [id, reserved, domain] of [
      ['teamtailor', TEAMTAILOR_RESERVED, 'teamtailor.com'],
      ['pinpoint', PINPOINT_RESERVED, 'pinpointhq.com'],
      ['zohorecruit', ZOHO_RECRUIT_RESERVED, 'zohorecruit.in'],
    ] as const) {
      expect(listed(id)?.sort(), id).toEqual([...reserved].sort());
      for (const label of reserved) {
        expect(adapterForUrl(new URL(`https://${label}.${domain}/`)), label).toBeUndefined();
      }
      // The script's check is one rule over that list: the first and last label run it through
      // (a full write each, so not every label: the suite stays well inside its time limit).
      for (const label of [reserved[0], reserved[reserved.length - 1]]) {
        const host = `${label}.${domain}`;
        const result = run(['jobdeputy-dev-iad', `sitemap:${host}`, '--new-board']);
        expect(result.stderr, host).not.toContain(`is ${id}'s`);
        expect(result.status, host).toBe(0);
      }
      // A company's subdomain is still refused, with the adapter's key.
      const company = run(['jobdeputy-dev-iad', `sitemap:acme.${domain}`, '--new-board']);
      expect(company.status).toBe(1);
      expect(company.stderr).toContain(`is ${id}'s`);
    }
    // Nine runs of the script: CI's runners are slower than the 5 s default allows for.
  }, 20_000);

  it("checks a sitemap host with the sitemap adapter's own pattern (DNS_NAME)", () => {
    const script = readFileSync(SCRIPT, 'utf8');
    const copy = /host_pattern='([^']+)'/.exec(script)?.[1];
    // The script's copy is DNS_NAME without its length lookahead (checked apart: 4 to 128).
    expect(copy).toBe(DNS_NAME.source.replace('(?=.{4,128}$)', '').replaceAll('(?:', '('));
    expect(script).toContain('${#site} < 4 || ${#site} > 128');
  });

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
