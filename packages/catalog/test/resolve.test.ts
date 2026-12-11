import { CATALOG_OFF, type CatalogSwitches, catalogSwitches } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { hashId } from '../src/job.js';
import {
  boardRefusal,
  boardTarget,
  catalogJobId,
  type LinkTarget,
  linkTarget,
  PASTE_FRESH_MS,
  REVIVE_EVERY_MS,
  type ResolveInput,
  type ResolverBoard,
  resolveLink,
  sitemapHostKey,
} from '../src/resolve.js';
import { sitemap, sitemapRef } from '../src/sitemap-adapter.js';

// #374: a pasted link checks the catalog first (docs/flows/catalog.md, "Jobs people bring
// themselves"): one test per row of its table.

const ON: CatalogSwitches = catalogSwitches.parse({
  enabled: true,
  adapters: { greenhouse: { enabled: true }, workday: { enabled: true } },
  answers: true,
  maxBoards: 500,
});
const NOW = new Date('2026-12-07T12:00:00Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const BOARD = 'https://boards.greenhouse.io/acme';
const JOB = 'https://boards.greenhouse.io/acme/jobs/4012345';

function target(link: string): LinkTarget {
  const found = linkTarget(new URL(link));
  if (found === undefined || found === 'never_read') throw new Error(`no board: ${link}`);
  return found;
}

const board = (over: Partial<ResolverBoard> = {}): ResolverBoard => ({
  status: 'ok',
  visit: { state: 'idle' },
  lastVisitAt: ago(60_000),
  lastCompleteAt: ago(60_000),
  ...over,
});

const resolve = (link: string, over: Partial<ResolveInput> = {}) =>
  resolveLink({
    target: target(link),
    board: board(),
    jobKnown: true,
    switches: ON,
    costMode: 'normal',
    tripped: false,
    now: NOW,
    ...over,
  });

describe('which board and job a link names', () => {
  it('keys a posting as the visit does: ats:<boardKey>:<externalId>, hashed', () => {
    const t = target(JOB);
    expect(t.boardKey).toBe('greenhouse:acme');
    expect(t.jobId).toBe(hashId('ats:greenhouse:acme:4012345'));
    expect(target(BOARD).jobId).toBeUndefined();
  });

  it("takes Workday's requisition ID from the end of the posting's path", () => {
    const ref = {
      ats: 'workday' as const,
      host: 'acme.wd5.myworkdayjobs.com',
      tenant: 'acme',
      site: 'External',
      job: 'US-CA-Santa-Clara/Senior-Engineer_JR2022268',
    };
    expect(catalogJobId('workday:k', ref)).toBe(hashId('ats:workday:k:JR2022268'));
    // The posting's apply page names the same posting.
    expect(catalogJobId('workday:k', { ...ref, job: `${ref.job}/apply` })).toBe(
      hashId('ats:workday:k:JR2022268'),
    );
    for (const tail of [
      '/applyManually',
      '/apply/autofillWithResume',
      '/apply/useMyLastApplication',
    ]) {
      expect(catalogJobId('workday:k', { ...ref, job: `${ref.job}${tail}` })).toBe(
        hashId('ats:workday:k:JR2022268'),
      );
    }
    // No `_`: the ID is the whole path, as the list gives it (feeds.ts).
    expect(catalogJobId('workday:k', { ...ref, job: 'US-CA/No-Id-Here' })).toBe(
      hashId('ats:workday:k:/job/US-CA/No-Id-Here'),
    );
  });

  it('refuses a never-read host before anything else, and leaves other sites to the crawl', () => {
    expect(linkTarget(new URL('https://www.indeed.com/viewjob?jk=abc'))).toBe('never_read');
    expect(linkTarget(new URL('https://uk.indeed.com/viewjob?jk=abc'))).toBe('never_read');
    expect(linkTarget(new URL('https://careers.acme.com/jobs/1'))).toBeUndefined();
  });
});

// #462: a link no adapter names is checked against the sitemap board of its host.
describe('sitemapHostKey', () => {
  it("is the sitemap adapter's own key for a board on the link's host", () => {
    for (const [link, ref] of [
      ['https://careers-acme.icims.com/jobs/1234/engineer/job', { platform: 'icims' }],
      ['https://acme.applytojob.com/apply/AbC123/Engineer', { platform: 'jazzhr' }],
      ['https://careers.acme.com/jobs/1', { platform: 'site', jobPath: '/jobs/' }],
    ] as const) {
      const host = new URL(link).hostname;
      const key = sitemap.boardKey({ ats: 'sitemap', host, ...ref });
      expect(sitemapHostKey(new URL(link))).toBe(key);
    }
  });

  it('covers the whole host, however the link is written, and only that host', () => {
    const key = 'sitemap:careers.acme.com';
    for (const link of [
      'https://careers.acme.com/',
      'https://Careers.ACME.com/about-us',
      'http://careers.acme.com:8443/jobs/1?x=1#top',
      'https://careers.acme.com./jobs/1',
    ]) {
      expect(sitemapHostKey(new URL(link))).toBe(key);
    }
    expect(sitemapHostKey(new URL('https://www.careers.acme.com/'))).toBe(
      'sitemap:www.careers.acme.com',
    );
    expect(sitemapHostKey(new URL('https://acme.com/'))).toBe('sitemap:acme.com');
  });

  it('is none for a host no sitemap board can have: no read is made for it', () => {
    for (const link of [
      'https://93.184.216.34/jobs',
      'https://[2606:2800:220:1::]/jobs',
      'https://localhost/jobs',
      `https://${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(10)}.com/`,
    ]) {
      expect(sitemapHostKey(new URL(link))).toBeUndefined();
      // Nor can a board row name such a host: no opt-out is ever missed by skipping the read.
      const host = new URL(link).hostname;
      expect(sitemapRef({ ats: 'sitemap', host, platform: 'site', jobPath: '/jobs/' })).toBe(
        undefined,
      );
    }
  });
});

describe('what a pasted link does', () => {
  it('answers a job the catalog has from the catalog, and asks no visit of a fresh board', () => {
    expect(resolve(JOB)).toEqual({
      kind: 'catalog',
      boardKey: 'greenhouse:acme',
      jobId: hashId('ats:greenhouse:acme:4012345'),
    });
    expect(resolve(BOARD)).toEqual({ kind: 'catalog', boardKey: 'greenhouse:acme' });
  });

  it('queues a visit for an ok board not visited in 12 hours, only when it is idle', () => {
    const stale = board({ lastVisitAt: ago(PASTE_FRESH_MS) });
    expect(resolve(BOARD, { board: stale })).toMatchObject({ kind: 'catalog', visit: 'refresh' });
    expect(resolve(BOARD, { board: { ...stale, visit: { state: 'queued' } } })).not.toHaveProperty(
      'visit',
    );
    expect(
      resolve(BOARD, { board: board({ lastVisitAt: ago(PASTE_FRESH_MS - 1) }) }),
    ).not.toHaveProperty('visit');
  });

  it('crawls a job the catalog does not have yet on a board it has read', () => {
    expect(resolve(JOB, { jobKnown: false })).toEqual({ kind: 'crawl' });
  });

  it('never answers a posting link with the whole board when no ID can be read from it', () => {
    const { jobId: _id, ...t } = target(JOB);
    const base = { switches: ON, costMode: 'normal' as const, tripped: false, now: NOW };
    expect(resolveLink({ ...base, target: t, board: board(), jobKnown: true })).toEqual({
      kind: 'crawl',
    });
    expect(
      resolveLink({ ...base, target: t, board: board({ status: 'blocked' }), jobKnown: true }),
    ).toEqual({ kind: 'not_read', why: 'not_seen' });
  });

  it("crawls a board new to the catalog even when its platform's adapter is off", () => {
    const off = catalogSwitches.parse({ ...ON, adapters: { greenhouse: { enabled: false } } });
    expect(resolve(BOARD, { board: undefined, switches: off })).toEqual({ kind: 'crawl' });
  });

  it('reads nothing of a board whose status this code does not know', () => {
    const odd = { ...board(), status: 'archived' } as unknown as ResolverBoard;
    expect(resolve(BOARD, { board: odd })).toEqual({ kind: 'not_read', why: 'unknown_status' });
  });

  it('keeps an opt-out or a pause whatever the switches say', () => {
    for (const status of ['opted_out', 'paused'] as const) {
      expect(resolve(JOB, { board: board({ status }), switches: CATALOG_OFF })).toEqual({
        kind: 'not_read',
        why: status,
      });
      expect(resolve(JOB, { board: board({ status }), costMode: 'paused' })).toEqual({
        kind: 'not_read',
        why: status,
      });
    }
  });

  it('crawls a board not read yet (new) and queues its first visit', () => {
    const { lastVisitAt: _, ...never } = board({ status: 'new' });
    expect(resolve(BOARD, { board: never })).toEqual({ kind: 'crawl', visit: 'first' });
    // #380: a board a read kept new is visited again only after the same 12 hours as a refresh.
    expect(
      resolve(BOARD, { board: board({ status: 'new', lastVisitAt: ago(PASTE_FRESH_MS - 1) }) }),
    ).toEqual({ kind: 'crawl' });
    expect(
      resolve(BOARD, { board: board({ status: 'new', lastVisitAt: ago(PASTE_FRESH_MS) }) }),
    ).toEqual({ kind: 'crawl', visit: 'first' });
  });

  it('gives no list for a held board it never read whole, and dates only a whole read (#374)', () => {
    const { lastCompleteAt: _, ...b } = board({ status: 'blocked', lastVisitAt: ago(60_000) });
    expect(resolve(BOARD, { board: b })).toEqual({ kind: 'not_read', why: 'never_complete' });
    // A posting it holds still has its job, with no date (a failed visit's time is not one).
    expect(resolve(JOB, { board: b, jobKnown: true })).toEqual({
      kind: 'catalog',
      boardKey: 'greenhouse:acme',
      jobId: expect.any(String),
      held: true,
    });
  });

  it('answers nothing while answers are off: the crawl reads the site, refusals still hold (#374)', () => {
    const quiet = { ...ON, answers: false };
    const on = (over: Parameters<typeof board>[0]) =>
      resolve(BOARD, { board: board(over), switches: quiet });
    expect(on({ status: 'ok', lastVisitAt: ago(60_000) })).toEqual({ kind: 'crawl' });
    // A paste still queues the catalog's own visit of a stale board.
    expect(on({ status: 'ok', lastVisitAt: ago(30 * 86_400_000) })).toMatchObject({
      kind: 'crawl',
      visit: 'refresh',
    });
    expect(on({ status: 'failing' })).toEqual({ kind: 'crawl' });
    expect(on({ status: 'blocked' })).toEqual({ kind: 'crawl' });
    expect(on({ status: 'opted_out' })).toEqual({ kind: 'not_read', why: 'opted_out' });
    expect(on({ status: 'paused' })).toEqual({ kind: 'not_read', why: 'paused' });
  });

  it('with answers off, still refuses what it refuses, and queues only an idle board (#374)', () => {
    const quiet = { ...ON, answers: false };
    const adapterOff = catalogSwitches.parse({
      ...quiet,
      adapters: { greenhouse: { enabled: false } },
    });
    for (const status of ['ok', 'failing', 'blocked'] as const) {
      expect(resolve(BOARD, { board: board({ status }), switches: adapterOff })).toEqual({
        kind: 'not_read',
        why: 'adapter_off',
      });
      // A posting the catalog has not seen: crawled, not `not_seen`.
      expect(resolve(JOB, { board: board({ status }), jobKnown: false, switches: quiet })).toEqual({
        kind: 'crawl',
      });
    }
    const odd = { ...board(), status: 'archived' } as unknown as ResolverBoard;
    expect(resolve(BOARD, { board: odd, switches: quiet })).toEqual({
      kind: 'not_read',
      why: 'unknown_status',
    });
    const busy = board({ lastVisitAt: ago(30 * 86_400_000), visit: { state: 'queued' } });
    expect(resolve(BOARD, { board: busy, switches: quiet })).toEqual({ kind: 'crawl' });
  });

  it('answers nothing with answers on but the catalog off (#374)', () => {
    const off = { ...ON, enabled: false, answers: true };
    for (const status of ['ok', 'failing', 'blocked'] as const) {
      expect(resolve(BOARD, { board: board({ status }), switches: off })).toEqual({
        kind: 'crawl',
      });
    }
  });

  it('crawls a board new to the catalog (the worker may add it after a good read)', () => {
    expect(resolve(BOARD, { board: undefined })).toEqual({ kind: 'crawl' });
  });

  it('never reads a failing or blocked board on demand: what it last read, or ask for the text', () => {
    for (const status of ['failing', 'blocked'] as const) {
      const b = board({ status, lastCompleteAt: ago(86_400_000) });
      expect(resolve(BOARD, { board: b })).toEqual({
        kind: 'catalog',
        boardKey: 'greenhouse:acme',
        held: true,
        readAt: ago(86_400_000),
      });
      expect(resolve(JOB, { board: b, jobKnown: false })).toEqual({
        kind: 'not_read',
        why: 'not_seen',
      });
    }
  });

  it('sets a removed board back to new at most once in 30 days', () => {
    expect(resolve(BOARD, { board: board({ status: 'removed' }) })).toEqual({
      kind: 'crawl',
      visit: 'revive',
    });
    const recent = board({ status: 'removed', revivedAt: ago(REVIVE_EVERY_MS - 1) });
    expect(resolve(BOARD, { board: recent })).toEqual({ kind: 'crawl' });
    const old = board({ status: 'removed', revivedAt: ago(REVIVE_EVERY_MS) });
    expect(resolve(BOARD, { board: old })).toEqual({ kind: 'crawl', visit: 'revive' });
  });

  it('reads nothing of an opted-out or paused board, or one whose adapter is off', () => {
    expect(resolve(JOB, { board: board({ status: 'opted_out' }) })).toEqual({
      kind: 'not_read',
      why: 'opted_out',
    });
    expect(resolve(JOB, { board: board({ status: 'paused' }) })).toEqual({
      kind: 'not_read',
      why: 'paused',
    });
    const off = catalogSwitches.parse({ ...ON, adapters: { greenhouse: { enabled: false } } });
    expect(resolve(JOB, { switches: off })).toEqual({ kind: 'not_read', why: 'adapter_off' });
  });

  it('leaves everything to the crawl while the catalog is off or the cost mode is paused', () => {
    expect(resolve(JOB, { switches: CATALOG_OFF })).toEqual({ kind: 'crawl' });
    expect(resolve(JOB, { costMode: 'paused' })).toEqual({ kind: 'crawl' });
  });

  it("answers from a tripped adapter's catalog but queues nothing", () => {
    const stale = board({ lastVisitAt: ago(PASTE_FRESH_MS) });
    expect(resolve(BOARD, { board: stale, tripped: true })).toEqual({
      kind: 'catalog',
      boardKey: 'greenhouse:acme',
    });
  });
});

describe('a board the crawl worker reaches some other way (#374 PR B)', () => {
  const refusal = (status: ResolverBoard['status'] | undefined, over: Partial<ResolveInput> = {}) =>
    boardRefusal({
      target: boardTarget({ ats: 'greenhouse', slug: 'acme' }),
      board: status === undefined ? undefined : { status },
      switches: ON,
      costMode: 'normal',
      tripped: false,
      ...over,
    });

  it('keys a board as a link to it does', () => {
    const t = boardTarget({ ats: 'greenhouse', slug: 'acme', job: '4012345' });
    expect(t).toMatchObject({
      boardKey: target(JOB).boardKey,
      jobId: target(JOB).jobId,
      posting: true,
    });
  });

  it('refuses what a pasted link is refused, and nothing else', () => {
    expect(refusal('opted_out', { switches: CATALOG_OFF })).toBe('opted_out');
    expect(refusal('paused', { costMode: 'paused' })).toBe('paused');
    expect(refusal('ok', { switches: { ...ON, adapters: {} } })).toBe('adapter_off');
    expect(refusal('weird' as ResolverBoard['status'])).toBe('unknown_status');
    // A board the catalog lacks, the catalog off or paused, or only a trip: read as before.
    expect(refusal(undefined, { switches: { ...ON, adapters: {} } })).toBeUndefined();
    expect(refusal('ok', { switches: { ...CATALOG_OFF, adapters: {} } })).toBeUndefined();
    expect(
      refusal('ok', { costMode: 'paused', switches: { ...ON, adapters: {} } }),
    ).toBeUndefined();
    for (const status of ['new', 'ok', 'failing', 'blocked', 'removed'] as const) {
      expect(refusal(status, { tripped: true })).toBeUndefined();
    }
  });

  it('agrees with resolveLink for every status', () => {
    const statuses = ['new', 'ok', 'failing', 'blocked', 'opted_out', 'paused', 'removed'] as const;
    for (const switches of [ON, CATALOG_OFF, { ...ON, adapters: {} }]) {
      for (const status of statuses) {
        const answer = resolve(BOARD, { board: board({ status }), switches });
        const refused = refusal(status, { switches });
        expect(refused !== undefined, `${status}`).toBe(
          answer.kind === 'not_read' && answer.why !== 'not_seen',
        );
      }
    }
  });
});
