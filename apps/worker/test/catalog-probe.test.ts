import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compareLists,
  hostGap,
  markAtRobots,
  PROBE_BOARDS,
  probeFailure,
  runProbe,
} from '../src/catalog-probe.js';
import { FetchError, RefusedHostError } from '../src/fetch/fetcher.js';

const fixture = (name: string) =>
  readFileSync(new URL(`../../../packages/catalog/test/fixtures/${name}`, import.meta.url), 'utf8');

const greenhouseList = fixture('greenhouse-list.json');
const ashbyBoard = fixture('ashby-board.json');

function robots429() {
  return new FetchError('http_error', true, 'robots.txt: HTTP 429', 60);
}

function listed403(host: string) {
  return Object.assign(new FetchError('blocked', false), {
    http: { status: 403, retryAfter: null, challenge: true, host },
  });
}

describe('the catalog probe (#375)', () => {
  it('reads a robots.txt 429 as not now, before the list was asked for', () => {
    expect(probeFailure(robots429())).toEqual({
      outcome: 'not_now',
      code: 'http_error',
      message: 'robots.txt: HTTP 429',
      status: 429,
      atRobots: true,
      retryAfterSeconds: 60,
    });
  });

  it('reads a 403 or a challenge as refused, and anything else as failed', () => {
    expect(probeFailure(listed403('a.example'))).toMatchObject({
      outcome: 'refused',
      status: 403,
      atRobots: false,
      challenge: true,
      retryAfter: null,
    });
    expect(probeFailure(new FetchError('blocked_by_robots', false))).toMatchObject({
      outcome: 'refused',
      atRobots: true,
    });
    expect(probeFailure(new FetchError('timeout', true))).toMatchObject({ outcome: 'not_now' });
    expect(probeFailure(new FetchError('unreachable', true))).toMatchObject({ outcome: 'failed' });
    expect(probeFailure(new Error('boom'))).toMatchObject({ outcome: 'failed', message: 'boom' });
  });

  it('reads a robots.txt 5xx as not now, a never-read host as refused, and marks a robots.txt timeout', () => {
    expect(probeFailure(new FetchError('http_error', true, 'robots.txt: HTTP 502'))).toMatchObject({
      outcome: 'not_now',
      status: 502,
      atRobots: true,
    });
    expect(probeFailure(new RefusedHostError('www.linkedin.com'))).toMatchObject({
      outcome: 'refused',
      code: 'never_read',
    });
    const timeout = new FetchError('timeout', true);
    expect(probeFailure(timeout).atRobots).toBe(false);
    markAtRobots(timeout);
    expect(probeFailure(timeout)).toMatchObject({ outcome: 'not_now', atRobots: true });
    const unreachable = new FetchError('unreachable', true);
    markAtRobots(unreachable);
    expect(probeFailure(unreachable)).toMatchObject({ outcome: 'not_now', atRobots: true });
  });

  it('reports each board, and that a one-call feed read twice answered unchanged', async () => {
    const asked: string[] = [];
    const withContent = greenhouseList.replace('"Backend Engineer"', '"Backend Engineer II"');
    let contentReads = 0;
    const report = await runProbe({
      now: () => new Date('2026-12-09T12:00:00Z'),
      fetch: async (url) => {
        asked.push(url);
        const { hostname, search } = new URL(url);
        if (hostname.startsWith('nvidia.')) throw robots429();
        if (hostname.endsWith('.myworkdayjobs.com')) throw listed403(hostname);
        if (hostname === 'boards-api.greenhouse.io') {
          if (!search.includes('content=true')) return { url, text: greenhouseList };
          // The second read with descriptions differs in one posting's title.
          contentReads += 1;
          return { url, text: contentReads === 1 ? greenhouseList : withContent };
        }
        if (hostname === 'api.ashbyhq.com') return { url, text: ashbyBoard };
        throw new Error(`Unexpected ${url}`);
      },
    });

    expect(report.userAgent).toMatch(/^JobDeputyBot\//);
    expect(report.workday.map((w) => [w.board, w.outcome])).toEqual([
      [PROBE_BOARDS.workday[0], 'not_now'],
      [PROBE_BOARDS.workday[1], 'refused'],
      [PROBE_BOARDS.workday[2], 'refused'],
      [PROBE_BOARDS.workday[3], 'refused'],
    ]);
    expect(report.greenhouse.asBuilt.first).toMatchObject({ outcome: 'read', complete: true });
    expect(report.greenhouse.asBuilt.validator).toMatch(/^list:/);
    expect(report.greenhouse.asBuilt.second).toBe('unchanged');
    expect(report.greenhouse.withDescriptions).toMatchObject({
      same: false,
      changedJobs: 1,
      onlyInOne: 0,
      changedFields: ['title'],
    });
    expect(report.ashby.asBuilt.second).toBe('unchanged');
    // One request per Workday board (each failed), two lists each for Greenhouse and Ashby, and
    // Greenhouse's list with descriptions twice.
    expect(asked).toHaveLength(4 + 2 + 2 + 2);
  });

  it('stops reading with descriptions when a read fails', async () => {
    const report = await runProbe({
      now: () => new Date(),
      fetch: async (url) => {
        if (new URL(url).search.includes('content=true')) throw robots429();
        throw new FetchError('timeout', true);
      },
    });
    expect(report.greenhouse.asBuilt).toEqual({
      first: expect.objectContaining({ outcome: 'not_now' }),
    });
    expect(report.greenhouse.withDescriptions.reads).toHaveLength(1);
    expect(report.greenhouse.withDescriptions.same).toBeUndefined();
  });

  it('keeps the size and hash of an answer that is not the list', async () => {
    const report = await runProbe({
      now: () => new Date(),
      fetch: async (url) => {
        if (new URL(url).search.includes('content=true')) return { url, text: '<html>down</html>' };
        throw new FetchError('timeout', true);
      },
    });
    expect(report.greenhouse.withDescriptions.reads).toEqual([
      { bytes: 17, hash: expect.any(String) },
    ]);
  });

  it('names a change outside the postings', () => {
    const a = JSON.stringify({ jobs: [{ id: 1 }], meta: { total: 1 } });
    const b = JSON.stringify({ jobs: [{ id: 1 }], meta: { total: 2 } });
    expect(compareLists(a, b)).toEqual({
      changedJobs: 0,
      onlyInOne: 0,
      changedFields: ['list.meta'],
    });
  });

  it('keeps postings that share an ID apart', () => {
    const a = JSON.stringify({
      jobs: [
        { id: 1, t: 'a' },
        { id: 1, t: 'b' },
      ],
    });
    const b = JSON.stringify({
      jobs: [
        { id: 1, t: 'a' },
        { id: 1, t: 'c' },
      ],
    });
    expect(compareLists(a, b)).toEqual({ changedJobs: 1, onlyInOne: 0, changedFields: ['t'] });
  });

  it('compares postings without an ID by their place', () => {
    const a = JSON.stringify({ jobs: [{ t: 'a' }, { t: 'b' }] });
    const b = JSON.stringify({ jobs: [{ t: 'a' }, { t: 'c' }] });
    expect(compareLists(a, b)).toEqual({ changedJobs: 1, onlyInOne: 0, changedFields: ['t'] });
  });

  it('names postings found in only one of two lists', () => {
    const a = JSON.stringify({ jobs: [{ id: 1, t: 'a' }, { id: 2 }] });
    const b = JSON.stringify({ jobs: [{ id: 1, t: 'b' }, { id: 3 }] });
    expect(compareLists(a, b)).toEqual({ changedJobs: 1, onlyInOne: 2, changedFields: ['t'] });
  });

  it('keeps a gap between two requests to one host, not between hosts', async () => {
    let clock = 0;
    const waits: number[] = [];
    const gap = hostGap(
      1_000,
      () => clock,
      async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    );
    await gap(new URL('https://a.example/robots.txt'));
    clock += 200;
    await gap(new URL('https://b.example/robots.txt'));
    await gap(new URL('https://a.example/list'));
    expect(waits).toEqual([800]);
  });
});
