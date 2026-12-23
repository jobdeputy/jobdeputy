import {
  type AdapterContext,
  adapterById,
  buildUkMap,
  DETAILS_PER_VISIT,
  descriptionHash,
  type ExtractedJob,
  feedReading,
  fixtureAdapter,
  forgetSitemapReads,
  indexSponsors,
  type ListFrom,
  type ListResult,
  SPONSOR_ALIASES,
  type SponsorLookup,
  servesText,
  sitemapAdapter,
  TEXT_TRIES,
  VISIT_BUDGET_MS,
} from '@jobdeputy/catalog';
import { createJobReaders } from '@jobdeputy/catalog/classify';
import {
  type CatalogBoard,
  type CatalogJob,
  DescriptionKeyError,
  type VisitEndWrite,
} from '@jobdeputy/db';
import {
  CATALOG_OFF,
  CATALOG_READERS_STALLED_LOGGED,
  CATALOG_UNCLASSIFIED_LOGGED,
  CATALOG_VISIT_LOGGED,
  type CatalogSwitches,
} from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { LANE_CLAIM_TRIES } from '../src/catalog-lane.js';
import {
  ADAPTER_TRIPPED,
  LAUNCHED_PER_RUN,
  newVisitReport,
  RECLASSIFIED_PER_RUN,
  RESUME_MAX_MS,
  reportTitle,
  runVisit,
  SettingsUnreadableError,
  UNCLASSIFIED_TITLES,
  type VisitDeps,
} from '../src/catalog-visit.js';
import { logVisit, visitRecord } from '../src/catalog-visit-worker.js';
import { FetchError, RefusedHostError } from '../src/fetch/fetcher.js';

/** A test's own copy of the adapter, in place of the shared one while it is set (`withAdapter`). */
const swap = vi.hoisted(() => ({ adapter: undefined as unknown }));

// The real rules and the real host check, with one adapter of the test's own: its list is the
// JSON the test's fetcher answers, so a visit goes through the same fetch, robots.txt and gap
// as a real one.
// #381: `inList` false makes it a board whose list carries no descriptions: each is read from
// `https://boards.example.test/posting/<id>`.
// `noReadJob`: an adapter that cannot read one posting (Rippling's, #392).
const adapterMode = vi.hoisted(() => ({ inList: true, noReadJob: false }));
vi.mock('@jobdeputy/catalog', async (original) => {
  const real = await original<typeof import('@jobdeputy/catalog')>();
  const adapter = {
    id: 'greenhouse',
    family: 'feed',
    hosts: [/^boards\.example\.test$/],
    policy: { minGapMs: 1000, termsUrl: 'https://example.test/terms', reviewedOn: '2026-12-01' },
    get supports() {
      return { descriptionInList: adapterMode.inList, etag: false, postedAt: 'none' };
    },
    get readJob() {
      if (adapterMode.noReadJob) return undefined;
      return async (
        _ref: unknown,
        job: { externalId?: string },
        ctx: { fetch: (url: string) => Promise<{ text: string }> },
      ) => {
        const text = (await ctx.fetch(`https://boards.example.test/posting/${job.externalId}`))
          .text;
        // As the feeds' readers do: a body they cannot use is a format error.
        const body = JSON.parse(text) as { description?: string; revisedAt?: string } | null;
        if (body === null) throw new real.FeedFormatError('The posting could not be read');
        // A reader's own bug on an odd body.
        if ((body as { odd?: boolean }).odd) throw new TypeError('Cannot read properties of null');
        if (body.description === undefined) return undefined;
        return {
          description: body.description,
          ...(body.revisedAt !== undefined ? { revisedAt: body.revisedAt } : {}),
        };
      };
    },
    boardFromUrl: () => undefined,
    boardKey: () => 'greenhouse:acme',
    host: () => 'boards.example.test',
    // #391: a board whose own review is missing (a sitemap adapter's).
    reviewed: (ref: { unreviewed?: boolean }) => ref.unreviewed !== true,
    listJobs: async (
      ref: { ats?: string; url?: string },
      from: { cursor?: string; validator?: string },
      ctx: { fetch: (url: string) => Promise<{ text: string }> },
    ) => {
      // #391: the context a visit gives, for the tests of `kept`.
      (globalThis as { visitContext?: unknown }).visitContext = ctx;
      const url = ref.url ?? `https://boards.example.test/list?page=${from.cursor ?? '1'}`;
      const page = JSON.parse((await ctx.fetch(url)).text) as Record<string, unknown>;
      if (page.broken) throw new real.FeedFormatError('Not the feed this reader expects');
      if (page.robotsBlocked) throw new real.BlockedByRobotsError('robots.txt disallows it all');
      // #395: every listing links to another host (Teamtailor's and Pinpoint's refusal).
      if (page.offHost) throw new real.BoardMovedError('Every job links to another host');
      // #396: a sitemap that lists only another host's pages.
      if (page.offHostSitemap) throw new real.OffHostSitemapError('acme.test', 'www.acme.test');
      // #392: a 200 whose body says the board is not there (Gem's list).
      if (page.gone) throw new real.BoardGoneError('The site says the board is not there');
      if (page.validator !== undefined && page.validator === from.validator) {
        return { unchanged: true };
      }
      return page;
    },
  };
  return {
    ...real,
    adapterById: (id: string) => (id === 'greenhouse' ? (swap.adapter ?? adapter) : undefined),
  };
});

/** Runs `test` with a copy of the test adapter changed by `over`. */
async function withAdapter(over: Record<string, unknown>, test: () => Promise<void>) {
  const shared = adapterById('greenhouse') as unknown as Record<string, unknown>;
  swap.adapter = { ...shared, ...over };
  try {
    await test();
  } finally {
    swap.adapter = undefined;
  }
}
const NO_TEXT = { supports: { descriptionInList: false, etag: false, postedAt: 'none' } };

/** #380: the real classifier and country packs, made once for the file. */
const READERS = createJobReaders();
/**
 * Readers with the sponsor sources a test sets in `sponsorsNow`. Made here, not in the test: making
 * them checks every pack, which took over the 5 s a test has on a loaded CI machine.
 */
let sponsorsNow: SponsorLookup | undefined;
const SPONSOR_READERS = createJobReaders({ sponsors: () => sponsorsNow });

const NOW = Date.parse('2026-12-08T04:30:00.000Z');
const DAY = 86_400_000;
const BOARD = 'greenhouse:acme';
const HOST = 'boards.example.test';
const VISIT = '0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10';
const LIST = `https://${HOST}/list?page=1`;
const iso = (ms: number) => new Date(ms).toISOString();
/** #463: a sitemap adapter's own validator: a hash, the mark, the round's turn and its time. */
const OWN_SITEMAP = `sitemap:${'0'.repeat(32)}:1765000000000:12345:1765000000000`;

const listed = (id: string, over: Partial<ExtractedJob> = {}): ExtractedJob => ({
  dedupeKey: `ats:greenhouse:acme:${id}`,
  jobId: `job-${id}`,
  companyKey: BOARD,
  ats: 'greenhouse',
  externalId: id,
  title: `Engineer ${id}`,
  locations: [{ text: 'London, UK', city: 'London', country: 'GB' }],
  jobUrl: `https://${HOST}/jobs/${id}`,
  method: 'ats_feed',
  ...over,
});
const page = (ids: string[], over: Record<string, unknown> = {}) => ({
  jobs: ids.map((id) => listed(id)),
  skipped: 0,
  complete: true,
  ...over,
});
const httpError = (
  code: 'blocked' | 'http_error',
  status: number,
  retryAfter?: string,
  host = HOST,
) =>
  Object.assign(new FetchError(code, false), {
    http: { status, retryAfter: retryAfter ?? null, challenge: false, host },
  });

const ON = {
  enabled: true,
  adapters: { greenhouse: { enabled: true } },
  maxBoards: 10,
  launched: { fields: [], countries: [] },
} as unknown as CatalogSwitches;

interface World {
  board?: Partial<CatalogBoard>;
  /** What each URL answers: a page, an error to throw, or several in turn. */
  answers?: Record<string, unknown>;
  robots?: unknown;
  jobs?: CatalogJob[];
  switches?: CatalogSwitches;
  ended?: 'ended' | 'status_kept' | 'lost';
  hour?: { visits: number; formatFailures: number; failedBoards: number; tripped?: boolean };
}

function world(given: World = {}) {
  let clock = NOW;
  const board = {
    boardKey: BOARD,
    adapter: 'greenhouse',
    ref: { ats: 'greenhouse' },
    lane: HOST,
    name: 'Acme',
    status: 'ok',
    tier: 'daily',
    visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'schedule', queuedAt: iso(NOW) },
    nextVisitAt: iso(NOW),
    failures: 0,
    counts: { open: 0, detailsWanted: 0 },
    discoveredBy: 'seed',
    discoveredAt: iso(NOW - 30 * DAY),
    schemaVersion: 1,
    ...given.board,
  } as CatalogBoard;
  const jobs = new Map((given.jobs ?? []).map((job) => [job.jobId, job]));
  const files = {
    place: undefined as unknown,
    pending: undefined as unknown,
    pages: undefined as string | undefined,
  };
  /** #381: the descriptions stored, by job. */
  const texts = new Map<string, string | Error>();
  const cache = new Map<string, string>();
  const calls = {
    requests: [] as string[],
    sleeps: [] as number[],
    noted: [] as string[],
    timeouts: [] as string[],
    backOff: [] as string[],
    ended: [] as VisitEndWrite[],
    counted: [] as { boardKey: string; formatFailure: boolean }[],
    tripped: [] as string[],
    saved: [] as CatalogJob[],
    deleted: [] as string[],
    logs: [] as [string, string][],
    continued: [] as string[],
    fileReads: [] as string[],
    /** #572: the adapter each fetcher was made for. */
    readBy: [] as string[],
  };
  const turns = new Map<string, number>();
  const answer = (url: string) => {
    const given_ = given.answers?.[url];
    if (!Array.isArray(given_)) return given_;
    const turn = turns.get(url) ?? 0;
    turns.set(url, turn + 1);
    return given_[Math.min(turn, given_.length - 1)];
  };
  const ours = (own: { visitId: string; seq: number }, state: string) =>
    board.visit.state === state &&
    board.visit.visitId === own.visitId &&
    board.visit.seq === own.seq;
  const deps: VisitDeps = {
    boards: { getBoard: async () => board },
    visits: {
      takeVisit: async (_key, own) => {
        if (!ours(own, 'queued')) return false;
        board.visit = { ...board.visit, state: 'running', startedAt: iso(clock) };
        return true;
      },
      continueVisit: async (_key, own, cursor, done = []) => {
        if (given.ended === 'lost' || !ours(own, 'running')) return undefined;
        calls.continued.push(cursor);
        if (done.length > 0) {
          board.detailsRequested = (board.detailsRequested ?? []).filter(
            (id) => !done.includes(id),
          );
        }
        const { startedAt: _, ...visit } = board.visit;
        board.visit = { ...visit, state: 'queued', seq: own.seq + 1, cursor };
        return { visitId: own.visitId, seq: own.seq + 1 };
      },
      endVisit: async (_key, own, end) => {
        if (given.ended === 'lost' || !ours(own, 'running')) return 'lost';
        calls.ended.push(end);
        board.visit = { state: 'idle', seq: own.seq };
        return given.ended ?? 'ended';
      },
      lane: async () =>
        (board as unknown as { laneItem?: { waitUntil?: string; timedOutAt?: string } }).laneItem,
      noteTimeout: async (_host, at) => {
        calls.timeouts.push(at.toISOString());
      },
      clearTimeout: async () => {
        calls.timeouts.push('cleared');
      },
      // A claim holds over the lane as read: this test's visit is alone on it (#452).
      claimRequest: async (_host, _seen, at) => {
        calls.noted.push(at.toISOString());
        const held = board as unknown as { laneItem?: Record<string, unknown> };
        held.laneItem = { ...held.laneItem, lastRequestAt: at.toISOString() };
        return true;
      },
      backOff: async (_host, until) => {
        calls.backOff.push(until.toISOString());
      },
      countVisit: async (_adapter, visit) => {
        calls.counted.push(visit);
        return {
          hour: '2026-12-08T04',
          visits: 1,
          formatFailures: 0,
          failedBoards: 0,
          tripped: false,
          ...given.hour,
        };
      },
      tripAdapter: async (adapter) => {
        calls.tripped.push(adapter);
        return true;
      },
      adapterTripped: async () => false,
    },
    jobs: {
      boardJobs: async () => [...jobs.values()],
      saveJob: async (job) => {
        const old = jobs.get(job.jobId);
        if (old && old.rev >= job.rev) return 'stale';
        jobs.set(job.jobId, job);
        calls.saved.push(job);
        return 'written';
      },
    },
    files: {
      savePlace: async (_key, _id, place) => {
        files.place = place;
      },
      readPlace: async () => files.place as never,
      deletePlace: async () => {
        files.place = undefined;
        calls.deleted.push('place');
      },
      savePending: async (_key, pending) => {
        files.pending = pending;
      },
      readPending: async () => files.pending as never,
      deletePending: async () => {
        files.pending = undefined;
        calls.deleted.push('pending');
      },
      readPages: async () => files.pages,
      savePages: async (_key, text) => {
        files.pages = text;
      },
    },
    descriptions: {
      save: async (_key, jobId, text) => {
        texts.set(jobId, text);
      },
      // #517: a file missing reads as none; one the test made fail throws.
      read: async (_key, jobId) => {
        calls.fileReads.push(jobId);
        const text = texts.get(jobId);
        if (text instanceof Error) throw text;
        return text;
      },
    },
    robots: {
      get: async (host) => cache.get(host),
      put: async (host, rules) => {
        cache.set(host, rules);
      },
    },
    switches: async () => given.switches ?? ON,
    costMode: async () => 'normal',
    readers: READERS,
    fetcher: (hooks) => {
      calls.readBy.push(hooks.adapter);
      return {
        fetch: async (url) => {
          await hooks.allows(new URL(url));
          await hooks.beforeRequest(new URL(url));
          calls.requests.push(url);
          const body = answer(url);
          if (body instanceof Error) throw body;
          if (body === undefined) throw new FetchError('not_found', false);
          return { url, text: JSON.stringify(body) };
        },
        fetchRobots: async (url) => {
          await hooks.beforeRequest(new URL(url));
          calls.requests.push(url);
          const robots = given.robots ?? { status: 404, text: '' };
          if (robots instanceof Error) throw robots;
          return {
            truncated: false,
            retryAfter: null,
            host: HOST,
            ...(robots as { status: number; text: string }),
          };
        },
      };
    },
    now: () => new Date(clock),
    sleep: async (ms) => {
      calls.sleeps.push(ms);
      clock += ms;
    },
    log: (level, message) => {
      calls.logs.push([level, message]);
    },
  };
  const message = (seq = board.visit.seq) =>
    JSON.stringify({ boardKey: board.boardKey, visitId: VISIT, seq: String(seq) });
  return {
    deps,
    board,
    jobs,
    files,
    texts,
    cache,
    calls,
    message,
    run: (seq?: number) => runVisit(deps, message(seq)),
    tick: (ms: number) => {
      clock += ms;
    },
    lane: (item: { lastRequestAt?: string; waitUntil?: string; timedOutAt?: string }) => {
      (board as unknown as { laneItem: unknown }).laneItem = item;
    },
  };
}

/** The board's jobs after a first visit that listed these. */
async function visitedOnce(ids: string[], at = NOW - 3 * DAY): Promise<CatalogJob[]> {
  const first = world({ answers: { [LIST]: page(ids) } });
  first.tick(at - NOW);
  await first.run();
  return [...first.jobs.values()];
}

describe('a message that takes nothing (#372)', () => {
  it('drops what is not a visit message, before any write', async () => {
    const w = world();
    const take = vi.spyOn(w.deps.visits, 'takeVisit');
    for (const body of [
      'not json',
      JSON.stringify({ boardKey: BOARD, visitId: 'manual-1', seq: '1' }),
      JSON.stringify({ boardKey: 'LANE#x', visitId: VISIT, seq: '1' }),
      JSON.stringify({ boardKey: BOARD, visitId: VISIT, seq: '0' }),
    ]) {
      await expect(runVisit(w.deps, body)).resolves.toMatchObject({
        outcome: 'dropped',
        why: 'bad_message',
      });
    }
    expect(take).not.toHaveBeenCalled();
  });

  it('drops a copy and a message that is out of date', async () => {
    for (const visit of [
      { state: 'idle', seq: 1 },
      { state: 'queued', seq: 2, visitId: VISIT },
      { state: 'running', seq: 1, visitId: 'another' },
    ]) {
      const w = world({ board: { visit: visit as CatalogBoard['visit'] } });
      await expect(runVisit(w.deps, w.message(1))).resolves.toMatchObject({
        outcome: 'dropped',
        why: 'not_ours',
      });
      expect(w.calls.requests).toEqual([]);
      expect(w.calls.ended).toEqual([]);
    }
  });

  it('lets the queue try again when its own visit is queued but could not be taken', async () => {
    const w = world();
    w.deps.visits.takeVisit = async () => false;
    await expect(w.run()).rejects.toThrow(/Could not take/);
  });
});

describe('reading a board’s list (#372)', () => {
  it('writes a first visit’s jobs, the board’s result and the validator, and counts the visit', async () => {
    const w = world({ answers: { [LIST]: page(['1', '2'], { validator: 'list:abc' }) } });
    const report = await w.run();
    // #383: both are new, and the classifier is not wired yet (#380).
    expect(report).toMatchObject({
      outcome: 'read',
      requests: 2,
      written: 2,
      added: 2,
      unclassified: 2,
      closed: 0,
    });
    // robots.txt first, then the list; each recorded for the lane, a gap apart.
    expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`, LIST]);
    expect(w.calls.sleeps).toEqual([1000]);
    expect(w.calls.noted).toEqual([iso(NOW), iso(NOW + 1000)]);
    expect([...w.jobs.values()].map((job) => [job.jobId, job.firstSeenAt, job.rev])).toEqual([
      ['job-1', iso(NOW), 1],
      ['job-2', iso(NOW), 1],
    ]);
    expect(w.calls.ended).toEqual([
      expect.objectContaining({
        status: 'ok',
        failures: 0,
        open: 2,
        // #380: a list that carries the jobs' text keeps it with the readers' version.
        validator: `r${READERS.version}|list:abc`,
        lastChangeAt: iso(NOW + 1000),
        lastCompleteAt: iso(NOW + 1000),
      }),
    ]);
    expect(w.calls.ended[0]).not.toHaveProperty('pendingClose');
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    expect(w.calls.deleted).toEqual(['place']);
    // The rules it read are kept for the next visit.
    expect(w.cache.has(HOST)).toBe(true);
  });

  it('#387: keeps a seeded board’s first tier on its first visit, and ends the seed', async () => {
    // Added from a list, as the import's check found it: nothing posted for two months.
    const seededChangeAt = iso(NOW - 60 * DAY);
    const w = world({
      board: { status: 'new', tier: 'quiet', seededChangeAt },
      answers: { [LIST]: page(['1', '2']) },
    });
    await w.run();
    expect(w.calls.ended).toEqual([
      expect.objectContaining({
        status: 'ok',
        tier: 'quiet',
        lastCompleteAt: iso(NOW + 1000),
        lastChangeAt: seededChangeAt,
        seededChangeAt: null,
      }),
    ]);
    expect(w.jobs.size).toBe(2);
    // Its own read saw a newer posting than the check did: that one counts.
    const newer = world({
      board: { status: 'new', tier: 'quiet', seededChangeAt },
      answers: {
        [LIST]: page([], {
          jobs: ['1', '2'].map((id) => listed(id, { postedAt: iso(NOW - 2 * DAY) })),
        }),
      },
    });
    await newer.run();
    expect(newer.calls.ended[0]).toMatchObject({ tier: 'hot', lastChangeAt: iso(NOW - 2 * DAY) });
  });

  it('ends on "unchanged" with one request and no job written', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const w = world({
      jobs,
      board: {
        // #380: saved by a read with these readers (else a list with text is read whole).
        listHash: `r${READERS.version}|list:abc`,
        counts: { open: 2, detailsWanted: 0 },
      },
      answers: { [LIST]: page(['1'], { validator: 'list:abc' }) },
    });
    w.cache.set(HOST, '');
    const loads = vi.spyOn(w.deps.jobs, 'boardJobs');
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', requests: 1, written: 0, added: 0, closed: 0 });
    expect(w.calls.saved).toEqual([]);
    expect(w.calls.ended[0]).toMatchObject({ status: 'ok', open: 2, lastCompleteAt: iso(NOW) });
    // One request and one write: the board's stored jobs are not read for it.
    expect(loads).not.toHaveBeenCalled();
    // The saved validator stays as it is.
    expect(w.calls.ended[0]).not.toHaveProperty('validator');
    expect(w.calls.ended[0]).not.toHaveProperty('lastChangeAt');
  });

  it('writes only the differences, and closes what a complete read no longer lists', async () => {
    const jobs = await visitedOnce(['1', '2', '3', '4']);
    const w = world({
      jobs,
      answers: {
        [LIST]: {
          ...page(['1', '2', '3']),
          jobs: [listed('1'), listed('2', { title: 'Staff engineer' }), listed('3'), listed('5')],
        },
      },
    });
    const report = await w.run();
    // #383: one changed, one new.
    expect(report).toMatchObject({ outcome: 'read', written: 2, added: 1, closed: 1, held: 0 });
    expect(w.calls.saved.map((job) => [job.jobId, job.rev, job.closedReason])).toEqual([
      ['job-2', 2, undefined],
      ['job-5', 1, undefined],
      ['job-4', 2, 'not_listed'],
    ]);
    expect(w.jobs.get('job-4')?.ttl).toBe(Math.floor(NOW / 1000) + 14 * 86_400);
    expect(w.calls.ended[0]).toMatchObject({ open: 4, lastChangeAt: expect.any(String) });
  });

  it('closes nothing after a read that did not reach the list’s end', async () => {
    const jobs = await visitedOnce(['1', '2', '3']);
    const w = world({ jobs, answers: { [LIST]: page(['1'], { complete: false }) } });
    const report = await w.run();
    // A list that stops with more to come and nowhere to read it from is a broken feed.
    expect(report).toMatchObject({ outcome: 'failed', why: 'unreadable_feed', closed: 0 });
    expect(w.calls.saved).toEqual([]);
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: true }]);
  });

  it('holds back a mass close, and settles it at the next full read', async () => {
    const jobs = await visitedOnce(['1', '2', '3', '4', '5', '6']);
    const w = world({
      jobs,
      board: { listHash: 'list:old', counts: { open: 6, detailsWanted: 0 } },
      answers: { [LIST]: page([], { validator: 'list:empty' }) },
    });
    const first = await w.run();
    expect(first).toMatchObject({ outcome: 'read', closed: 0, held: 6 });
    expect(w.files.pending).toEqual({
      visitId: VISIT,
      at: expect.any(String),
      jobIds: ['job-1', 'job-2', 'job-3', 'job-4', 'job-5', 'job-6'],
    });
    expect(w.calls.ended[0]).toMatchObject({
      open: 6,
      // The next visit must read the full list.
      validator: null,
      pendingClose: { visitId: VISIT, count: 6 },
    });
    expect(w.calls.ended[0]).not.toHaveProperty('lastCompleteAt');

    // The next visit: two are back, four are still missing and close.
    const next = world({
      jobs: [...w.jobs.values()],
      board: {
        counts: { open: 6, detailsWanted: 0 },
        pendingClose: { visitId: VISIT, at: iso(NOW), count: 6 },
      },
      answers: { [LIST]: page(['1', '2']) },
    });
    next.files.pending = w.files.pending;
    const second = await next.run();
    expect(second).toMatchObject({ outcome: 'read', closed: 4, held: 0 });
    expect(next.calls.ended[0]).toMatchObject({ open: 2, pendingClose: null });
    expect(next.calls.deleted).toEqual(['place', 'pending']);
  });

  it('links a repost to the closed job it replaces, after the complete read', async () => {
    const text = { description: 'Build the things people use.' };
    const first = world({ answers: { [LIST]: { ...page([]), jobs: [listed('1', text)] } } });
    first.tick(-3 * DAY);
    await first.run();
    // Closed a day ago; today the same role with the same text is listed under a new ID.
    const original: CatalogJob = {
      ...(first.jobs.get('job-1') as CatalogJob),
      closedAt: iso(NOW - DAY),
      closedReason: 'not_listed',
      ttl: Math.floor(NOW / 1000) + 13 * 86_400,
      rev: 2,
    };
    const w = world({
      jobs: [original],
      answers: {
        [LIST]: { ...page([]), jobs: [listed('9', { title: 'Engineer 1', ...text })] },
      },
    });
    const report = await w.run();
    // Written once as new, and once more with its link.
    expect(report).toMatchObject({ outcome: 'read', written: 2 });
    expect(w.jobs.get('job-9')).toMatchObject({
      repostOf: 'job-1',
      firstSeenAt: original.firstSeenAt,
      repostSeenAt: iso(NOW),
      rev: 2,
    });
  });
});

describe('jobs a list names without reading them (#391)', () => {
  it('counts a kept job the catalog holds open as listed, and ignores any other', async () => {
    const jobs = await visitedOnce(['1', '2', '3']);
    const w = world({ jobs, answers: { [LIST]: page(['1'], { kept: ['job-2', 'job-9'] }) } });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', written: 0, closed: 1 });
    expect(w.jobs.get('job-2')?.closedAt).toBeUndefined();
    expect(w.jobs.get('job-3')?.closedReason).toBe('not_listed');
    expect(w.jobs.has('job-9')).toBe(false);
  });

  it('tells the adapter which jobs it holds open, and when the board was last read whole', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const closed = jobs.map((job) =>
      job.jobId === 'job-2' ? { ...job, closedAt: iso(NOW - DAY), ttl: NOW / 1000 + DAY } : job,
    );
    const lastCompleteAt = iso(NOW - 2 * DAY);
    const w = world({ jobs: closed, board: { lastCompleteAt }, answers: { [LIST]: page(['1']) } });
    await w.run();
    const ctx = (globalThis as { visitContext?: Record<string, unknown> }).visitContext as {
      heldOpen: (ids: string[]) => Promise<ReadonlySet<string>>;
      since?: Date;
    };
    expect([...(await ctx.heldOpen(['job-1', 'job-2', 'job-7']))]).toEqual(['job-1']);
    expect(ctx.since?.toISOString()).toBe(lastCompleteAt);
  });

  it('never lets kept jobs outweigh unreadable listings: none read, five unreadable fail', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => String(i + 1));
    const jobs = await visitedOnce(ids);
    const kept = ids.map((id) => `job-${id}`);
    const w = world({ jobs, answers: { [LIST]: page([], { kept, skipped: 5 }) } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'unreadable_feed',
      closed: 0,
    });
    // Fewer than five, with kept jobs: the list named something, and the read goes on, unsure.
    const few = world({
      jobs: await visitedOnce(ids),
      answers: { [LIST]: page([], { kept: kept.slice(1), skipped: 1 }) },
    });
    await expect(few.run()).resolves.toMatchObject({ outcome: 'read', closed: 0, held: 1 });
  });

  it('counts the pages an adapter read as listings read, and as moving on', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const w = world({
      jobs,
      answers: {
        // Ten pages read, every one gone, and one unreadable: not "mostly unreadable", and a
        // page that names nothing has still moved on.
        [LIST]: page([], { pagesRead: 10, skipped: 1, complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: page(['1'], { pagesRead: 10 }),
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', held: 1 });
    expect(w.jobs.get('job-2')?.closedAt).toBeUndefined();
  });

  it('holds back what an unsure read misses, though every listing was read', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const w = world({ jobs, answers: { [LIST]: page(['1'], { unsure: true }) } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', closed: 0, held: 1 });
  });

  it('ends blocked when the adapter finds robots.txt disallows the whole board', async () => {
    const w = world({ answers: { [LIST]: { robotsBlocked: true } } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'blocked',
      why: 'blocked_by_robots',
    });
  });

  const unreviewed = { ats: 'greenhouse', unreviewed: true } as unknown as CatalogBoard['ref'];

  it('skips a board nobody reviewed that holds no job, and asks again only in a week', async () => {
    const w = world({ board: { ref: unreviewed }, answers: { [LIST]: page([]) } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'not_reviewed',
      requests: 0,
    });
    // Not at every wave for ever.
    expect(w.calls.ended[0]).toMatchObject({ nextVisitAt: iso(NOW + 7 * DAY) });
    expect(w.calls.ended[0]).not.toHaveProperty('status');
    expect(w.calls.counted).toEqual([]);
  });

  it('blocks a board nobody reviewed that holds open jobs, as a never-read host', async () => {
    const jobs = await visitedOnce(['1']);
    const w = world({
      jobs,
      board: { ref: unreviewed, counts: { open: 1, detailsWanted: 0 } },
      answers: { [LIST]: page([]) },
    });
    // Skipped, its jobs would stay open for ever: blocked, tried weekly, closed after 30 days.
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'blocked',
      why: 'not_reviewed',
      requests: 0,
    });
    expect(w.calls.ended[0]).toMatchObject({ status: 'blocked', lastError: 'not_reviewed' });
    expect(w.jobs.get('job-1')?.closedAt).toBeUndefined();
  });

  it('makes no request for a details or reclassify visit of a board nobody reviewed', async () => {
    // These end before the review check; a step that adds requests to them must move it first.
    for (const reason of ['details', 'reclassify'] as const) {
      const w = world({
        board: { ref: unreviewed, visit: { state: 'queued', seq: 1, visitId: VISIT, reason } },
        answers: { [LIST]: page(['1']) },
      });
      await expect(w.run()).resolves.toMatchObject({ requests: 0 });
      expect(w.calls.requests).toEqual([]);
      // Nor does it write a list visit's result for the board (#381).
      expect(w.calls.ended[0]).not.toHaveProperty('status');
      expect(w.calls.ended[0]).not.toHaveProperty('nextVisitAt');
    }
  });

  it('stops pages read in place: pagesRead with the cursor it was given is no moving on', async () => {
    const same = page([], { pagesRead: 10, complete: false, next: '2' });
    const w = world({ answers: { [LIST]: same, [`https://${HOST}/list?page=2`]: same } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: 'unreadable_feed' });
  });

  it('reads a board over its adapter’s cap as sure, visit after visit, and says so', async () => {
    let jobs = await visitedOnce(['1', '2', '3', '4', '5']);
    let at = NOW;
    for (const gone of ['1', '2', '3']) {
      const left = ['1', '2', '3', '4', '5'].filter((id) => id > gone);
      const w = world({
        jobs,
        answers: {
          // 4 and 5 are past the cap: named as they stand, never read.
          [LIST]: page(
            left.filter((id) => id < '4'),
            {
              kept: ['job-4', 'job-5'],
              overCap: 2,
              validator: `v-${gone}`,
            },
          ),
        },
      });
      w.tick(at - NOW);
      const report = await w.run();
      expect(report).toMatchObject({ outcome: 'read', closed: 1, held: 0 });
      expect(w.jobs.get(`job-${gone}`)?.closedReason).toBe('not_listed');
      for (const id of ['job-4', 'job-5']) expect(w.jobs.get(id)?.closedAt).toBeUndefined();
      // Sure: the validator is kept and the last complete read moves on.
      expect(w.calls.ended[0]).toMatchObject({ validator: `r${READERS.version}|v-${gone}` });
      expect(Date.parse(w.calls.ended[0]?.lastCompleteAt ?? '')).toBeGreaterThanOrEqual(at);
      expect(w.calls.logs).toContainEqual([
        'warn',
        'A catalog board lists more pages than its adapter keeps',
      ]);
      jobs = [...w.jobs.values()];
      at += DAY;
    }
  });

  it('takes a page of nothing but kept jobs as one that moves on', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const w = world({
      jobs,
      answers: {
        [LIST]: page([], { kept: ['job-1', 'job-2'], complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: page([], { kept: ['job-1'] }),
      },
    });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', written: 0, closed: 0 });
  });
});

describe('a long board (#372)', () => {
  const PAGE2 = `https://${HOST}/list?page=2`;
  const long = (jobs: CatalogJob[] = []) =>
    world({
      jobs,
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [PAGE2]: page(['3']),
      },
    });

  it('saves its place and queues itself again once its time is spent', async () => {
    const w = long();
    const read = w.deps.jobs.boardJobs;
    // Reading the stored jobs takes the visit past its 100 seconds.
    w.deps.jobs.boardJobs = async (key) => {
      w.tick(100_000);
      return read(key);
    };
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'continued', written: 2 });
    expect(w.calls.continued).toEqual(['2']);
    expect(w.files.place).toEqual({
      at: iso(NOW),
      seen: ['job-1', 'job-2'],
      changed: true,
      readers: READERS.version,
      unread: 0,
      listed: 2,
    });
    expect(w.board.visit).toMatchObject({ state: 'queued', seq: 2, cursor: '2' });
    // No result yet: only the run that reaches the end writes one, and may close jobs.
    expect(w.calls.ended).toEqual([]);
    expect(w.calls.counted).toEqual([]);
  });

  it('goes on from the saved place with the visit’s one time, and holds back what the read missed', async () => {
    const jobs = await visitedOnce(['1', '2', '8']);
    const w = long(jobs);
    w.board.visit = { ...w.board.visit, seq: 2, cursor: '2' };
    w.files.place = { at: iso(NOW - 150_000), seen: ['job-1', 'job-2'], changed: false };
    w.cache.set(HOST, '');
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', requests: 1, written: 1, closed: 0, held: 1 });
    expect(w.calls.requests).toEqual([PAGE2]);
    // First seen at the visit's time, not this run's.
    expect(w.jobs.get('job-3')?.firstSeenAt).toBe(iso(NOW - 150_000));
    // Listed by the earlier run, so still open.
    expect(w.jobs.get('job-1')?.closedAt).toBeUndefined();
    // Never listed; but a list read over several requests is not one picture of the board (a
    // posting removed meanwhile moves the next one onto a page already read), so it is held
    // back for the next full read to settle.
    expect(w.jobs.get('job-8')?.closedAt).toBeUndefined();
    expect(w.files.pending).toMatchObject({ visitId: VISIT, jobIds: ['job-8'] });
    expect(w.calls.ended[0]).toMatchObject({ pendingClose: { visitId: VISIT, count: 1 } });
    expect(w.calls.deleted).toEqual(['place']);
  });

  it('closes what two paged reads in a row missed, and keeps a job the first only moved past', async () => {
    const jobs = await visitedOnce(['1', '2', '8']);
    const earlier = '5e7d2b9c-0d3f-4c1b-8a6e-1f2a3b4c5d6e';
    const w = long(jobs);
    w.board.pendingClose = { visitId: earlier, at: iso(NOW - DAY), count: 2 };
    w.files.pending = { visitId: earlier, at: iso(NOW - DAY), jobIds: ['job-2', 'job-8'] };
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', written: 1, closed: 1, held: 0 });
    // Missed by both reads: gone. Missed by the first only: it had moved, and stays open.
    expect(w.jobs.get('job-8')?.closedReason).toBe('not_listed');
    expect(w.jobs.get('job-2')?.closedAt).toBeUndefined();
    expect(w.calls.ended[0]).toMatchObject({ pendingClose: null });
  });

  it('reads a page again whose jobs the saved place already holds', async () => {
    // The run before saved its place (pages 1 and 2 seen) and failed before it could queue
    // itself again: the board still says page 2.
    const w = world({
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [PAGE2]: page(['3'], { complete: false, next: '3' }),
        [`https://${HOST}/list?page=3`]: page(['4']),
      },
    });
    w.board.visit = { ...w.board.visit, seq: 2, cursor: '2' };
    w.files.place = {
      at: iso(NOW - 150_000),
      seen: ['job-1', 'job-2', 'job-3'],
      changed: true,
    };
    w.cache.set(HOST, '');
    // Not "a list that does not move on": this run was given page 2 once.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', requests: 2 });
  });

  it('reads the list from its start when the saved place is gone', async () => {
    const w = long();
    w.board.visit = { ...w.board.visit, seq: 2, cursor: '2' };
    await w.run();
    expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`, LIST, PAGE2]);
    expect(w.jobs.size).toBe(3);
  });

  it('removes its place when the visit was taken back before it could continue', async () => {
    const w = world({
      ended: 'lost',
      answers: { [LIST]: page(['1'], { complete: false, next: '2' }) },
    });
    const read = w.deps.jobs.boardJobs;
    w.deps.jobs.boardJobs = async (key) => {
      w.tick(100_000);
      return read(key);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'lost' });
    expect(w.files.place).toBeUndefined();
  });
});

describe('a long read ended early (#444)', () => {
  const PAGE2 = `https://${HOST}/list?page=2`;
  const PAGE3 = `https://${HOST}/list?page=3`;
  const EARLIER = '5e7d2b9c-0d3f-4c1b-8a6e-1f2a3b4c5d6e';
  const LATER = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const throttled = () => httpError('http_error', 429);

  /** A world whose place files are kept by visit, as in S3, and whose board takes each end. */
  function keyed(w: ReturnType<typeof world>) {
    const places = new Map<string, unknown>();
    w.deps.files.savePlace = async (_key, id, place) => {
      places.set(id, place);
    };
    w.deps.files.readPlace = async (_key, id) => places.get(id) as never;
    w.deps.files.deletePlace = async (_key, id) => {
      places.delete(id);
    };
    const end = w.deps.visits.endVisit;
    w.deps.visits.endVisit = async (key, own, write) => {
      const ended = await end(key, own, write);
      if (write.resume === null) delete w.board.resume;
      else if (write.resume !== undefined) w.board.resume = write.resume;
      return ended;
    };
    /** Queues the board's next visit, `hours` later, and runs it. */
    const wave = (visitId: string, hours: number) => {
      w.tick(hours * 3_600_000);
      const seq = w.board.visit.seq + 1;
      w.board.visit = { state: 'queued', seq, visitId, reason: 'schedule', queuedAt: iso(NOW) };
      return runVisit(w.deps, JSON.stringify({ boardKey: BOARD, visitId, seq: String(seq) }));
    };
    return { places, wave };
  }

  it('keeps the place of a read a 429 stopped, for the next visit', async () => {
    const w = world({
      answers: { [LIST]: page(['1', '2'], { complete: false, next: '2' }), [PAGE2]: throttled() },
    });
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now', written: 2 });
    expect(w.calls.ended[0]?.resume).toEqual({ visitId: VISIT, cursor: '2', from: iso(NOW) });
    expect(w.files.place).toMatchObject({ at: iso(NOW), seen: ['job-1', 'job-2'] });
    expect(w.calls.deleted).not.toContain('place');
  });

  it('goes on where the last visit stopped, dates its new jobs now, and holds back its misses', async () => {
    const jobs = await visitedOnce(['1', '2', '8']);
    const w = world({ jobs, answers: { [LIST]: page(['1', '2']), [PAGE2]: page(['3']) } });
    const { places } = keyed(w);
    w.cache.set(HOST, '');
    const from = iso(NOW - 12 * 3_600_000);
    w.board.resume = { visitId: EARLIER, cursor: '2', from };
    places.set(EARLIER, { at: from, seen: ['job-1', 'job-2'], changed: true });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', written: 1, closed: 0, held: 1 });
    // Only the page the last visit never reached.
    expect(w.calls.requests).toEqual([PAGE2]);
    // First seen by this visit, so dated with its time, not the earlier visit's.
    expect(w.jobs.get('job-3')?.firstSeenAt).toBe(iso(NOW));
    // A read made in two halves is not sure: job 8 is held back, not closed.
    expect(w.jobs.get('job-8')?.closedAt).toBeUndefined();
    expect(w.files.pending).toMatchObject({ visitId: VISIT, jobIds: ['job-8'] });
    // The place is used up: the board forgets it, and its file is removed.
    expect(w.calls.ended[0]?.resume).toBeNull();
    expect(places.size).toBe(0);
  });

  it('completes a read of a board that throttles every visit part-way, in a few waves', async () => {
    const w = world({
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [PAGE2]: [throttled(), page(['3', '4'], { complete: false, next: '3' })],
        [PAGE3]: [throttled(), page(['5'])],
      },
    });
    const { places, wave } = keyed(w);
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
    await expect(wave(EARLIER, 11)).resolves.toMatchObject({ outcome: 'not_now' });
    const third = await wave(LATER, 13);
    // Before #444 every wave read page 1 again and met the same 429.
    expect(third).toMatchObject({ outcome: 'read', requests: 1 });
    expect(w.calls.requests.filter((url) => url === LIST)).toHaveLength(1);
    expect([...w.jobs.keys()].sort()).toEqual(['job-1', 'job-2', 'job-3', 'job-4', 'job-5']);
    expect(w.board.resume).toBeUndefined();
    expect(places.size).toBe(0);
  });

  it('reads the list from its start when the kept place is too old', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    const { places } = keyed(w);
    w.cache.set(HOST, '');
    const from = iso(NOW - RESUME_MAX_MS);
    w.board.resume = { visitId: EARLIER, cursor: '2', from };
    places.set(EARLIER, { at: from, seen: ['job-9'], changed: false });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
    expect(w.calls.requests).toEqual([LIST]);
    expect(w.calls.ended[0]?.resume).toBeNull();
  });

  it('keeps the read’s first time however often it is stopped, so the bound holds', async () => {
    const w = world({ answers: { [PAGE2]: throttled() } });
    const { places } = keyed(w);
    w.cache.set(HOST, '');
    const from = iso(NOW - RESUME_MAX_MS + 60_000);
    w.board.resume = { visitId: EARLIER, cursor: '2', from };
    places.set(EARLIER, { at: from, seen: ['job-1'], changed: false });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
    // Kept again, still from the read's first page: the next wave finds it too old.
    expect(w.calls.ended[0]?.resume).toEqual({ visitId: VISIT, cursor: '2', from });
    expect(places.get(VISIT)).toMatchObject({ at: iso(NOW), from, seen: ['job-1'] });
    expect(places.has(EARLIER)).toBe(false);
  });

  it('reads the list from its start when the kept place’s file is gone', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    keyed(w);
    w.cache.set(HOST, '');
    w.board.resume = { visitId: EARLIER, cursor: '2', from: iso(NOW - 3_600_000) };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
    expect(w.calls.requests).toEqual([LIST]);
  });

  it('keeps no place for a read that failed', async () => {
    const w = world({ answers: { [PAGE2]: httpError('http_error', 500) } });
    const { places } = keyed(w);
    w.cache.set(HOST, '');
    w.board.resume = { visitId: EARLIER, cursor: '2', from: iso(NOW - DAY) };
    places.set(EARLIER, { at: iso(NOW - DAY), seen: ['job-1'], changed: false });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed' });
    expect(w.calls.requests).toEqual([PAGE2]);
    expect(w.calls.ended[0]?.resume).toBeNull();
    expect(places.size).toBe(0);
  });
});

describe('a message delivered again (#372)', () => {
  it('takes over its own running visit and writes nothing twice', async () => {
    const w = world({ answers: { [LIST]: page(['1', '2']) } });
    // The first delivery wrote the jobs and then failed before the board's result.
    const end = w.deps.visits.endVisit;
    w.deps.visits.endVisit = async () => {
      throw new Error('DynamoDB is not answering');
    };
    await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
    expect(w.board.visit.state).toBe('running');
    w.deps.visits.endVisit = end;
    w.tick(60_000);
    const report = await runVisit(w.deps, w.message(1));
    // #383: and counts no job as new twice.
    expect(report).toMatchObject({ outcome: 'read', written: 0, added: 0, closed: 0 });
    // It wrote nothing itself, but the visit changed the board: its result says so.
    expect(w.calls.ended[0]).toMatchObject({
      open: 2,
      tier: 'hot',
      lastChangeAt: iso(NOW + 61_000),
    });
    // The same first-seen date as the first delivery gave: the time the visit was taken.
    expect([...w.jobs.values()].map((job) => [job.firstSeenAt, job.rev])).toEqual([
      [iso(NOW), 1],
      [iso(NOW), 1],
    ]);
    expect(w.calls.ended).toHaveLength(1);
  });

  it('carries what its first delivery wrote into a result that makes no request', async () => {
    const w = world({ answers: { [LIST]: page(['1', '2']) } });
    const end = w.deps.visits.endVisit;
    w.deps.visits.endVisit = async () => {
      throw new Error('DynamoDB is not answering');
    };
    await expect(w.run()).rejects.toThrow();
    w.deps.visits.endVisit = end;
    // Switched off before the message came back.
    w.deps.switches = async () => ({ ...ON, enabled: false });
    await expect(runVisit(w.deps, w.message(1))).resolves.toMatchObject({ outcome: 'skipped' });
    expect(w.calls.ended[0]).toMatchObject({ open: 2, validator: null });
    expect(w.calls.ended[0]).toHaveProperty('lastChangeAt');
  });

  it('never takes another visit’s held-back jobs for the ones the board names', async () => {
    // The visit before held back 4 of 10. This one found none listed: its first delivery
    // closed those 4, held the other 6 and wrote its own file, then failed before the board's
    // result. The board still names the earlier visit's pending close.
    const ids = ['1', '2', '3', '4', '5', '6'];
    const jobs = await visitedOnce(ids);
    const earlier = '5e7d2b9c-0d3f-4c1b-8a6e-1f2a3b4c5d6e';
    const w = world({
      jobs,
      board: {
        counts: { open: 6, detailsWanted: 0 },
        pendingClose: { visitId: earlier, at: iso(NOW - DAY), count: 4 },
        visit: { state: 'running', seq: 1, visitId: VISIT, startedAt: iso(NOW - 120_000) },
      },
      answers: { [LIST]: page([]) },
    });
    w.files.pending = {
      visitId: VISIT,
      at: iso(NOW - 120_000),
      jobIds: ids.map((id) => `job-${id}`),
    };
    const report = await w.run();
    // Held again, not closed: the file is this visit's own, not what the board's pending
    // close means.
    expect(report).toMatchObject({ outcome: 'read', closed: 0, held: 6 });
    expect(w.calls.ended[0]).toMatchObject({ open: 6, pendingClose: { visitId: VISIT, count: 6 } });
  });

  it('refuses a message that arrived outside its board’s lane', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    await expect(runVisit(w.deps, w.message(), { group: 'another.example.test' })).rejects.toThrow(
      /arrived in the lane another\.example\.test/,
    );
    expect(w.calls.requests).toEqual([]);
    // Delivered again in its own lane, it goes on.
    await expect(runVisit(w.deps, w.message(), { group: HOST })).resolves.toMatchObject({
      outcome: 'read',
    });
  });

  it('takes a write the store calls stale for its own, sent twice', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    const save = w.deps.jobs.saveJob;
    // The first send landed and its answer was lost; the SDK's second finds the job stored.
    w.deps.jobs.saveJob = async (job) => {
      await save(job);
      return 'stale';
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', written: 1 });
    expect(w.calls.ended[0]).toMatchObject({ open: 1 });
    expect(w.calls.ended[0]).toHaveProperty('lastChangeAt');
  });

  it('throws what nobody expected, so the queue delivers the message again', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.deps.jobs.saveJob = async () => {
      throw new Error('Throttled');
    };
    await expect(w.run()).rejects.toThrow('Throttled');
    expect(w.calls.ended).toEqual([]);
  });
});

describe('a visit that makes no request (#372)', () => {
  it('closes an opted-out board’s open jobs, whatever the switches say', async () => {
    const jobs = await visitedOnce(['1', '2']);
    const w = world({
      jobs,
      switches: { ...ON, enabled: false },
      board: {
        status: 'opted_out',
        pendingClose: { visitId: VISIT, at: iso(NOW), count: 2 },
        visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'close' },
      },
    });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'closed_out', requests: 0, closed: 2 });
    expect([...w.jobs.values()].map((job) => job.closedReason)).toEqual([
      'board_opted_out',
      'board_opted_out',
    ]);
    expect(w.calls.ended[0]).toMatchObject({ open: 0, validator: null, pendingClose: null });
    expect(w.calls.ended[0]).not.toHaveProperty('status');
    expect(w.calls.counted).toEqual([]);
    expect(w.calls.deleted).toEqual(['place', 'pending']);
  });

  it('skips a board that may not be visited now, and moves its visit to the next wave', async () => {
    const cases: [World, string][] = [
      [{ board: { status: 'paused' } }, 'paused'],
      [{ board: { status: 'removed' } }, 'removed'],
      [{ switches: { ...ON, enabled: false } }, 'catalog_off'],
      [{ switches: { ...ON, adapters: {} } as CatalogSwitches }, 'adapter_off'],
      [{ board: { adapter: 'nobody' } }, 'no_adapter'],
      [
        { board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'close' } } },
        'not_opted_out',
      ],
    ];
    for (const [given, why] of cases) {
      const w = world(given);
      await expect(w.run()).resolves.toMatchObject({ outcome: 'skipped', why, requests: 0 });
      expect(w.calls.ended).toHaveLength(1);
      expect(Date.parse(w.calls.ended[0]?.nextVisitAt ?? '')).toBeGreaterThan(NOW);
      expect(w.calls.ended[0]).not.toHaveProperty('failures');
      expect(w.calls.counted).toEqual([]);
    }
  });

  it('never makes a request for the dev test route’s boards, with every switch on', async () => {
    const w = world({
      board: { boardKey: 'greenhouse:jd-test-0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10' },
      answers: { [LIST]: page(['1']) },
    });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'test_board',
      requests: 0,
    });
    expect(Date.parse(w.calls.ended[0]?.nextVisitAt ?? '')).toBeGreaterThan(NOW);
  });

  it('reads a test board through the fake board only, whatever the switches, but not while the cost mode is paused (#373)', async () => {
    const slug = 'jd-test-0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10';
    const site = 'site.example.test';
    const url = `https://${site}/test-site/catalog/${slug}`;
    const feed = {
      jobs: [
        {
          id: 101,
          company_name: 'Example Test Co',
          title: 'Backend Engineer',
          location: { name: 'Pune, India' },
          updated_at: '2026-12-01T10:00:00Z',
          absolute_url: `https://job-boards.greenhouse.io/${slug}/jobs/101`,
        },
      ],
    };
    const w = world({
      board: {
        boardKey: `greenhouse:${slug}`,
        ref: { ats: 'greenhouse', slug },
        lane: site,
        status: 'new',
      },
      answers: { [url]: feed },
    });
    w.deps.switches = async () => CATALOG_OFF;
    w.deps.fixture = fixtureAdapter(new URL(`https://${site}/`));
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', requests: 2 });
    // Its own site only (robots.txt, then the list), and the job saved, open.
    expect(w.calls.requests).toEqual([`https://${site}/robots.txt`, url]);
    expect(w.calls.saved.map((j) => [j.externalId, j.title, j.closedAt])).toEqual([
      ['101', 'Backend Engineer', undefined],
    ]);
    expect(w.calls.ended[0]).toMatchObject({ status: 'ok' });
    // Counted as the fixture's, never as a real adapter's.
    expect(w.calls.counted).toHaveLength(1);
    // The stack's cost mode still holds.
    const paused = world({
      board: { boardKey: `greenhouse:${slug}`, ref: { ats: 'greenhouse', slug }, lane: site },
      answers: { [url]: feed },
    });
    paused.deps.costMode = async () => 'paused';
    paused.deps.fixture = w.deps.fixture;
    await expect(paused.run()).resolves.toMatchObject({ why: 'cost_paused', requests: 0 });
  });

  it('skips while the adapter is tripped or the cost mode is paused', async () => {
    const tripped = world();
    tripped.deps.visits.adapterTripped = async () => true;
    await expect(tripped.run()).resolves.toMatchObject({ why: 'adapter_tripped', requests: 0 });
    const paused = world();
    paused.deps.costMode = async () => 'paused';
    await expect(paused.run()).resolves.toMatchObject({ why: 'cost_paused', requests: 0 });
  });

  it('asks nothing of a host that told an earlier visit to wait', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.lane({ waitUntil: iso(NOW + 60_000) });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'skipped', why: 'lane_waiting' });
    expect(w.calls.requests).toEqual([]);
    // It says nothing of the board: no "not now" is counted against it.
    expect(w.calls.ended[0]).not.toHaveProperty('notNows');
  });
});

describe('descriptions (#381)', () => {
  const IT_ON = {
    ...ON,
    launched: { fields: ['it'], countries: ['GB'] },
  } as unknown as CatalogSwitches;
  const TEXT =
    'Build services in TypeScript on AWS.\nRecruiter: Jane Doe\nQuestions? Call +1 555 010 0199 any day.';
  const STORED = 'Build services in TypeScript on AWS.\nQuestions? Call any day.';
  const posting = (id: string) => `https://${HOST}/posting/${id}`;
  /** A stored open job of the board, of a launched field, waiting for its text. */
  const waitingJob = (id: string, over: Partial<CatalogJob> = {}): CatalogJob =>
    ({
      boardKey: BOARD,
      jobId: `job-${id}`,
      title: `Engineer ${id}`,
      jobUrl: `https://${HOST}/jobs/${id}`,
      externalId: id,
      contentHash: 'c',
      locations: [{ text: 'London, UK', city: 'London', country: 'GB' }],
      countries: ['GB'],
      field: 'it',
      occ: { method: 'none', confidence: 0 },
      classifierVersion: 1,
      firstSeenAt: iso(NOW - DAY),
      changedAt: iso(NOW - DAY),
      rev: 1,
      dupKey: `acme|engineer ${id}|london`,
      detail: { state: 'wanted' },
      source: { adapter: 'greenhouse' },
      schemaVersion: 1,
      ...over,
    }) as CatalogJob;

  it('stores the text a list carries for a wanted job, scrubbed, with its facts', async () => {
    // The classifier is not wired yet (#380): every listed job is `unclassified`, so only a
    // person's request makes one wanted here.
    const w = world({
      switches: IT_ON,
      board: { detailsRequested: ['job-1'] },
      answers: {
        [LIST]: {
          ...page(['1', '2']),
          jobs: [listed('1', { description: TEXT }), listed('2', { description: TEXT })],
        },
      },
    });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', texts: { stored: 1, gone: 0, failed: 0 } });
    expect([...w.texts]).toEqual([['job-1', STORED]]);
    expect(w.jobs.get('job-1')).toMatchObject({
      detail: { state: 'fetched' },
      descriptionHash: descriptionHash(TEXT),
      rev: 1,
    });
    expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'not_needed' });
    expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 0, detailsDone: ['job-1'] });
  });

  it('reads the full list, never "unchanged", while a list-carried text is waiting', async () => {
    const w = world({
      board: { listHash: 'list:same', detailsRequested: ['job-1'] },
      jobs: [waitingJob('1', { detail: { state: 'not_needed' }, field: 'unclassified' })],
      answers: {
        [LIST]: {
          ...page(['1']),
          jobs: [listed('1', { description: TEXT })],
          validator: 'list:same',
        },
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 1 } });
    expect(w.texts.get('job-1')).toBe(STORED);
  });

  // #517: a job wanted for a new field's facts whose stored file is missing waits for the list's
  // text: on a list that carries the texts, no "unchanged" may pass it.
  it('reads the list whole for a kept job whose file is found missing before the read', async () => {
    const w = world({
      switches: IT_ON,
      board: {
        listHash: `r${READERS.version}|list:same`,
        counts: { open: 1, detailsWanted: 1 },
      },
      jobs: [waitingJob('1', { descriptionHash: 'h', detail: { state: 'wanted', kept: true } })],
      answers: {
        [LIST]: {
          ...page(['1']),
          jobs: [listed('1', { description: TEXT })],
          validator: 'list:same',
        },
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 1 } });
    expect(w.calls.fileReads).toEqual(['job-1']);
    expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'fetched' });
    expect(w.texts.get('job-1')).toBe(STORED);
  });

  it('serves nothing for a kept job whose file is missing and whose listing has no text', async () => {
    const w = world({
      switches: IT_ON,
      board: { listHash: `r${READERS.version}|list:same`, counts: { open: 1, detailsWanted: 1 } },
      jobs: [waitingJob('1', { descriptionHash: 'h', detail: { state: 'wanted', kept: true } })],
      answers: { [LIST]: { ...page(['1']), validator: 'list:same' } },
    });
    await w.run();
    expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
  });

  it('leaves a kept job whose file is missing as it was when the list cannot be read', async () => {
    const kept = waitingJob('1', { descriptionHash: 'h', detail: { state: 'wanted', kept: true } });
    const w = world({
      switches: IT_ON,
      board: { listHash: `r${READERS.version}|list:same`, counts: { open: 1, detailsWanted: 1 } },
      jobs: [kept],
      answers: { [LIST]: { broken: true } },
    });
    await w.run();
    // Not plain `wanted` behind a saved validator: the next visit finds it missing again, and
    // reads the list whole for it.
    expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'wanted', kept: true });
  });

  it('saves no validator after a read that left a kept job whose file is missing', async () => {
    const engineer = listed('1', {
      title: 'Senior Software Engineer',
      description: 'We use Python on AWS.',
    });
    const answers = { [LIST]: { ...page([]), jobs: [engineer], validator: 'v1' } };
    const first = world({ switches: IT_ON, answers });
    await first.run();
    const fetched = first.jobs.get('job-1') as CatalogJob;
    expect(fetched).toMatchObject({ field: 'it', detail: { state: 'fetched' } });
    // As stored while it was another field, and its file lost.
    const { facets: _, ...other } = fetched;
    const second = world({
      switches: IT_ON,
      jobs: [{ ...other, field: 'unclassified' }],
      answers,
    });
    await second.run();
    expect(second.calls.fileReads).toEqual(['job-1']);
    expect(second.jobs.get('job-1')).toMatchObject({ field: 'it', detail: { state: 'wanted' } });
    expect(second.calls.ended[0]).toMatchObject({ validator: null });
    // The next visit reads the list whole, and takes its text from it.
    const third = world({
      switches: IT_ON,
      jobs: [second.jobs.get('job-1') as CatalogJob],
      answers,
    });
    await third.run();
    expect(third.jobs.get('job-1')).toMatchObject({
      detail: { state: 'fetched' },
      facets: { skills: ['Python', 'AWS'] },
    });
    expect(third.texts.get('job-1')).toBe('We use Python on AWS.');
  });

  it('settles a request for a job the list names without reading it (#391)', async () => {
    const w = world({
      board: { detailsRequested: ['job-2'] },
      jobs: [
        waitingJob('1', { detail: { state: 'not_needed' }, field: 'unclassified' }),
        waitingJob('2', { detail: { state: 'not_needed' }, field: 'unclassified' }),
      ],
      answers: {
        [LIST]: { ...page(['1'], { kept: ['job-2'] }), jobs: [listed('1', { description: TEXT })] },
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { gone: 0 } });
    // Not marked gone: its text comes when its page is read again.
    expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'not_needed' });
    expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 0, detailsDone: ['job-2'] });
  });

  it('settles a request when its run continues, so a later run need not know of it', async () => {
    const w = world({
      board: { detailsRequested: ['job-1', 'job-3'] },
      // job-3 is listed on a later page: its request stays for the run that reads it.
      jobs: [waitingJob('3', { detail: { state: 'not_needed' }, field: 'unclassified' })],
      answers: {
        [LIST]: {
          ...page(['1', '2'], { complete: false, next: '2' }),
          jobs: [listed('1', { description: TEXT }), listed('2')],
        },
      },
    });
    const save = w.deps.descriptions.save;
    w.deps.descriptions.save = async (...args) => {
      await save(...args);
      w.tick(VISIT_BUDGET_MS);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', texts: { stored: 1 } });
    expect(w.board.detailsRequested).toEqual(['job-3']);
    // A closed job's request stays for the visit's end: a later page may list it again.
    const closed = world({
      board: { detailsRequested: ['job-1', 'job-4'] },
      jobs: [waitingJob('4', { closedAt: iso(NOW - DAY), ttl: Math.floor(NOW / 1000) })],
      answers: {
        [LIST]: {
          ...page(['1', '2'], { complete: false, next: '2' }),
          jobs: [listed('1', { description: TEXT }), listed('2')],
        },
      },
    });
    const saveClosed = closed.deps.descriptions.save;
    closed.deps.descriptions.save = async (...args) => {
      await saveClosed(...args);
      closed.tick(VISIT_BUDGET_MS);
    };
    await expect(closed.run()).resolves.toMatchObject({ outcome: 'continued' });
    expect(closed.board.detailsRequested).toEqual(['job-4']);
  });

  it('a details visit after a launch takes the texts of older jobs from the list (#974)', async () => {
    const w = world({
      switches: IT_ON,
      board: {
        visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
        listHash: 'list:same',
      },
      jobs: [waitingJob('1', { detail: { state: 'not_needed' } })],
      answers: {
        [LIST]: {
          ...page(['1']),
          jobs: [
            listed('1', {
              title: 'Software Engineer',
              description: TEXT,
            }),
          ],
        },
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 1 } });
    expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'fetched' });
    expect(w.calls.ended[0]).toMatchObject({ launchedFor: 'it:GB', detailsWanted: 0 });
  });

  it('a list visit removes the mark of a launch that is over, and keeps one that is not (#974)', async () => {
    const ended = async (switches: CatalogSwitches, launchedFor?: string) => {
      const w = world({
        switches,
        board: launchedFor === undefined ? {} : { launchedFor },
        answers: { [LIST]: page(['1']) },
      });
      await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
      return w.calls.ended[0];
    };
    // Jobs stored while nothing is launched want no text: the same launch later marks them.
    expect(await ended(ON, 'it:GB')).toMatchObject({ launchedFor: null });
    expect(await ended(IT_ON, 'it:GB,US')).toMatchObject({ launchedFor: null });
    expect(await ended(IT_ON, 'it:GB')).not.toHaveProperty('launchedFor');
    expect(await ended(ON)).not.toHaveProperty('launchedFor');
  });

  it('queues a details visit for a list-carried request its time did not reach', async () => {
    const w = world({
      board: { detailsRequested: ['job-1', 'job-2'] },
      answers: {
        [LIST]: {
          ...page(['1', '2']),
          jobs: [listed('1', { description: TEXT }), listed('2', { description: TEXT })],
          validator: 'list:x',
        },
      },
    });
    const save = w.deps.descriptions.save;
    w.deps.descriptions.save = async (...args) => {
      await save(...args);
      w.tick(VISIT_BUDGET_MS);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 1 } });
    expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1'], queueDetails: true });
    // Saved with no validator: the next read of the list gives the text it left.
    expect(w.calls.ended[0]?.validator).toBeNull();
  });

  it('queues no details visit when only jobs nobody asked for were settled', async () => {
    const w = world({
      board: { detailsRequested: ['job-1'] },
      jobs: [
        waitingJob('1', { detail: { state: 'not_needed' }, field: 'unclassified' }),
        waitingJob('2', { detail: { state: 'wanted' } }),
      ],
      answers: {
        [LIST]: {
          ...page(['1', '2']),
          jobs: [listed('1', { description: TEXT }), listed('2')],
        },
      },
    });
    // The requested job's text cannot be stored; the other job is settled (it has none).
    w.deps.descriptions.save = async () => {
      throw new Error('SlowDown');
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { failed: 1 } });
    expect(w.calls.ended[0]?.queueDetails).toBeUndefined();
  });

  it('settles a request for a list-carried text of a job the whole list no longer names', async () => {
    const w = world({
      switches: IT_ON,
      board: { counts: { open: 10, detailsWanted: 1 }, detailsRequested: ['job-3'] },
      // Eight of ten gone at once: the mass-close guard holds them open.
      jobs: Array.from({ length: 10 }, (_, i) =>
        waitingJob(String(i + 1), { detail: { state: i === 2 ? 'wanted' : 'fetched' } }),
      ),
      answers: { [LIST]: page(['1', '2']) },
    });
    await expect(w.run()).resolves.toMatchObject({ held: 8 });
    // Still wanted: listed again, its text comes with the list.
    expect(w.jobs.get('job-3')?.detail).toEqual({ state: 'wanted' });
    expect(w.jobs.get('job-3')?.closedAt).toBeUndefined();
    expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 1, detailsDone: ['job-3'] });
  });

  it('settles a requested job its list gives no text for', async () => {
    const w = world({
      board: { detailsRequested: ['job-1', 'job-2'] },
      jobs: [
        waitingJob('1', { detail: { state: 'not_needed' }, field: 'unclassified' }),
        waitingJob('2', { detail: { state: 'not_needed' }, field: 'unclassified' }),
      ],
      answers: {
        [LIST]: { ...page(['1', '2']), jobs: [listed('1'), listed('2', { description: TEXT })] },
      },
    });
    await w.run();
    expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
    expect(w.jobs.get('job-2')?.detail).toEqual({
      state: 'fetched',
      settledAt: expect.any(String),
    });
    expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1', 'job-2'] });
  });

  describe('on a board whose list has none', () => {
    it('fetches each waiting posting after the list, in the lane, and stores its text', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { counts: { open: 2, detailsWanted: 2 }, listHash: 'list:same' },
          jobs: [waitingJob('1'), waitingJob('2', { changedAt: iso(NOW - 2 * DAY) })],
          answers: {
            [LIST]: { unchanged: true },
            [posting('1')]: { description: TEXT },
            [posting('2')]: { description: 'Python and Kubernetes.' },
          },
        });
        const report = await w.run();
        expect(report).toMatchObject({ outcome: 'read', texts: { stored: 2 } });
        // The list, then the oldest change first; each after the gap.
        expect(w.calls.requests).toEqual([
          `https://${HOST}/robots.txt`,
          LIST,
          posting('2'),
          posting('1'),
        ]);
        expect(w.calls.sleeps.every((ms) => ms === 1000)).toBe(true);
        expect(w.texts.get('job-1')).toBe(STORED);
        expect(w.jobs.get('job-1')).toMatchObject({
          detail: { state: 'fetched' },
          facets: { skills: ['TypeScript', 'AWS'] },
          descriptionHash: descriptionHash(TEXT),
          rev: 2,
        });
        expect(w.jobs.get('job-2')?.facets).toEqual({ skills: ['Python', 'Kubernetes'] });
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 0, detailsDone: [] });
        expect(w.calls.ended[0]?.queueDetails).toBeUndefined();
      } finally {
        adapterMode.inList = true;
      }
    });

    it('a details visit reads no list, settles requests and leaves the board’s result', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2', 'job-3', 'job-gone'],
          },
          jobs: [
            waitingJob('1', { field: 'unclassified', detail: { state: 'not_needed' } }),
            waitingJob('2', { detail: { state: 'not_needed' } }),
            waitingJob('3', { closedAt: iso(NOW - DAY), ttl: Math.floor(NOW / 1000) }),
          ],
          answers: { [posting('1')]: { description: TEXT } },
        });
        const report = await w.run();
        expect(report).toMatchObject({
          outcome: 'described',
          texts: { stored: 1, gone: 1, failed: 0 },
        });
        expect(w.calls.requests).toEqual([
          `https://${HOST}/robots.txt`,
          posting('1'),
          posting('2'),
        ]);
        // An `unclassified` job has no facts to read.
        expect(w.jobs.get('job-1')).toMatchObject({ detail: { state: 'fetched' } });
        expect(w.jobs.get('job-1')?.facets).toBeUndefined();
        // Its posting answered 404: waited for no more.
        expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
        // A closed job keeps its `detail`.
        expect(w.jobs.get('job-3')?.detail).toEqual({ state: 'wanted' });
        expect(w.calls.ended).toEqual([
          { detailsWanted: 0, detailsDone: ['job-1', 'job-2', 'job-3', 'job-gone'] },
        ]);
        expect(w.calls.counted).toEqual([]);
      } finally {
        adapterMode.inList = true;
      }
    });

    it('a details visit after a launch fetches the launched field’s jobs, not a gone one', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: [
            waitingJob('1', { detail: { state: 'not_needed' } }),
            waitingJob('2', { detail: { state: 'not_needed', goneAt: iso(NOW - DAY) } }),
            waitingJob('3', { detail: { state: 'not_needed' }, countries: ['IN'] }),
          ],
          answers: { [posting('1')]: { description: TEXT } },
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 1 },
        });
        expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`, posting('1')]);
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'fetched' });
        expect(w.jobs.get('job-2')?.detail.state).toBe('not_needed');
        expect(w.jobs.get('job-3')?.detail.state).toBe('not_needed');
        // #974: the board records the launch its jobs are marked for.
        expect(w.calls.ended[0]).toMatchObject({ launchedFor: 'it:GB' });
      } finally {
        adapterMode.inList = true;
      }
    });

    it(`marks at most ${LAUNCHED_PER_RUN} jobs a run after a launch, and queues the rest`, async () => {
      adapterMode.inList = false;
      try {
        const ids = Array.from({ length: LAUNCHED_PER_RUN + 1 }, (_, i) => String(i + 1));
        const w = world({
          switches: IT_ON,
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: ids.map((id) => waitingJob(id, { detail: { state: 'not_needed' } })),
          answers: Object.fromEntries(ids.map((id) => [posting(id), { description: TEXT }])),
        });
        await w.run();
        const untouched = [...w.jobs.values()].filter(
          (job) => job.detail.state === 'not_needed' && job.detail.goneAt === undefined,
        );
        expect(untouched).toHaveLength(1);
        expect(w.calls.ended[0]).toMatchObject({ queueDetails: true });
        // #974: not marked for the launch yet.
        expect(w.calls.ended[0]).not.toHaveProperty('launchedFor');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('stops the step, counting nothing, when the lane refuses a slot', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1')],
          answers: { [posting('1')]: { description: TEXT } },
        });
        w.cache.set(HOST, '');
        w.deps.visits.claimRequest = async () => false;
        await expect(w.run()).resolves.toMatchObject({ outcome: 'described', skippedBusy: 1 });
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'wanted' });
      } finally {
        adapterMode.inList = true;
      }
    });

    // #517: a job still served while wanted is now one whose posting was revised (`stale`); one
    // wanted only for its facts (`kept`) reads them from its file, never its posting.
    it('keeps serving the text a job had when its fetch again is given up', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: [
            waitingJob('1', {
              descriptionHash: 'h',
              detail: { state: 'wanted', stale: true, triedAt: iso(NOW - DAY), tries: 2 },
            }),
          ],
          answers: { [posting('1')]: httpError('blocked', 403) },
        });
        await w.run();
        // Its tries kept: a launch does not want it again.
        expect(w.jobs.get('job-1')?.detail).toMatchObject({
          state: 'fetched',
          stale: true,
          tries: 3,
        });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('settles a revised job whose posting gives no text, never to want it again', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: [
            waitingJob('1', { descriptionHash: 'h', detail: { state: 'wanted', stale: true } }),
          ],
          answers: { [posting('1')]: {} },
        });
        await w.run();
        expect(w.jobs.get('job-1')?.detail).toMatchObject({
          state: 'fetched',
          stale: true,
          tries: 3,
        });
      } finally {
        adapterMode.inList = true;
      }
    });

    describe('#517: a revised posting and a new field', () => {
      const R1 = '2026-12-01T00:00:00.000Z';
      const R2 = '2026-12-07T00:00:00.000Z';
      const OLD = 'We use Python on AWS.';
      const NEW = 'We use Go and Kubernetes.';
      /** The listing unrevised: as it was at the first visit. */
      const SAME = { revisedAt: R1 };
      const engineer = (over: Partial<ExtractedJob> = {}) =>
        listed('1', { title: 'Senior Software Engineer', revisedAt: R1, ...over });
      /** A first list visit: the job listed, classified IT, and its text fetched and stored. */
      const fetchedOnce = async (over: Partial<ExtractedJob> = {}) => {
        const w = world({
          switches: IT_ON,
          answers: {
            [LIST]: { ...page([]), jobs: [engineer(over)] },
            [posting('1')]: { description: OLD },
          },
        });
        await w.run();
        const job = w.jobs.get('job-1') as CatalogJob;
        expect(job).toMatchObject({
          field: 'it',
          detail: { state: 'fetched' },
          facets: { skills: ['Python', 'AWS'] },
        });
        return { job, text: w.texts.get('job-1') as string };
      };
      /** The next list visit, the posting revised (`R2`), with the stored job and its file. */
      const later = (
        job: CatalogJob,
        text: string | Error | undefined,
        answers: Record<string, unknown>,
        over: Partial<ExtractedJob> = {},
      ) => {
        const w = world({
          switches: IT_ON,
          jobs: [job],
          answers: {
            [LIST]: { ...page([]), jobs: [engineer({ revisedAt: R2, ...over })] },
            ...answers,
          },
        });
        if (text !== undefined) w.texts.set('job-1', text);
        return w;
      };

      it('keeps serving a revised job’s fetched text, marked waiting, until the new one comes', async () => {
        adapterMode.inList = false;
        try {
          const { job, text } = await fetchedOnce();
          // The host cannot serve the posting now: the new text is still waited for.
          const w = later(job, text, { [posting('1')]: httpError('http_error', 500) });
          await w.run();
          const revised = w.jobs.get('job-1') as CatalogJob;
          expect(revised).toMatchObject({
            revisedAt: R2,
            detail: { state: 'wanted', stale: true },
            descriptionHash: job.descriptionHash,
            facets: { skills: ['Python', 'AWS'] },
          });
          expect(servesText(revised.detail)).toBe(true);
          expect(w.texts.get('job-1')).toBe(OLD);
          // Counted as waiting, so the board's next visit fetches it.
          expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 1 });

          // A later visit's fetch replaces the text, and the flag goes. (Its try a visit ago.)
          const { triedAt: _, ...waiting } = revised.detail;
          const next = later({ ...revised, detail: waiting }, OLD, {
            [posting('1')]: { description: NEW },
          });
          await next.run();
          const replaced = next.jobs.get('job-1') as CatalogJob;
          expect(replaced.detail).toEqual({ state: 'fetched' });
          expect(replaced).toMatchObject({
            descriptionHash: descriptionHash(NEW),
            facets: { skills: ['Kubernetes'] },
          });
          expect(next.texts.get('job-1')).toBe(NEW);
        } finally {
          adapterMode.inList = true;
        }
      });

      it('stops serving a revised job’s text once its posting is found gone', async () => {
        adapterMode.inList = false;
        try {
          const { job, text } = await fetchedOnce();
          const w = later(job, text, {});
          await w.run();
          const gone = w.jobs.get('job-1') as CatalogJob;
          expect(gone.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
          expect(servesText(gone.detail)).toBe(false);
        } finally {
          adapterMode.inList = true;
        }
      });

      it('reads a new field’s facts from the stored file, reading no posting', async () => {
        adapterMode.inList = false;
        try {
          const { job, text } = await fetchedOnce();
          // As stored while it was another field: none of IT's facts.
          const { facets: _, ...other } = job;
          const w = later({ ...other, field: 'unclassified' }, text, {}, SAME);
          await w.run();
          expect(w.jobs.get('job-1')).toMatchObject({
            field: 'it',
            detail: { state: 'fetched' },
            facets: { skills: ['Python', 'AWS'] },
            descriptionHash: job.descriptionHash,
          });
          expect(w.calls.fileReads).toEqual(['job-1']);
          expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toEqual([]);
          expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 0 });
        } finally {
          adapterMode.inList = true;
        }
      });

      it('fetches the posting again when a new field’s stored file is missing', async () => {
        adapterMode.inList = false;
        try {
          const { job } = await fetchedOnce();
          const { facets: _, ...other } = job;
          // The listing as it was (`SAME`): only the field moved.
          const w = later(
            { ...other, field: 'unclassified' },
            undefined,
            { [posting('1')]: { description: OLD } },
            SAME,
          );
          await w.run();
          expect(w.calls.fileReads).toEqual(['job-1']);
          expect(w.calls.requests).toContain(posting('1'));
          expect(w.jobs.get('job-1')).toMatchObject({
            field: 'it',
            detail: { state: 'fetched' },
            facets: { skills: ['Python', 'AWS'] },
          });
          expect(w.texts.get('job-1')).toBe(OLD);
        } finally {
          adapterMode.inList = true;
        }
      });

      it('leaves a job wanted for its facts as it was when our storage cannot be read', async () => {
        adapterMode.inList = false;
        try {
          const { job, text } = await fetchedOnce();
          const { facets: _, ...other } = job;
          const w = later(
            { ...other, field: 'unclassified' },
            new Error('S3 is down'),
            { [posting('1')]: { description: OLD } },
            SAME,
          );
          await w.run();
          // Its posting is not read for it, and its text (the file is still there) still served.
          expect(w.calls.requests).not.toContain(posting('1'));
          expect(w.jobs.get('job-1')?.detail).toMatchObject({ state: 'wanted', kept: true });
          expect(w.calls.logs).toContainEqual([
            'warn',
            'A catalog job’s stored description could not be read',
          ]);
          // The next visit, the bucket back, reads it.
          const next = later(w.jobs.get('job-1') as CatalogJob, text, {}, SAME);
          await next.run();
          expect(next.calls.requests).not.toContain(posting('1'));
          expect(next.jobs.get('job-1')).toMatchObject({
            detail: { state: 'fetched' },
            facets: { skills: ['Python', 'AWS'] },
          });
        } finally {
          adapterMode.inList = true;
        }
      });

      it('fails the message on a key our own rules refuse', async () => {
        adapterMode.inList = false;
        try {
          const { job } = await fetchedOnce();
          const { facets: _, ...other } = job;
          const w = later(
            { ...other, field: 'unclassified' },
            new DescriptionKeyError('Not a catalog job ID: job-1'),
            {},
            SAME,
          );
          await expect(w.run()).rejects.toThrow(DescriptionKeyError);
        } finally {
          adapterMode.inList = true;
        }
      });

      it('takes a stored file that does not unzip as our storage failing, not a bug', async () => {
        adapterMode.inList = false;
        try {
          const { job } = await fetchedOnce();
          const { facets: _, ...other } = job;
          // `gunzipSync` past its cap throws a `RangeError`.
          const w = later(
            { ...other, field: 'unclassified' },
            new RangeError('Cannot create a Buffer larger than the cap'),
            {},
            SAME,
          );
          await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
          expect(w.jobs.get('job-1')?.detail).toMatchObject({ state: 'wanted', kept: true });
          expect(w.calls.logs).toContainEqual([
            'warn',
            'A catalog job’s stored description could not be read',
          ]);
        } finally {
          adapterMode.inList = true;
        }
      });

      it('clears the facts of a job whose field moves away from IT, reading nothing', async () => {
        adapterMode.inList = false;
        try {
          const { job, text } = await fetchedOnce();
          // The same listing, which a newer classifier no longer reads as IT: an IT job stored
          // with the hashes of a title the readers place elsewhere.
          const title = 'Account Executive';
          const probe = world({
            answers: { [LIST]: { ...page([]), jobs: [engineer({ title })] } },
          });
          await probe.run();
          const { contentHash, dupKey } = probe.jobs.get('job-1') as CatalogJob;
          const w = later({ ...job, title, contentHash, dupKey }, text, {}, { ...SAME, title });
          await w.run();
          const moved = w.jobs.get('job-1') as CatalogJob;
          expect(moved.field).not.toBe('it');
          expect(moved).not.toHaveProperty('facets');
          // Its text is still the job's, served; nothing is read for a field with no facts.
          expect(moved.detail).toEqual({ state: 'fetched' });
          expect(w.calls.fileReads).toEqual([]);
          expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toEqual([]);
        } finally {
          adapterMode.inList = true;
        }
      });
    });

    it('writes a list visit’s result when the lane refuses a posting’s slot', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { counts: { open: 1, detailsWanted: 1 }, listHash: 'list:same' },
          jobs: [waitingJob('1')],
          answers: { [LIST]: { unchanged: true }, [posting('1')]: { description: TEXT } },
        });
        w.cache.set(HOST, '');
        // The list's slot is given; every slot after it is refused.
        const claim = w.deps.visits.claimRequest;
        let claims = 0;
        w.deps.visits.claimRequest = async (...args) => {
          claims += 1;
          return claims === 1 ? claim(...args) : false;
        };
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read', skippedBusy: 1 });
        expect(w.calls.ended).toHaveLength(1);
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 1 });
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'wanted' });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts a broken secure connection as the host’s fault, not the posting’s', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1')],
          answers: { [posting('1')]: new FetchError('tls_error', false) },
        });
        await expect(w.run()).resolves.toMatchObject({ texts: { failed: 1 } });
        expect(w.jobs.get('job-1')?.detail.tries).toBeUndefined();
      } finally {
        adapterMode.inList = true;
      }
    });

    it('keeps the revision the list gave, and never takes a posting’s', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1', { revisedAt: '2026-12-01T00:00:00Z' }), waitingJob('2')],
          answers: {
            [posting('1')]: { description: TEXT, revisedAt: '2026-12-02T00:00:00Z' },
            [posting('2')]: { description: TEXT, revisedAt: '2026-12-02T00:00:00Z' },
          },
        });
        await w.run();
        // The list's is what later reads compare with: a posting's would read as an edit.
        expect(w.jobs.get('job-1')?.revisedAt).toBe('2026-12-01T00:00:00Z');
        expect(w.jobs.get('job-2')).not.toHaveProperty('revisedAt');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts neither a host failing nor a timeout toward giving up', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1'), waitingJob('2', { changedAt: iso(NOW) })],
          answers: {
            [posting('1')]: httpError('http_error', 500),
            [posting('2')]: new FetchError('timeout', true),
          },
        });
        await w.run();
        // Uncounted: marked a millisecond before the visit's time (a counted try is at it).
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'wanted', triedAt: iso(NOW - 1) });
        expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'wanted', triedAt: iso(NOW - 1) });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('a posting that fails is that job’s failure, never the board’s', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: {
            // Refused (not the host failing, which counts nothing).
            [posting('1')]: httpError('http_error', 400),
            [posting('2')]: { description: TEXT },
          },
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 1, failed: 1 },
        });
        expect(w.jobs.get('job-1')?.detail).toEqual({
          state: 'wanted',
          triedAt: iso(NOW),
          tries: 1,
        });
        // A failed request is settled too (the job stays wanted for the board's own visits).
        expect(w.calls.ended).toEqual([{ detailsWanted: 1, detailsDone: ['job-1', 'job-2'] }]);
        // At its last try, a posting that keeps failing is waited for no more.
        const last = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [
            waitingJob('1', { detail: { state: 'wanted', triedAt: iso(NOW - DAY), tries: 2 } }),
          ],
          answers: { [posting('1')]: httpError('http_error', 400) },
        });
        await last.run();
        // Not `goneAt` (no posting said "no text"); its tries keep a launch from asking again
        // until its listing changes.
        expect(last.jobs.get('job-1')?.detail).toEqual({
          state: 'not_needed',
          triedAt: iso(NOW),
          tries: TEXT_TRIES,
        });
        expect(last.calls.ended[0]).toMatchObject({ detailsWanted: 0, detailsDone: ['job-1'] });
        expect(w.calls.counted).toEqual([]);
      } finally {
        adapterMode.inList = true;
      }
    });

    it('marks a requested, fetched job gone when its posting is gone (its file may be missing)', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            counts: { open: 1, detailsWanted: 0 },
            listHash: 'list:same',
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1', { detail: { state: 'fetched' } })],
          answers: { [LIST]: { unchanged: true } },
        });
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { gone: 1 } });
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
        expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1'] });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('settles a posting without a text, and lives through a fault in one posting', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: { counts: { open: 3, detailsWanted: 3 }, listHash: 'list:same' },
          jobs: [
            waitingJob('1', { changedAt: iso(NOW - 3 * DAY) }),
            waitingJob('2', { changedAt: iso(NOW - 2 * DAY) }),
            waitingJob('3'),
          ],
          answers: {
            [LIST]: { unchanged: true },
            [posting('1')]: {},
            [posting('2')]: { description: TEXT },
            [posting('3')]: { description: TEXT },
          },
        });
        // The bucket fails at the last: that job's failure, not the visit's (and the step
        // stops there).
        const save = w.deps.descriptions.save;
        let calls = 0;
        w.deps.descriptions.save = async (...args) => {
          if (calls++ === 1) throw new Error('SlowDown');
          await save(...args);
        };
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'read',
          texts: { stored: 1, gone: 1, failed: 1 },
        });
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'not_needed', goneAt: iso(NOW) });
        // Our own storage failing is not the posting's: an outage must not retire jobs.
        expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'fetched' });
        expect(w.jobs.get('job-3')?.detail).toEqual({ state: 'wanted', triedAt: iso(NOW - 2) });
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 1 });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts a posting its reader cannot parse as that job’s failure, and fails on our own', async () => {
      adapterMode.inList = false;
      try {
        const make = () =>
          world({
            board: {
              visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
              detailsRequested: ['job-1', 'job-2'],
            },
            jobs: [waitingJob('1'), waitingJob('2')],
            // `null`: a body the reader cannot use (a format error).
            answers: { [posting('1')]: null, [posting('2')]: { description: TEXT } },
          });
        const w = make();
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 1, failed: 1 },
        });
        // A fault of our own (the lane's record) is no posting's: the message comes back.
        const broken = make();
        broken.deps.visits.claimRequest = async () => {
          throw new Error('ProvisionedThroughputExceeded');
        };
        await expect(broken.run()).rejects.toThrow('ProvisionedThroughputExceeded');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('tries a posting that failed last after the ones not tried yet', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { counts: { open: 2, detailsWanted: 2 }, listHash: 'list:same' },
          jobs: [
            waitingJob('1', {
              changedAt: iso(NOW - 3 * DAY),
              detail: { state: 'wanted', triedAt: iso(NOW - DAY) },
            }),
            waitingJob('2'),
          ],
          answers: {
            [LIST]: { unchanged: true },
            [posting('1')]: { description: TEXT },
            [posting('2')]: { description: TEXT },
          },
        });
        await w.run();
        expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toEqual([
          posting('2'),
          posting('1'),
        ]);
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'fetched' });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('keeps a text stored before when a request for it finds none', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1', { detail: { state: 'fetched' } })],
          // The posting is there and gives no text (a gone one is below).
          answers: { [posting('1')]: {} },
        });
        await w.run();
        expect(w.jobs.get('job-1')?.detail).toEqual({
          state: 'fetched',
          settledAt: expect.any(String),
        });
        expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1'] });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('stops after two postings in a row the host could not serve', async () => {
      adapterMode.inList = false;
      try {
        const down = () => new FetchError('unreachable', true);
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2', 'job-3'],
          },
          jobs: [waitingJob('1'), waitingJob('2'), waitingJob('3')],
          answers: { [posting('1')]: down(), [posting('2')]: down(), [posting('3')]: down() },
        });
        await expect(w.run()).resolves.toMatchObject({ texts: { failed: 2 } });
        expect(w.calls.requests).not.toContain(posting('3'));
      } finally {
        adapterMode.inList = true;
      }
    });

    it('a details visit makes no request for a row that does not fit its adapter', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            lane: 'other.example.test',
          },
          jobs: [waitingJob('1')],
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'skipped',
          why: 'invalid_board',
          requests: 0,
        });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('stops at a 429: the lane waits, and the rest stay wanted', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: { [posting('1')]: httpError('blocked', 429, '120') },
        });
        await expect(w.run()).resolves.toMatchObject({ outcome: 'described' });
        expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`, posting('1')]);
        expect(w.calls.backOff).toHaveLength(1);
        expect(w.calls.ended).toEqual([{ detailsWanted: 2, detailsDone: [] }]);
      } finally {
        adapterMode.inList = true;
      }
    });

    it('queues a details visit for a request its time did not reach', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: { [posting('1')]: { description: TEXT }, [posting('2')]: { description: TEXT } },
        });
        // The run's time is spent once the first posting is read.
        const save = w.deps.descriptions.save;
        w.deps.descriptions.save = async (...args) => {
          await save(...args);
          w.tick(VISIT_BUDGET_MS);
        };
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 1 },
        });
        expect(w.calls.ended).toEqual([
          { detailsWanted: 1, detailsDone: ['job-1'], queueDetails: true },
        ]);
      } finally {
        adapterMode.inList = true;
      }
    });

    it('queues a details visit for a request when the list read took the run’s time', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: { detailsRequested: ['job-1'] },
          jobs: [waitingJob('1', { detail: { state: 'not_needed' }, field: 'unclassified' })],
          answers: { [LIST]: page(['1']), [posting('1')]: { description: TEXT } },
        });
        const boardJobs = w.deps.jobs.boardJobs;
        w.deps.jobs.boardJobs = async (...args) => {
          const jobs = await boardJobs(...args);
          w.tick(VISIT_BUDGET_MS);
          return jobs;
        };
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 0 } });
        expect(w.calls.requests).not.toContain(posting('1'));
        expect(w.calls.ended[0]).toMatchObject({ queueDetails: true });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('leaves what its time did not reach to the next visit when nobody asked for it', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: IT_ON,
          board: { counts: { open: 2, detailsWanted: 2 }, listHash: 'list:same' },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: {
            [LIST]: { unchanged: true },
            [posting('1')]: { description: TEXT },
            [posting('2')]: { description: TEXT },
          },
        });
        const save = w.deps.descriptions.save;
        w.deps.descriptions.save = async (...args) => {
          await save(...args);
          w.tick(VISIT_BUDGET_MS);
        };
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read', texts: { stored: 1 } });
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 1, detailsDone: [] });
        expect(w.calls.ended[0]?.queueDetails).toBeUndefined();
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts no try for a posting its reader throws a TypeError on, and logs an error', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: { [posting('1')]: { odd: true }, [posting('2')]: { description: TEXT } },
        });
        await expect(w.run()).resolves.toMatchObject({ texts: { stored: 1, failed: 1 } });
        // Our reader's bug (design answer e): no try counted against the posting.
        expect(w.jobs.get('job-1')?.detail.tries).toBeUndefined();
        expect(w.calls.logs).toContainEqual([
          'error',
          'A catalog job’s description could not be read',
        ]);
      } finally {
        adapterMode.inList = true;
      }
    });

    // M1 of the final review: a failure that hits every posting retires none, and stops.
    for (const [name, answer, counted] of [
      [
        'the lane’s host at an address we never call',
        () => Object.assign(new FetchError('blocked_address', false), { host: HOST }),
        false,
      ],
      // A posting sent to an address we never call is that posting's own failure.
      [
        'a posting sent to an address we never call',
        () => new FetchError('blocked_address', false),
        true,
      ],
      ['a reader’s TypeError', () => ({ odd: true }), false],
      ['a format the reader does not know', () => null, true],
    ] as const) {
      it(`stops after two postings in a row failing with ${name}`, async () => {
        adapterMode.inList = false;
        try {
          const ids = ['1', '2', '3', '4', '5'];
          const w = world({
            board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
            jobs: ids.map((id) => waitingJob(id)),
            answers: Object.fromEntries(ids.map((id) => [posting(id), answer()])),
          });
          await expect(w.run()).resolves.toMatchObject({ texts: { failed: 2 } });
          expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toHaveLength(2);
          const tried = [...w.jobs.values()].filter((job) => job.detail.triedAt !== undefined);
          expect(tried).toHaveLength(2);
          for (const job of tried) expect(job.detail.tries).toBe(counted ? 1 : undefined);
        } finally {
          adapterMode.inList = true;
        }
      });
    }

    for (const [name, answer, tries] of [
      ['refused', () => httpError('blocked', 403), 1],
      [
        'unreachable',
        () => Object.assign(new FetchError('unreachable', true), { host: HOST }),
        undefined,
      ],
    ] as const) {
      it(`asks no posting twice when a details message is delivered again (${name})`, async () => {
        adapterMode.inList = false;
        try {
          const w = world({
            board: {
              visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
              detailsRequested: ['job-1'],
            },
            jobs: [waitingJob('1'), waitingJob('2')],
            answers: {
              [posting('1')]: answer(),
              [posting('2')]: { description: TEXT },
            },
          });
          // The first delivery read both postings, then failed before the board's result.
          const end = w.deps.visits.endVisit;
          w.deps.visits.endVisit = async () => {
            throw new Error('DynamoDB is not answering');
          };
          await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
          w.deps.visits.endVisit = end;
          const asked = w.calls.requests.filter((url) => url.includes('/posting/')).length;
          w.tick(60_000);
          await runVisit(w.deps, w.message(1));
          // Neither posting asked again; one try only, and the request settled.
          expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toHaveLength(asked);
          expect(w.jobs.get('job-1')?.detail.state).toBe('wanted');
          expect(w.jobs.get('job-1')?.detail.tries).toBe(tries);
          expect(w.jobs.get('job-2')?.detail).toEqual({ state: 'fetched' });
          expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1'] });
        } finally {
          adapterMode.inList = true;
        }
      });
    }

    // #517: a request answered with a text stored, or with its posting gone, carries no
    // `triedAt`; a delivery again of the same message must not read its posting once more.
    it('asks no requested posting twice that was stored or found gone, on a delivery again', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2', 'job-3'],
          },
          // job-3's text was stored before (its file missing): asked again, none came.
          jobs: [
            waitingJob('1'),
            waitingJob('2'),
            waitingJob('3', { detail: { state: 'fetched' } }),
          ],
          answers: { [posting('1')]: { description: TEXT }, [posting('3')]: {} },
        });
        const end = w.deps.visits.endVisit;
        w.deps.visits.endVisit = async () => {
          throw new Error('DynamoDB is not answering');
        };
        await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
        w.deps.visits.endVisit = end;
        const asked = w.calls.requests.filter((url) => url.includes('/posting/')).length;
        expect(asked).toBe(3);
        expect(w.jobs.get('job-1')?.detail.state).toBe('fetched');
        expect(w.jobs.get('job-1')?.detail.settledAt).toBeDefined();
        expect(w.jobs.get('job-2')?.detail.goneAt).toBeDefined();
        expect(w.jobs.get('job-3')?.detail.settledAt).toBeDefined();
        w.tick(60_000);
        await runVisit(w.deps, w.message(1));
        // No posting asked again, and every request settled as answered.
        expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toHaveLength(asked);
        expect(w.calls.ended[0]?.detailsDone).toEqual(
          expect.arrayContaining(['job-1', 'job-2', 'job-3']),
        );
        expect(w.jobs.get('job-1')?.detail.state).toBe('fetched');
        expect(w.jobs.get('job-2')?.detail.state).toBe('not_needed');
      } finally {
        adapterMode.inList = true;
      }
    });

    // #517 review: a job wanted while its old text is still served settles once too. (A `kept`
    // one's posting is read only once its file is found missing, and it is then plain `wanted`;
    // a revised one, `stale`, is the one read with its text served.)
    it('asks no requested served posting twice, stored or with no text, on a delivery again', async () => {
      adapterMode.inList = false;
      try {
        const kept = { detail: { state: 'wanted', stale: true } } as const;
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1', kept), waitingJob('2', kept)],
          answers: { [posting('1')]: { description: TEXT }, [posting('2')]: {} },
        });
        const end = w.deps.visits.endVisit;
        w.deps.visits.endVisit = async () => {
          throw new Error('DynamoDB is not answering');
        };
        await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
        w.deps.visits.endVisit = end;
        const asked = w.calls.requests.filter((url) => url.includes('/posting/')).length;
        expect(asked).toBe(2);
        expect(w.jobs.get('job-1')?.detail).toMatchObject({ state: 'fetched' });
        expect(w.jobs.get('job-1')?.detail.settledAt).toBeDefined();
        expect(w.jobs.get('job-2')?.detail).toMatchObject({ state: 'fetched', tries: 3 });
        w.tick(60_000);
        await runVisit(w.deps, w.message(1));
        expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toHaveLength(asked);
        expect(w.calls.ended[0]?.detailsDone).toEqual(expect.arrayContaining(['job-1', 'job-2']));
        expect(w.jobs.get('job-1')?.detail.state).toBe('fetched');
        expect(w.jobs.get('job-2')?.detail.state).toBe('fetched');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('asks again, on a delivery again, only a posting our own storage failed for', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1')],
          answers: { [posting('1')]: { description: TEXT } },
        });
        const save = w.deps.descriptions.save;
        w.deps.descriptions.save = async () => {
          throw new Error('SlowDown');
        };
        const end = w.deps.visits.endVisit;
        w.deps.visits.endVisit = async () => {
          throw new Error('DynamoDB is not answering');
        };
        await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
        w.deps.visits.endVisit = end;
        w.deps.descriptions.save = save;
        w.tick(60_000);
        await runVisit(w.deps, w.message(1));
        // Its try was uncounted (ours): asked again, stored, and its request settled.
        expect(w.jobs.get('job-1')?.detail).toEqual({
          state: 'fetched',
          settledAt: expect.any(String),
        });
        expect(w.calls.ended[0]?.detailsDone).toContain('job-1');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('keeps a request our own storage failed for, for the next visit', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1', { detail: { state: 'fetched' } })],
          answers: { [posting('1')]: { description: TEXT } },
        });
        w.deps.descriptions.save = async () => {
          throw new Error('SlowDown');
        };
        await w.run();
        expect(w.calls.ended[0]?.detailsDone ?? []).not.toContain('job-1');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts a posting the host refuses (403) as a try, and goes on to the next', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: {
            [posting('1')]: httpError('blocked', 403),
            [posting('2')]: { description: TEXT },
          },
        });
        await expect(w.run()).resolves.toMatchObject({ texts: { stored: 1, failed: 1 } });
        expect(w.jobs.get('job-1')?.detail).toMatchObject({ state: 'wanted', tries: 1 });
        expect(w.jobs.get('job-2')?.detail.state).toBe('fetched');
      } finally {
        adapterMode.inList = true;
      }
    });

    it('stops after two postings in a row the host refused', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2', 'job-3'],
          },
          jobs: [waitingJob('1'), waitingJob('2'), waitingJob('3')],
          answers: {
            [posting('1')]: httpError('blocked', 403),
            [posting('2')]: httpError('blocked', 403),
            [posting('3')]: { description: TEXT },
          },
        });
        await expect(w.run()).resolves.toMatchObject({ texts: { failed: 2 } });
        expect(w.calls.requests).not.toContain(posting('3'));
      } finally {
        adapterMode.inList = true;
      }
    });

    it('counts a posting robots.txt refuses as a try, and goes on to the next', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1', 'job-2'],
          },
          robots: { status: 200, text: 'User-agent: *\nDisallow: /posting/1\n' },
          jobs: [waitingJob('1'), waitingJob('2')],
          answers: { [posting('2')]: { description: TEXT } },
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 1, gone: 0, failed: 1 },
        });
        expect(w.calls.requests).not.toContain(posting('1'));
        // A rule may be lifted: tried again, and given up after `TEXT_TRIES` visits.
        expect(w.jobs.get('job-1')?.detail).toEqual({
          state: 'wanted',
          triedAt: iso(NOW),
          tries: 1,
        });
        expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1', 'job-2'] });
      } finally {
        adapterMode.inList = true;
      }
    });

    it('settles requests on a board whose adapter cannot read one posting', async () => {
      adapterMode.inList = false;
      adapterMode.noReadJob = true;
      try {
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ['job-1'],
          },
          jobs: [waitingJob('1')],
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { gone: 0 },
        });
        expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toEqual([]);
        // Not `goneAt`: no posting said so.
        expect(w.jobs.get('job-1')?.detail).toEqual({ state: 'not_needed' });
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 0, detailsDone: ['job-1'] });
      } finally {
        adapterMode.inList = true;
        adapterMode.noReadJob = false;
      }
    });

    it('wants no text of a launched field where no text can be had', async () => {
      adapterMode.inList = false;
      adapterMode.noReadJob = true;
      try {
        const w = world({
          switches: IT_ON,
          answers: {
            [LIST]: {
              ...page([]),
              jobs: [
                listed('1', {
                  title: 'Senior Software Engineer',
                  locations: [{ text: 'London, UK' }],
                }),
              ],
            },
          },
        });
        await w.run();
        expect(w.jobs.get('job-1')).toMatchObject({ field: 'it', detail: { state: 'not_needed' } });
        // Written once: never wanted, then settled, in the same visit.
        expect(w.jobs.get('job-1')?.rev).toBe(1);
      } finally {
        adapterMode.inList = true;
        adapterMode.noReadJob = false;
      }
    });

    it('never queues itself again at once when no request got anywhere', async () => {
      adapterMode.inList = false;
      try {
        const ids = Array.from({ length: DETAILS_PER_VISIT + 1 }, (_, i) => String(i + 1));
        const w = world({
          board: {
            visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' },
            detailsRequested: ids.map((id) => `job-${id}`),
          },
          jobs: ids.map((id) => waitingJob(id)),
          answers: Object.fromEntries(ids.map((id) => [posting(id), { description: TEXT }])),
        });
        // Every text fails to be stored: the step stops at the first; every request (that one's
        // too: our storage's failure is no answer) waits for the planner's next daily try.
        w.deps.descriptions.save = async () => {
          throw new Error('SlowDown');
        };
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'described',
          texts: { stored: 0, failed: 1 },
        });
        // No progress, so no `details` visit is queued.
        expect(w.calls.ended[0]).toMatchObject({ detailsDone: [] });
        expect(w.calls.ended[0]?.queueDetails).toBeUndefined();
      } finally {
        adapterMode.inList = true;
      }
    });

    it(`reads at most ${DETAILS_PER_VISIT} postings a visit, the rest stay wanted`, async () => {
      adapterMode.inList = false;
      try {
        const ids = Array.from({ length: DETAILS_PER_VISIT + 2 }, (_, i) => String(i + 1));
        const w = world({
          switches: IT_ON,
          board: {
            counts: { open: ids.length, detailsWanted: ids.length },
            listHash: 'list:same',
            // A person's request is read first, and one beyond the cap queues a details visit.
            detailsRequested: ['job-1'],
          },
          jobs: ids.map((id) => waitingJob(id)),
          answers: {
            [LIST]: { unchanged: true },
            ...Object.fromEntries(ids.map((id) => [posting(id), { description: TEXT }])),
          },
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'read',
          texts: { stored: DETAILS_PER_VISIT },
        });
        expect(w.calls.requests.filter((url) => url.includes('/posting/'))).toHaveLength(
          DETAILS_PER_VISIT,
        );
        expect(w.texts.has('job-1')).toBe(true);
        expect(w.calls.ended[0]).toMatchObject({ detailsWanted: 2, detailsDone: ['job-1'] });
        expect(w.calls.ended[0]?.queueDetails).toBeUndefined();
      } finally {
        adapterMode.inList = true;
      }
    });

    it('a details visit that may not ask ends without a result or a request', async () => {
      adapterMode.inList = false;
      try {
        const w = world({
          switches: { ...ON, enabled: false } as CatalogSwitches,
          board: { visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'details' } },
          jobs: [waitingJob('1')],
        });
        await expect(w.run()).resolves.toMatchObject({ outcome: 'skipped', requests: 0 });
        expect(w.calls.ended).toEqual([{}]);
      } finally {
        adapterMode.inList = true;
      }
    });
  });
});

describe('classifying a listed job before the diff (#380)', () => {
  const india = (id: string, over: Partial<ExtractedJob> = {}) =>
    listed(id, {
      title: 'Senior Software Engineer',
      locations: [{ text: 'Bangalore, India' }],
      ...over,
    });

  it('stores the field, family, level, occupation, places and pay it read', async () => {
    const w = world({
      answers: {
        [LIST]: {
          ...page([]),
          jobs: [
            india('1', { description: 'Hybrid role. CTC: 25-35 LPA.' }),
            listed('2', { title: 'Account Executive' }),
          ],
        },
      },
      switches: { ...ON, launched: { fields: ['it'], countries: ['IN'] } } as CatalogSwitches,
    });
    await expect(w.run()).resolves.toMatchObject({ written: 2, added: 2, unclassified: 1 });
    const read = w.jobs.get('job-1');
    expect(read).toMatchObject({
      field: 'it',
      family: 'software',
      level: 'senior',
      occ: { onet: '15-1252.00', method: 'rule' },
      classifierVersion: READERS.version,
      locations: [
        { text: 'Bangalore, India', city: 'Bengaluru', region: 'Karnataka', country: 'IN' },
      ],
      countries: ['IN'],
      workplace: 'hybrid',
      salary: { min: 2_500_000, max: 3_500_000, currency: 'INR', period: 'year', basis: 'ctc' },
      // The feed's own values, for a reclassify run; the list's text changed what was read.
      asListed: { locations: [{ text: 'Bangalore, India' }], text: true },
      // Read before the diff: its field and country are launched, so its description is wanted,
      // and the list carries it: stored at once (#381).
      detail: { state: 'fetched' },
    });
    expect(read).not.toHaveProperty('remoteCountries');
    expect(w.jobs.get('job-2')).toMatchObject({
      field: 'unclassified',
      detail: { state: 'not_needed' },
    });
    // The duplicate key is the feed's, as before #380.
    expect(read?.dupKey).toBe('acme|senior software engineer|bangalore india');
  });

  it('lets the feed’s own workplace, country and pay win over the text', async () => {
    const w = world({
      answers: {
        [LIST]: {
          ...page([]),
          jobs: [
            listed('1', {
              title: 'Backend Engineer',
              locations: [{ text: 'Bangalore', country: 'GB' }],
              workplace: 'onsite',
              salary: { min: 50_000, currency: 'GBP', period: 'year' },
              description: 'This is a remote role. CTC 25 LPA. Based in Bangalore, India.',
            }),
          ],
        },
      },
    });
    await w.run();
    expect(w.jobs.get('job-1')).toMatchObject({
      workplace: 'onsite',
      salary: { min: 50_000, currency: 'GBP', period: 'year' },
      countries: ['GB'],
    });
    expect(w.jobs.get('job-1')?.salary).not.toHaveProperty('basis');
  });

  it('notes the unclassified titles of new jobs for the daily report, within its caps', async () => {
    const titles = Array.from({ length: 60 }, (_, i) => `Account Executive ${'x'.repeat(i)}`);
    const w = world({
      answers: {
        [LIST]: {
          ...page([]),
          jobs: [
            ...titles.map((title, i) => listed(String(i), { title })),
            listed('a', { title: 'Account  Executive\u0007' }),
          ],
        },
      },
    });
    const report = await w.run();
    expect(report.unclassified).toBe(61);
    expect(report.unclassifiedTitles.size).toBe(UNCLASSIFIED_TITLES.perRun);
    // One line, no control characters: the two spellings are one title.
    expect(report.unclassifiedTitles.get('Account Executive')).toBe(2);
    for (const title of report.unclassifiedTitles.keys()) {
      expect(Array.from(title).length).toBeLessThanOrEqual(UNCLASSIFIED_TITLES.chars);
    }
    expect(reportTitle(`  A\n${'b'.repeat(300)}`)).toBe(`A ${'b'.repeat(98)}`);
  });

  it('logs the visit’s line without the titles, then one line a title', () => {
    const lines: [string, Record<string, unknown>][] = [];
    logVisit(
      {
        ...newVisitReport(),
        boardKey: BOARD,
        unclassified: 3,
        unclassifiedTitles: new Map([
          ['Account Executive', 2],
          ['Barista', 1],
        ]),
      },
      (message, detail) => lines.push([message, detail]),
    );
    expect(lines[0]?.[0]).toBe(CATALOG_VISIT_LOGGED);
    expect(lines[0]?.[1]).not.toHaveProperty('unclassifiedTitles');
    expect(lines.slice(1)).toEqual([
      [CATALOG_UNCLASSIFIED_LOGGED, { boardKey: BOARD, title: 'Account Executive', jobs: 2 }],
      [CATALOG_UNCLASSIFIED_LOGGED, { boardKey: BOARD, title: 'Barista', jobs: 1 }],
    ]);
  });

  it('does not count a better reading alone as a change: nothing written, the board unchanged', async () => {
    // A board read before #380: its jobs stored unclassified, with the feed's values only. The
    // feed names no country; the packs now read India from the place's text.
    const list = { ...page([]), jobs: [india('1'), india('2')] };
    const first = world({ answers: { [LIST]: list } });
    first.tick(-3 * DAY);
    await first.run();
    const before = [...first.jobs.values()].map((job) => {
      const { family: _f, level: _l, grade: _g, asListed, countries: _c, ...rest } = job;
      return {
        ...rest,
        locations: asListed?.locations ?? job.locations,
        field: 'unclassified',
        occ: { method: 'none', confidence: 0 },
        classifierVersion: 0,
      } as CatalogJob;
    });
    expect(before[0]).not.toHaveProperty('countries');
    const w = world({ jobs: before, answers: { [LIST]: list } });
    w.cache.set(HOST, '');
    const report = await w.run();
    // Read again as a reclassify visit would (the list has no text), not written as changed.
    expect(report).toMatchObject({ outcome: 'read', written: 0, added: 0, reclassified: 2 });
    // No change of the board: its `lastChangeAt`, and so its tier, stay.
    expect(w.calls.ended[0]).not.toHaveProperty('lastChangeAt');
  });
});

describe('a reclassify visit (#380)', () => {
  const reclassify = { state: 'queued', seq: 1, visitId: VISIT, reason: 'reclassify' } as const;
  /** Jobs as a classifier that knew nothing stored them, with a fetched description. */
  const unread = (jobs: CatalogJob[]): CatalogJob[] =>
    jobs.map((job) => {
      const { family: _f, level: _l, grade: _g, asListed, countries: _c, ...rest } = job;
      return {
        ...rest,
        locations: asListed?.locations ?? job.locations,
        field: 'unclassified',
        occ: { method: 'none', confidence: 0 },
        classifierVersion: 0,
        detail: { state: 'fetched' },
        descriptionHash: 'd'.repeat(32),
        facets: { skills: ['go'] },
      } as CatalogJob;
    });
  const stored = async (ids: string[]) => {
    const first = world({
      answers: {
        [LIST]: {
          ...page([]),
          jobs: ids.map((id) =>
            listed(id, { title: 'Senior Software Engineer', locations: [{ text: 'Pune, India' }] }),
          ),
        },
      },
    });
    first.tick(-3 * DAY);
    await first.run();
    return [...first.jobs.values()];
  };

  it('removes the mark of a launch that is over, as a list visit does (#974)', async () => {
    const launched = { ...ON, launched: { fields: ['it'], countries: ['GB'] } } as CatalogSwitches;
    const ended = async (switches: CatalogSwitches) => {
      const w = world({
        switches,
        jobs: await stored(['1']),
        board: { visit: reclassify, launchedFor: 'it:GB' },
      });
      await w.run();
      return w.calls.ended[0];
    };
    expect(await ended(ON)).toMatchObject({ launchedFor: null });
    expect(await ended(launched)).not.toHaveProperty('launchedFor');
  });

  it('writes only the jobs whose result changed, with no request and no change to the board’s schedule', async () => {
    const classified = await stored(['1', '2', '3']);
    // Job 1 was read by an older classifier; 2 and 3 read as they are stored.
    const jobs = [...unread(classified.slice(0, 1)), ...classified.slice(1)];
    const w = world({ jobs, board: { visit: reclassify, counts: { open: 3, detailsWanted: 0 } } });
    const report = await w.run();
    expect(report).toMatchObject({
      outcome: 'ended',
      why: 'reclassify',
      requests: 0,
      reclassified: 1,
      written: 0,
      added: 0,
    });
    expect(w.calls.requests).toEqual([]);
    expect(w.calls.saved.map((job) => job.jobId)).toEqual(['job-1']);
    const old = jobs[0] as CatalogJob;
    expect(w.jobs.get('job-1')).toMatchObject({
      field: 'it',
      family: 'software',
      level: 'senior',
      countries: ['IN'],
      classifierVersion: READERS.version,
      rev: old.rev + 1,
      // What the reading does not decide stays: the shard's key and the description's hash.
      dupKey: old.dupKey,
      contentHash: old.contentHash,
      firstSeenAt: old.firstSeenAt,
      descriptionHash: 'd'.repeat(32),
      detail: { state: 'fetched' },
    });
    // #381: the field changed, so the old field's facts go.
    expect(w.jobs.get('job-1')).not.toHaveProperty('facets');
    // Only the visit's end: no tier, dates, failures or close. The test board's list carries the
    // jobs' text, so its validator is forgotten (the next list visit reads it whole).
    expect(w.calls.ended).toEqual([{ validator: null }]);
  });

  it('writes a job whose employer’s sponsor record alone changed (#399), rev up', async () => {
    const first = world({
      answers: {
        [LIST]: {
          ...page([]),
          jobs: ['1', '2'].map((id) =>
            listed(id, { title: 'Senior Software Engineer', locations: [{ text: 'London, UK' }] }),
          ),
        },
      },
    });
    first.tick(-3 * DAY);
    await first.run();
    const jobs = [...first.jobs.values()];
    expect(jobs.every((job) => job.sponsor === undefined && job.countries?.includes('GB'))).toBe(
      true,
    );
    // The maintainer stored the UK register and queued a reclassify run.
    const register = indexSponsors(
      buildUkMap(
        'Organisation Name,Town/City,County,Type & Rating,Route\nAcme Ltd,London,,Worker (A rating),Skilled Worker',
        '2026-12-11',
      ),
      SPONSOR_ALIASES,
    );
    const w = world({ jobs, board: { visit: reclassify } });
    sponsorsNow = { gb: register };
    w.deps.readers = SPONSOR_READERS;
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', reclassified: 2 });
    for (const old of jobs) {
      expect(w.jobs.get(old.jobId)).toEqual({
        ...old,
        sponsor: { source: 'uk_sponsor_register', matchedName: 'Acme Ltd', asOf: '2026-12-11' },
        rev: old.rev + 1,
        // As any rewrite: a redelivered reclassify visit finds its rewrites by `changedAt`.
        changedAt: iso(NOW),
      });
    }
    // Run again with the same register: nothing to write.
    w.board.visit = { ...reclassify, seq: 5 };
    await expect(w.run(5)).resolves.toMatchObject({ reclassified: 0 });
  });

  it('is idempotent: a message delivered again after a failure writes each job once', async () => {
    const jobs = unread(await stored(['1', '2', '3', '4', '5']));
    const w = world({ jobs, board: { visit: reclassify } });
    let failOnce = true;
    const save = w.deps.jobs.saveJob;
    w.deps.jobs.saveJob = async (job) => {
      if (job.jobId === 'job-4' && failOnce) {
        failOnce = false;
        throw new Error('DynamoDB is not answering');
      }
      return save(job);
    };
    await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
    // The same message again: its visit is still running, and it goes on.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', why: 'reclassify' });
    expect([...w.jobs.values()].map((job) => job.rev)).toEqual(jobs.map((job) => job.rev + 1));
    expect(new Set(w.calls.saved.map((job) => job.jobId)).size).toBe(w.calls.saved.length);
    expect(w.calls.ended).toEqual([{ validator: null }]);
    // And a second reclassify run of the same board finds nothing to write.
    w.board.visit = { ...reclassify, seq: 5 };
    await expect(w.run(5)).resolves.toMatchObject({ reclassified: 0 });
  });

  it('saves its place after its budget and goes on from it in the next run', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
    const jobs = unread(await stored(ids));
    const w = world({ jobs, board: { visit: reclassify } });
    const save = w.deps.jobs.saveJob;
    w.deps.jobs.saveJob = async (job) => {
      w.tick(6_000);
      return save(job);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', reclassified: 20 });
    expect(w.calls.continued).toEqual(['job-19']);
    expect(w.calls.ended).toEqual([]);
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'ended', reclassified: 5 });
    expect(w.calls.saved.map((job) => job.jobId)).toEqual(ids.map((id) => `job-${id}`));
    expect(w.calls.ended).toEqual([{ validator: null }]);
    expect(w.calls.requests).toEqual([]);
  });

  it('writes nothing while the catalog is off or paused, and does not mark the board done', async () => {
    const jobs = unread(await stored(['1']));
    const off = world({ jobs, board: { visit: reclassify }, switches: CATALOG_OFF });
    await expect(off.run()).resolves.toMatchObject({ outcome: 'ended', why: 'catalog_off' });
    const paused = world({ jobs, board: { visit: reclassify } });
    paused.deps.costMode = async () => 'paused';
    await expect(paused.run()).resolves.toMatchObject({ outcome: 'ended', why: 'cost_paused' });
    for (const w of [off, paused]) {
      expect(w.calls.saved).toEqual([]);
      expect(w.calls.ended).toEqual([{}]);
    }
  });

  it('leaves closed jobs alone, and closes nothing', async () => {
    const [job] = unread(await stored(['1']));
    const closed = {
      ...(job as CatalogJob),
      closedAt: iso(NOW - DAY),
      ttl: Math.floor(NOW / 1000) + 13 * 86_400,
    };
    const w = world({ jobs: [closed], board: { visit: reclassify } });
    await expect(w.run()).resolves.toMatchObject({ reclassified: 0, closed: 0 });
    expect(w.calls.saved).toEqual([]);
  });

  it('writes nothing where a list visit could not read, and does not mark the board done', async () => {
    const jobs = unread(await stored(['1']));
    const unreviewed = { ats: 'greenhouse', unreviewed: true } as unknown as CatalogBoard['ref'];
    const cases: [string, World, ((w: ReturnType<typeof world>) => void)?][] = [
      [
        'adapter_off',
        { switches: { ...ON, adapters: { greenhouse: { enabled: false } } } as CatalogSwitches },
      ],
      ['not_reviewed', { board: { ref: unreviewed } }],
      ['never_read', { board: { lane: 'linkedin.com' } }],
      ['blocked', { board: { status: 'blocked' } }],
      ['no_adapter', { board: { adapter: 'nobody' } }],
      [
        'cost_low',
        {},
        (w) => {
          w.deps.costMode = async () => 'low-cost';
        },
      ],
    ];
    for (const [why, given, change] of cases) {
      const w = world({ jobs, ...given, board: { visit: reclassify, ...given.board } });
      change?.(w);
      await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', why, reclassified: 0 });
      expect(w.calls.saved).toEqual([]);
      expect(w.calls.ended).toEqual([{}]);
      expect(w.calls.requests).toEqual([]);
    }
  });

  it('leaves a job it cannot read again, logs it once, and does not mark the board done', async () => {
    const jobs = unread(await stored(['1', '2', '3']));
    const w = world({ jobs, board: { visit: reclassify } });
    w.deps.readers = {
      ...READERS,
      reread: (job, employer) => {
        if (job.jobId !== '1' && job.jobId !== 'job-1') throw new Error('a pack fault');
        return READERS.reread(job, employer);
      },
    };
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'ended',
      why: 'unreadable',
      reclassified: 1,
    });
    expect(w.calls.saved.map((job) => job.jobId)).toEqual(['job-1']);
    expect(w.calls.logs.filter(([level]) => level === 'error')).toHaveLength(1);
    expect(w.calls.ended).toEqual([{ validator: null }]);
  });

  it('goes on past a job it cannot read on a long board, and still ends `unreadable`', async () => {
    const ids = Array.from({ length: 25 }, (_, i) => String(i).padStart(2, '0'));
    const jobs = unread(await stored(ids));
    const w = world({ jobs, board: { visit: reclassify } });
    w.deps.readers = {
      ...READERS,
      reread: (job, employer) => {
        if (job.jobId === 'job-03') throw new Error('a pack fault');
        return READERS.reread(job, employer);
      },
    };
    const save = w.deps.jobs.saveJob;
    w.deps.jobs.saveJob = async (job) => {
      w.tick(6_000);
      return save(job);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued' });
    expect(w.calls.continued).toEqual(['!job-19']);
    await expect(w.run(2)).resolves.toMatchObject({
      outcome: 'ended',
      why: 'unreadable',
      reclassified: 5,
    });
    // Every job but the one it could not read, and no version for the board.
    expect(w.calls.saved).toHaveLength(24);
    expect(w.calls.ended).toEqual([{ validator: null }]);
  });

  it('ends the visit on its last delivery when a run fails, so the board’s list visits go on', async () => {
    const jobs = unread(await stored(['1']));
    const fails = () => {
      const w = world({ jobs, board: { visit: reclassify } });
      w.deps.jobs.saveJob = async () => {
        throw new Error('DynamoDB is not answering');
      };
      return w;
    };
    const early = fails();
    await expect(early.run()).rejects.toThrow('DynamoDB is not answering');
    expect(early.calls.ended).toEqual([]);
    const last = fails();
    await expect(runVisit(last.deps, last.message(), { lastTry: true })).resolves.toMatchObject({
      outcome: 'ended',
      why: 'failed_last_try',
    });
    // It read a job: the text list's validator is forgotten on this end too.
    expect(last.calls.ended).toEqual([{ validator: null }]);
  });

  it('forgets a text list’s validator when a message comes again after its end failed', async () => {
    const jobs = unread(await stored(['1', '2']));
    const w = world({ jobs, board: { visit: reclassify } });
    const end = w.deps.visits.endVisit;
    let failOnce = true;
    w.deps.visits.endVisit = async (key, own, write) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('DynamoDB is not answering');
      }
      return end(key, own, write);
    };
    await expect(w.run()).rejects.toThrow('DynamoDB is not answering');
    // Delivered again: every job reads as stored, nothing is rewritten, and still it forgets.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', reclassified: 0 });
    expect(w.calls.ended).toEqual([{ validator: null }]);
  });

  it('keeps a text list’s validator of these readers when it rewrote nothing, and forgets it when it rewrote a job', async () => {
    const classified = await stored(['1', '2']);
    const saved = `r${READERS.version}|list:abc`;
    const queued = { ...reclassify, queuedAt: iso(NOW - 60_000) };
    const same = world({ jobs: classified, board: { visit: queued, listHash: saved } });
    await expect(same.run()).resolves.toMatchObject({ outcome: 'ended', reclassified: 0 });
    expect(same.calls.ended).toEqual([{}]);
    // Another version's: forgotten, as ever.
    const other = world({ jobs: classified, board: { visit: queued, listHash: 'r0|list:abc' } });
    await other.run();
    expect(other.calls.ended).toEqual([{ validator: null }]);
    // A job rewritten: forgotten.
    const rewrote = world({
      jobs: [...unread(classified.slice(0, 1)), ...classified.slice(1)],
      board: { visit: queued, listHash: saved },
    });
    await expect(rewrote.run()).resolves.toMatchObject({ reclassified: 1 });
    expect(rewrote.calls.ended).toEqual([{ validator: null }]);
    // A job changed just before the queue time (the two clocks may differ): taken as rewritten.
    const skewed = world({
      jobs: [
        { ...(classified[0] as CatalogJob), changedAt: iso(NOW - 60_000 - 120_000) },
        ...classified.slice(1),
      ],
      board: { visit: queued, listHash: saved },
    });
    await expect(skewed.run()).resolves.toMatchObject({ reclassified: 0 });
    expect(skewed.calls.ended).toEqual([{ validator: null }]);
    // A message delivered again after its end failed: its first delivery rewrote the job.
    const again = world({
      jobs: [...unread(classified.slice(0, 1)), ...classified.slice(1)],
      board: { visit: queued, listHash: saved },
    });
    const end = again.deps.visits.endVisit;
    let failOnce = true;
    again.deps.visits.endVisit = async (key, own, write) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('DynamoDB is not answering');
      }
      return end(key, own, write);
    };
    await expect(again.run()).rejects.toThrow('DynamoDB is not answering');
    await expect(again.run()).resolves.toMatchObject({ reclassified: 0 });
    expect(again.calls.ended).toEqual([{ validator: null }]);
  });

  it('forgets a text list’s validator when a continued run is held, as an earlier run read jobs', async () => {
    const jobs = unread(await stored(['1']));
    const w = world({
      jobs,
      board: { visit: { ...reclassify, cursor: 'job-0' } },
      switches: CATALOG_OFF,
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', why: 'catalog_off' });
    expect(w.calls.ended).toEqual([{ validator: null }]);
  });

  it('does not count a write that found a newer job stored', async () => {
    const jobs = unread(await stored(['1', '2']));
    const w = world({ jobs, board: { visit: reclassify } });
    const save = w.deps.jobs.saveJob;
    w.deps.jobs.saveJob = async (job) => (job.jobId === 'job-1' ? 'stale' : save(job));
    await expect(w.run()).resolves.toMatchObject({ reclassified: 1 });
  });

  it('reads no place file when it goes on from its cursor', async () => {
    const jobs = unread(await stored(['1']));
    const w = world({ jobs, board: { visit: { ...reclassify, cursor: 'job-0' } } });
    let reads = 0;
    w.deps.files.readPlace = async () => {
      reads += 1;
      return undefined;
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', reclassified: 1 });
    expect(reads).toBe(0);
  });
});

describe('a list visit corrects what an older classifier read from the list’s text (#380)', () => {
  /** A list that carries each job's text, and the board's jobs as a classifier that knew less stored them. */
  const textList = (ids: string[]) => ({
    ...page([]),
    jobs: ids.map((id) =>
      listed(id, {
        title: 'Senior Software Engineer',
        locations: [{ text: 'Pune, India' }],
        description: 'Hybrid role. CTC: 12-18 LPA',
      }),
    ),
  });
  const older = (jobs: CatalogJob[]): CatalogJob[] =>
    jobs.map((job) => {
      const { family: _f, level: _l, grade: _g, ...rest } = job;
      return {
        ...rest,
        field: 'unclassified',
        occ: { method: 'none', confidence: 0 },
        classifierVersion: 0,
      };
    });
  const storedFrom = async (ids: string[]) => {
    const first = world({ answers: { [LIST]: textList(ids) } });
    first.tick(-3 * DAY);
    await first.run();
    return [...first.jobs.values()];
  };

  it('rewrites them as a reclassify visit would, with no change to the board or its tier', async () => {
    const ids = ['1', '2'];
    const current = await storedFrom(ids);
    const board = { counts: { open: 2, detailsWanted: 0 }, lastChangeAt: iso(NOW - 3 * DAY) };
    const same = world({ jobs: current, board, answers: { [LIST]: textList(ids) } });
    const fixed = world({ jobs: older(current), board, answers: { [LIST]: textList(ids) } });
    const quiet = await same.run();
    const report = await fixed.run();
    expect(quiet).toMatchObject({ outcome: 'read', written: 0, reclassified: 0 });
    expect(report).toMatchObject({ outcome: 'read', written: 0, reclassified: 2 });
    // The board's end is the one an unchanged read makes: no change, no tier move.
    expect(fixed.calls.ended).toEqual(same.calls.ended);
    expect(fixed.calls.ended[0]).not.toHaveProperty('lastChangeAt');
    for (const id of ids) {
      expect(fixed.jobs.get(`job-${id}`)).toMatchObject({
        field: 'it',
        classifierVersion: READERS.version,
        rev: (current.find((job) => job.jobId === `job-${id}`)?.rev ?? 0) + 1,
      });
    }
  });

  it('rewrites at most its bound a run', async () => {
    const ids = Array.from({ length: RECLASSIFIED_PER_RUN + 5 }, (_, i) =>
      String(i).padStart(3, '0'),
    );
    const current = older(await storedFrom(ids));
    const w = world({ jobs: current, answers: { [LIST]: textList(ids) } });
    await expect(w.run()).resolves.toMatchObject({
      reclassified: RECLASSIFIED_PER_RUN,
      written: 0,
    });
  });

  /** The board's next visit, with what the last one wrote of it (the test's store does not). */
  const nextVisit = (w: ReturnType<typeof world>) => {
    const end = w.calls.ended.at(-1) as VisitEndWrite;
    const board = w.board as CatalogBoard & { listHash?: string };
    if (end.validator === null) delete board.listHash;
    else if (end.validator !== undefined) board.listHash = end.validator;
    board.visit = { state: 'queued', seq: board.visit.seq + 1, visitId: VISIT, reason: 'schedule' };
    w.cache.set(HOST, '');
  };

  /** The validator a text list stores, with the readers' version (`textValidator`). */
  const ours = (validator: string, version = READERS.version) => `r${version}|${validator}`;

  it('reads a list whole while its validator was saved before #380, then keeps one with its readers’ version', async () => {
    const ids = Array.from({ length: RECLASSIFIED_PER_RUN + 5 }, (_, i) =>
      String(i).padStart(3, '0'),
    );
    const w = world({
      jobs: older(await storedFrom(ids)),
      // As stored before this change: no readers' version.
      board: { listHash: 'list:abc', counts: { open: ids.length, detailsWanted: 0 } },
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    w.cache.set(HOST, '');
    // Not trusted: the list is read whole, not answered "unchanged".
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', reclassified: 100 });
    // Rewrites were left over: no validator kept.
    expect(w.calls.ended[0]).toMatchObject({ validator: null });
    // A complete read for all that: closes and dates as ever.
    expect(w.calls.ended[0]).toMatchObject({ lastCompleteAt: iso(NOW), open: ids.length });
    nextVisit(w);
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', reclassified: 5 });
    expect(w.calls.ended[1]).toMatchObject({ validator: ours('list:abc') });
    expect([...w.jobs.values()].every((job) => job.classifierVersion === READERS.version)).toBe(
      true,
    );
    // And then the list is "unchanged" again.
    nextVisit(w);
    await expect(w.run(3)).resolves.toMatchObject({ outcome: 'read', reclassified: 0 });
    expect(w.calls.ended[2]).not.toHaveProperty('validator');
    expect(w.calls.requests.at(-1)).toBe(LIST);
  });

  it('corrects what a rolled-back build wrote: its own validator is not trusted', async () => {
    const ids = ['1', '2'];
    const current = await storedFrom(ids);
    const w = world({
      // An older build read the jobs as it knew how, and stored its own validator, unprefixed.
      jobs: older(current),
      board: { listHash: 'list:abc', counts: { open: 2, detailsWanted: 0 } },
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', requests: 1, reclassified: 2 });
    expect(w.jobs.get('job-1')).toMatchObject({ field: 'it', workplace: 'hybrid' });
    expect(w.calls.ended[0]).toMatchObject({ validator: ours('list:abc') });
    // One saved by another readers' version is not trusted either.
    const other = world({
      jobs: older(current),
      board: { listHash: ours('list:abc', 0), counts: { open: 2, detailsWanted: 0 } },
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    other.cache.set(HOST, '');
    await expect(other.run()).resolves.toMatchObject({ outcome: 'read', reclassified: 2 });
  });

  it('reads whole after a reclassify visit, which forgets a text list’s validator', async () => {
    const ids = ['1', '2'];
    // Stored before the packs: the feed's own values, with no note of what came from the text.
    const jobs = older(await storedFrom(ids)).map(
      ({ asListed: _a, workplace: _w, salary: _s, ...job }) => ({
        ...job,
        locations: [{ text: 'Pune, India' }],
      }),
    );
    const w = world({
      jobs,
      board: {
        listHash: 'list:abc',
        counts: { open: 2, detailsWanted: 0 },
        visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'reclassify' },
      },
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    // A reclassify visit has no text: it reads the titles again, and writes nothing of the board.
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'ended',
      why: 'reclassify',
      reclassified: 2,
    });
    // A text list's: what it rewrote was read without the text.
    expect(w.calls.ended[0]).toEqual({ validator: null });
    expect(w.calls.requests).toEqual([]);
    nextVisit(w);
    // The list is byte for byte the same; it is read whole all the same, and corrects the jobs.
    const report = await w.run(2);
    expect(report).toMatchObject({ outcome: 'read', requests: 1, written: 0, reclassified: 2 });
    expect(w.jobs.get('job-1')).toMatchObject({ workplace: 'hybrid', salary: { basis: 'ctc' } });
    expect(w.calls.ended[1]).toMatchObject({ validator: ours('list:abc') });
    // "Unchanged" from then on.
    nextVisit(w);
    await expect(w.run(3)).resolves.toMatchObject({ outcome: 'read', reclassified: 0 });
    expect(w.calls.ended[2]).not.toHaveProperty('validator');
  });

  it('corrects a reclassify visit of another readers’ version (queued before a rollback, run after it)', async () => {
    const ids = ['1', '2'];
    const w = world({
      jobs: await storedFrom(ids),
      // Saved by the current readers: trusted.
      board: {
        listHash: ours('list:abc'),
        counts: { open: 2, detailsWanted: 0 },
        visit: { state: 'queued', seq: 1, visitId: VISIT, reason: 'reclassify' },
      },
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    // The rolled-back build's readers, which know less.
    w.deps.readers = {
      ...READERS,
      version: 0,
      reread: (job, employer) => ({
        ...READERS.reread(job, employer),
        field: 'unclassified',
        occ: { method: 'none', confidence: 0 },
        classifierVersion: 0,
      }),
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'ended', reclassified: 2 });
    expect(w.jobs.get('job-1')).toMatchObject({ field: 'unclassified' });
    expect(w.calls.ended[0]).toEqual({ validator: null });
    // Rolled forward: the list is read whole, not answered "unchanged", and corrects the jobs.
    nextVisit(w);
    w.deps.readers = READERS;
    await expect(w.run(2)).resolves.toMatchObject({
      outcome: 'read',
      requests: 1,
      reclassified: 2,
    });
    expect(w.jobs.get('job-1')).toMatchObject({ field: 'it' });
  });

  it('keeps a validator after a whole read over two pages, or with a listing it cannot read', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const paged = world({
      jobs: older(await storedFrom(['1', '2'])),
      board: { counts: { open: 2, detailsWanted: 0 } },
      answers: {
        [LIST]: { ...textList(['1']), complete: false, next: '2' },
        [PAGE2]: { ...textList(['2']), validator: 'list:abc' },
      },
    });
    paged.cache.set(HOST, '');
    await expect(paged.run()).resolves.toMatchObject({ requests: 2, reclassified: 2 });
    expect(paged.calls.ended[0]).toMatchObject({ validator: ours('list:abc') });
    const skipped = world({
      jobs: older(await storedFrom(['1', '2'])),
      // One listing with no title: skipped.
      answers: { [LIST]: { ...textList(['1', '2']), skipped: 1, validator: 'list:abc' } },
    });
    skipped.cache.set(HOST, '');
    await expect(skipped.run()).resolves.toMatchObject({ reclassified: 2 });
    expect(skipped.calls.ended[0]).toMatchObject({ validator: ours('list:abc') });
    nextVisit(skipped);
    await skipped.run(2);
    // "Unchanged": no stored job read.
    expect(skipped.calls.ended[1]).not.toHaveProperty('validator');
  });

  it('saves no validator for a visit whose runs read with two readers’ versions, so the next reads whole', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const w = world({
      jobs: await storedFrom(['1', '2']),
      board: { counts: { open: 2, detailsWanted: 0 } },
      answers: {
        [LIST]: { ...textList(['1']), complete: false, next: '2' },
        [PAGE2]: { ...textList(['2']), validator: 'list:abc' },
      },
    });
    w.cache.set(HOST, '');
    // Run 1, by the build before a deploy: readers that know less, and past its budget.
    const load = w.deps.jobs.boardJobs;
    w.deps.jobs.boardJobs = async (key) => {
      w.tick(100_000);
      return load(key);
    };
    w.deps.readers = { ...READERS, version: 0, read: (job) => feedReading(job) };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', reclassified: 1 });
    expect(w.jobs.get('job-1')).toMatchObject({ field: 'unclassified' });
    expect(w.files.place).toMatchObject({ readers: 0 });
    // Run 2, by the new build.
    w.deps.jobs.boardJobs = load;
    w.deps.readers = READERS;
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', requests: 1 });
    expect(w.calls.ended[0]).toMatchObject({ validator: null });
    // The next visit reads the list whole, and reads job 1 again.
    nextVisit(w);
    await expect(w.run(3)).resolves.toMatchObject({ outcome: 'read', reclassified: 1 });
    expect(w.jobs.get('job-1')).toMatchObject({ field: 'it' });
    expect(w.calls.ended[1]).toMatchObject({ validator: ours('list:abc') });
  });

  /** Readers that throw on the jobs `broken` names. */
  const throwOn = (w: ReturnType<typeof world>, broken: (job: ExtractedJob) => boolean) => {
    w.deps.readers = {
      ...READERS,
      read: (job, employer) => {
        // A list visit reads the listing itself.
        if (broken(job as ExtractedJob)) throw new Error('a reader failed');
        return READERS.read(job, employer);
      },
    };
  };

  it('writes nothing of a job the readers throw on, counts it unread, logs once, and saves no validator', async () => {
    const ids = ['1', '2', '3'];
    const first = world({
      answers: {
        [LIST]: { ...textList([]), jobs: ids.map((id) => listed(id, { description: 'x' })) },
      },
    });
    first.tick(-3 * DAY);
    await first.run();
    const w = world({
      jobs: [...first.jobs.values()],
      // Job 1's link changed; job 4 is new.
      answers: {
        [LIST]: {
          ...textList([]),
          jobs: [
            listed('1', { description: 'x', jobUrl: `https://${HOST}/v2/1` }),
            listed('2', { description: 'x' }),
            listed('3', { description: 'x' }),
            listed('4', { description: 'x' }),
          ],
          validator: 'list:abc',
        },
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => job.title === 'Engineer 1' || job.title === 'Engineer 4');
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', written: 0, closed: 0, unread: 2 });
    // Left as stored, its hash too: the first visit that can read it writes the change.
    expect(w.jobs.get('job-1')).toEqual(first.jobs.get('job-1'));
    expect(w.jobs.has('job-4')).toBe(false);
    expect(w.calls.logs.filter(([level]) => level === 'error')).toHaveLength(1);
    expect(w.calls.ended[0]?.validator).toBeNull();
    // The visit's line says so (#383's report).
    const lines: Record<string, unknown>[] = [];
    logVisit(report, (_message, detail) => lines.push(detail));
    expect(lines[0]).toMatchObject({ unread: 2 });
    // Fixed: the change and the new job are written.
    nextVisit(w);
    w.deps.readers = READERS;
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', written: 2, unread: 0 });
    expect(w.jobs.get('job-1')).toMatchObject({ jobUrl: `https://${HOST}/v2/1` });
  });

  it('stores no text for a job the readers throw on, though a person asked for it (#381)', async () => {
    const first = world({
      answers: { [LIST]: { ...textList([]), jobs: [listed('1', { description: 'x' })] } },
    });
    first.tick(-3 * DAY);
    await first.run();
    const w = world({
      jobs: [...first.jobs.values()],
      board: { detailsRequested: ['job-1'] },
      answers: { [LIST]: { ...textList([]), jobs: [listed('1', { description: 'Go and AWS.' })] } },
    });
    w.cache.set(HOST, '');
    throwOn(w, () => true);
    await expect(w.run()).resolves.toMatchObject({ unread: 1, texts: { stored: 0 } });
    expect(w.jobs.get('job-1')).toEqual(first.jobs.get('job-1'));
    expect(w.texts.size).toBe(0);
    // Its request is settled: no read of this list would give it.
    expect(w.calls.ended[0]).toMatchObject({ detailsDone: ['job-1'] });
  });

  it('keeps a one-job board whose only job the readers throw on `ok` for 40 days, its job open', async () => {
    const first = world({ answers: { [LIST]: textList(['1']) } });
    first.tick(-3 * DAY);
    await first.run();
    const w = world({
      jobs: [...first.jobs.values()],
      board: { counts: { open: 1, detailsWanted: 0 } },
      answers: { [LIST]: { ...textList(['1']), validator: 'list:abc' } },
    });
    throwOn(w, () => true);
    for (let day = 0; day < 40; day++) {
      w.cache.set(HOST, '');
      const report = await w.run();
      expect(report).toMatchObject({ outcome: 'read', unread: 1, closed: 0 });
      const end = w.calls.ended.at(-1) as VisitEndWrite;
      // A read, never a failure.
      expect(end.failures ?? 0).toBe(0);
      expect(end.status ?? 'ok').toBe('ok');
      // As the store applies it.
      const { validator: _v, open, pendingClose: _p, ...rest } = end;
      Object.assign(
        w.board,
        rest,
        open !== undefined ? { counts: { open, detailsWanted: 0 } } : {},
      );
      w.board.visit = {
        state: 'queued',
        seq: w.board.visit.seq + 1,
        visitId: VISIT,
        reason: 'schedule',
        queuedAt: iso(NOW),
      };
      w.tick(DAY);
    }
    expect(w.board).toMatchObject({ status: 'ok', failures: 0 });
    expect(w.jobs.get('job-1')?.closedAt).toBeUndefined();
    expect(w.calls.counted.every((visit) => !visit.formatFailure)).toBe(true);
  });

  it('reads a list of 101 in pages of 100 whose last job the readers throw on to its end, and closes what left', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = Array.from({ length: 101 }, (_, i) => String(i).padStart(3, '0'));
    const stored = await storedFrom([...ids, 'gone']);
    const w = world({
      jobs: stored,
      board: { counts: { open: stored.length, detailsWanted: 0 } },
      answers: {
        [LIST]: { ...textList(ids.slice(0, 100)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(100)),
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => job.jobId === 'job-100');
    // A read over two pages is unsure: the job that left is held back, then closed by the next.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', unread: 1, held: 1 });
    const pending = w.calls.ended[0]?.pendingClose;
    if (pending) w.board.pendingClose = pending;
    nextVisit(w);
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', unread: 1, closed: 1 });
    expect(w.jobs.get('job-gone')).toMatchObject({ closedReason: 'not_listed' });
    expect(w.jobs.get('job-100')?.closedAt).toBeUndefined();
  });

  it('skips the visit before its close pass when the readers throw on most of its jobs, five or more, and blames neither board nor adapter', async () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    const stored = await storedFrom([...ids, '9']);
    const w = world({
      jobs: stored,
      board: { counts: { open: stored.length, detailsWanted: 0 }, listHash: 'r1|list:old' },
      // Job 9 is no longer listed: a complete read would close it.
      answers: { [LIST]: { ...textList(ids), validator: 'list:abc' } },
    });
    w.cache.set(HOST, '');
    // Five of seven.
    throwOn(w, (job) => Number(job.externalId) <= 5);
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'classifier_failed',
      written: 0,
      closed: 0,
      unread: 5,
    });
    expect(w.calls.saved).toEqual([]);
    expect(w.jobs.get('job-9')?.closedAt).toBeUndefined();
    // No failure of the board, no validator, and never the adapter's trip.
    const end = w.calls.ended[0] as VisitEndWrite;
    for (const name of ['failures', 'status', 'tier', 'validator', 'lastError']) {
      expect(end).not.toHaveProperty(name);
    }
    expect(w.calls.counted).toEqual([]);
    // Four of seven: under the floor, so read.
    const few = world({ jobs: stored, answers: { [LIST]: textList(ids) } });
    throwOn(few, (job) => Number(job.externalId) <= 4);
    await expect(few.run()).resolves.toMatchObject({ outcome: 'read', unread: 4, closed: 1 });
  });

  /** The board's next visit, with what the last one wrote of its failures and skips. */
  const visitAgain = (w: ReturnType<typeof world>) => {
    const end = w.calls.ended.at(-1) as VisitEndWrite;
    const board = w.board as CatalogBoard & Record<string, unknown>;
    for (const name of ['classifierSkips', 'failures', 'status'] as const) {
      const value = (end as Record<string, unknown>)[name];
      if (value === null) delete board[name];
      else if (value !== undefined) (board as Record<string, unknown>)[name] = value;
    }
    nextVisit(w);
  };

  it('completes a run whose readers throw on every job of a last page of five, after a page of 100', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = Array.from({ length: 105 }, (_, i) => String(i).padStart(3, '0'));
    const w = world({
      answers: {
        [LIST]: { ...textList(ids.slice(0, 100)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(100)),
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => Number(job.externalId) >= 100);
    // Five of the run's 105: not most of it.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', written: 100, unread: 5 });
  });

  it('skips on a later page when most of the run so far is unread, and forgets the validator', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = Array.from({ length: 13 }, (_, i) => String(i).padStart(2, '0'));
    const w = world({
      board: { listHash: 'r1|list:old' },
      answers: {
        [LIST]: { ...textList(ids.slice(0, 3)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(3)),
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => Number(job.externalId) >= 3);
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'classifier_failed',
      written: 3,
      unread: 10,
    });
    expect(w.calls.ended[0]).toMatchObject({ validator: null, classifierSkips: 1 });
  });

  it('completes after three skips in a row, closing a job that left, and logs that the board stalled', async () => {
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    const stored = await storedFrom([...ids, '9']);
    const w = world({
      jobs: stored,
      board: { counts: { open: stored.length, detailsWanted: 0 } },
      answers: { [LIST]: textList(ids) },
    });
    throwOn(w, () => true);
    for (let skip = 1; skip <= 3; skip++) {
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({
        outcome: 'skipped',
        why: 'classifier_failed',
      });
      expect(w.calls.ended.at(-1)).toMatchObject({ classifierSkips: skip });
      visitAgain(w);
    }
    w.cache.set(HOST, '');
    // #380: the visit's line says the readers stalled (the daily report counts it).
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'read',
      unread: 7,
      closed: 1,
      stalled: true,
    });
    expect(w.jobs.get('job-9')).toMatchObject({ closedReason: 'not_listed' });
    // The unread jobs are seen: none closed.
    expect(ids.every((id) => w.jobs.get(`job-${id}`)?.closedAt === undefined)).toBe(true);
    // The readers still failed most of the list: the count stays, so every visit reads on.
    expect(w.calls.ended.at(-1)).not.toHaveProperty('classifierSkips');
    expect(w.calls.logs).toContainEqual(['error', CATALOG_READERS_STALLED_LOGGED]);
    visitAgain(w);
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', unread: 7 });
    expect(w.board).toMatchObject({ classifierSkips: 3 });
    // Fixed readers: a read under the threshold removes the count.
    visitAgain(w);
    w.cache.set(HOST, '');
    w.deps.readers = READERS;
    const fixed = await w.run();
    expect(fixed).toMatchObject({ outcome: 'read', unread: 0 });
    expect(fixed).not.toHaveProperty('stalled');
    expect(w.calls.ended.at(-1)).toMatchObject({ classifierSkips: null });
  });

  it('leaves the skips in a row as they are on an "unchanged" answer', async () => {
    await withAdapter(NO_TEXT, async () => {
      const w = world({
        board: { classifierSkips: 2, listHash: 'etag-1' },
        answers: { [LIST]: page(['1'], { validator: 'etag-1' }) },
      });
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
      expect(w.calls.ended[0]).not.toHaveProperty('classifierSkips');
    });
  });

  it('leaves the last complete read where it was after a read with a job unread, and a new board new', async () => {
    const ids = ['1', '2', '3'];
    for (const status of ['new', 'ok'] as const) {
      const w = world({
        board: { status, tier: 'hot', lastCompleteAt: iso(NOW - 3 * DAY) },
        answers: { [LIST]: textList(ids) },
      });
      w.cache.set(HOST, '');
      // Three of three: under the floor, so read.
      throwOn(w, () => true);
      await expect(w.run()).resolves.toMatchObject({ outcome: 'read', unread: 3 });
      const end = w.calls.ended[0] as VisitEndWrite;
      expect(end).not.toHaveProperty('lastCompleteAt');
      expect(end).toMatchObject({ lastVisitAt: iso(NOW), open: 0 });
      if (status === 'new') {
        // Still new: the catalog never says "no jobs" for it, and its tier stays as it was.
        expect(end).not.toHaveProperty('status');
        expect(end).not.toHaveProperty('tier');
        expect(Date.parse(end.nextVisitAt as string) - NOW).toBeLessThanOrEqual(DAY);
      } else {
        expect(end).toMatchObject({ status: 'ok' });
      }
    }
    // Read whole: the time moves.
    const w = world({ answers: { [LIST]: textList(ids) } });
    await w.run();
    expect(w.calls.ended[0]).toHaveProperty('lastCompleteAt');
  });

  it('promotes a new board unless most of its jobs are unread, and moves the last complete read only with none', async () => {
    for (const [broken, total, keptNew] of [
      [1, 3, false],
      [4, 8, false],
      [3, 3, true],
    ] as const) {
      const ids = Array.from({ length: total }, (_, i) => String(i));
      const w = world({
        board: { status: 'new', tier: 'daily' },
        answers: { [LIST]: textList(ids) },
      });
      w.cache.set(HOST, '');
      throwOn(w, (job) => Number(job.externalId) < broken);
      await expect(w.run()).resolves.toMatchObject({ outcome: 'read', unread: broken });
      const end = w.calls.ended[0] as VisitEndWrite;
      // Never a whole read with a job unread: a person's own copy of it is never closed by
      // the catalog's answer.
      expect(end).not.toHaveProperty('lastCompleteAt');
      if (keptNew) expect(end).not.toHaveProperty('status');
      else expect(end).toMatchObject({ status: 'ok' });
    }
  });

  it('keeps a sitemap board’s previous mark when rewrites are left over', async () => {
    await withAdapter({ ...NO_TEXT, family: 'sitemap' }, async () => {
      const ids = Array.from({ length: RECLASSIFIED_PER_RUN + 5 }, (_, i) =>
        String(i).padStart(3, '0'),
      );
      const previous = `sitemap:${'1'.repeat(32)}:1764000000000:111:1764000000000`;
      const own = `sitemap:${'0'.repeat(32)}:1765000000000:12345:1765000000000`;
      const first = world({ answers: { [LIST]: page(ids) } });
      first.tick(-3 * DAY);
      await first.run();
      const w = world({
        jobs: older([...first.jobs.values()]),
        board: { counts: { open: ids.length, detailsWanted: 0 }, listHash: previous },
        answers: { [LIST]: page(ids, { validator: own }) },
      });
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({
        outcome: 'read',
        reclassified: RECLASSIFIED_PER_RUN,
      });
      // The round goes on; the pages since the previous mark are read again.
      expect(w.calls.ended[0]).toMatchObject({
        validator: 'sitemap:x:1764000000000:12345:1765000000000',
      });
    });
  }, 30_000);

  it('completes a list whose first page is mostly unread when the rest of it is read', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
    const stored = await storedFrom([...ids, 'gone']);
    const w = world({
      jobs: stored,
      board: { counts: { open: stored.length, detailsWanted: 0 } },
      answers: {
        [LIST]: { ...textList(ids.slice(0, 10)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(10)),
      },
    });
    w.cache.set(HOST, '');
    // Every job of page 1: 10 of the list's 60.
    throwOn(w, (job) => Number(job.externalId) < 10);
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'read', unread: 10 });
    // The close pass ran: the job that left is held back by the guard (a read over two pages).
    expect(report.held + report.closed).toBe(1);
  });

  it('keeps the last complete read where it was when an earlier run of the visit left a job unread', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = ['01', '02', '03', '04', '05', '06'];
    const w = world({
      board: { lastCompleteAt: iso(NOW - 3 * DAY) },
      answers: {
        [LIST]: { ...textList(ids.slice(0, 1)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(1)),
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => job.externalId === '01');
    // Run 1 reads page 1 (its one job unread) and runs out of its budget.
    const load = w.deps.jobs.boardJobs;
    w.deps.jobs.boardJobs = async (key) => {
      w.tick(100_000);
      return load(key);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', unread: 1 });
    w.deps.jobs.boardJobs = load;
    // Run 2 reads the other five: the visit, not this run, says a job was unread.
    await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', unread: 0 });
    expect(w.calls.ended[0]).not.toHaveProperty('lastCompleteAt');
  });

  it('weighs the unread jobs over every run of a long visit, from its place file', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const ids = Array.from({ length: 13 }, (_, i) => String(i).padStart(2, '0'));
    const w = world({
      answers: {
        [LIST]: { ...textList(ids.slice(0, 10)), complete: false, next: '2' },
        [PAGE2]: textList(ids.slice(10)),
      },
    });
    w.cache.set(HOST, '');
    throwOn(w, (job) => Number(job.externalId) < 10);
    // Run 1 reads page 1 and runs out of its budget.
    const load = w.deps.jobs.boardJobs;
    w.deps.jobs.boardJobs = async (key) => {
      w.tick(100_000);
      return load(key);
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', unread: 10 });
    expect(w.files.place).toMatchObject({ unread: 10, listed: 10 });
    w.deps.jobs.boardJobs = load;
    // Run 2: three read, so 10 of the visit's 13 unread: skipped at its end.
    await expect(w.run(2)).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'classifier_failed',
    });
  });

  it('forgets a sitemap board’s validator for a new or reopened job the readers throw on, not for one held open', async () => {
    await withAdapter({ family: 'sitemap' }, async () => {
      const stored = await storedFrom(['1', '2']);
      const closed = stored.map((job) =>
        job.jobId === 'job-2'
          ? { ...job, closedAt: iso(NOW - DAY), closedReason: 'not_listed' as const }
          : job,
      );
      // New (job 3), reopened (job 2), and held open (job 1, changed).
      // The adapter's own: a hash, the mark, the round's turn and when it moved.
      const own = `sitemap:${'0'.repeat(32)}:1765000000000:12345:1765000000000`;
      // Forgotten, the hash goes and the mark goes back to the board's previous one (none
      // here); the round's place stays (`forgetSitemapMark`).
      const forgotten = 'sitemap:x::12345:1765000000000';
      for (const [broken, validator] of [
        ['3', forgotten],
        ['2', forgotten],
        ['1', own],
      ] as const) {
        const w = world({
          jobs: closed,
          board: { counts: { open: 1, detailsWanted: 0 } },
          answers: {
            [LIST]: {
              ...textList([]),
              jobs: ['1', '2', '3'].map((id) =>
                listed(id, { description: 'x', jobUrl: `https://${HOST}/v2/${id}` }),
              ),
              validator: own,
            },
          },
        });
        w.cache.set(HOST, '');
        throwOn(w, (job) => job.externalId === broken);
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read', unread: 1 });
        expect(w.calls.ended[0]?.validator).toBe(validator);
        // Held open: its page is read again in its round (the adapter's own tests).
        if (validator === own) continue;
        // Fixed: the next visit (which reads the pages before the mark again) writes it.
        nextVisit(w);
        w.deps.readers = READERS;
        await w.run(2);
        expect(w.jobs.get(`job-${broken}`)).toMatchObject({
          jobUrl: `https://${HOST}/v2/${broken}`,
        });
      }
    });
  });

  it('forgets a sitemap board’s mark when an earlier run of the visit left a new job unread', async () => {
    await withAdapter({ family: 'sitemap' }, async () => {
      const PAGE2 = `https://${HOST}/list?page=2`;
      const own = `sitemap:${'0'.repeat(32)}:1765000000000:12345:1765000000000`;
      const withText = (ids: string[]) =>
        ids.map((id) => listed(id, { description: 'x', jobUrl: `https://${HOST}/v2/${id}` }));
      const w = world({
        answers: {
          [LIST]: { ...textList([]), jobs: withText(['1', '2']), complete: false, next: '2' },
          [PAGE2]: { ...textList([]), jobs: withText(['3', '4', '5']), validator: own },
        },
      });
      w.cache.set(HOST, '');
      throwOn(w, (job) => job.externalId === '1');
      // Run 1 reads page 1 (job 1 new and unread) and runs out of its budget.
      const load = w.deps.jobs.boardJobs;
      w.deps.jobs.boardJobs = async (key) => {
        w.tick(100_000);
        return load(key);
      };
      await expect(w.run()).resolves.toMatchObject({ outcome: 'continued', unread: 1 });
      expect(w.files.place).toMatchObject({ lostUnread: true });
      w.deps.jobs.boardJobs = load;
      // Run 2 reads every job of page 2: the mark is forgotten all the same.
      await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', unread: 0 });
      expect(w.calls.ended[0]?.validator).toBe('sitemap:x::12345:1765000000000');
    });
  });

  it('#463: gives a sitemap adapter the board’s page memory, and saves the one its complete read gives', async () => {
    const asked: (string | undefined)[] = [];
    await withAdapter(
      {
        family: 'sitemap',
        listJobs: async (_ref: unknown, _from: unknown, ctx: AdapterContext) => {
          asked.push(await ctx.pages?.());
          return { ...page(['1']), validator: OWN_SITEMAP, pages: 'memory-2' };
        },
      },
      async () => {
        const w = world();
        w.files.pages = 'memory-1';
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
        expect(asked).toEqual(['memory-1']);
        expect(w.files.pages).toBe('memory-2');
      },
    );
  });

  it('#463: saves the page memory with this visit’s pages to be read again when the sitemap board’s mark is forgotten', async () => {
    // Two pages: one read at this visit (its time), one remembered from an earlier one.
    const ID_A = 'a'.repeat(32);
    const ID_B = 'b'.repeat(32);
    const memory = (at: number) =>
      JSON.stringify({
        v: 2,
        pages: {
          [ID_A]: [1764000000000, at, null, 0, null],
          [ID_B]: [1764000000000, NOW - 3 * DAY, null, 0, null],
        },
      });
    for (const [broken, saved] of [
      // Review round 1: a job the readers threw on: every page this visit read is asked for
      // again at the next visit, so the job is read again then (not a whole round later).
      [true, forgetSitemapReads(memory(NOW), NOW)],
      [false, memory(NOW)],
    ] as const) {
      await withAdapter(
        {
          family: 'sitemap',
          listJobs: async () => ({
            ...page(['1', '2']),
            validator: OWN_SITEMAP,
            pages: memory(NOW),
          }),
        },
        async () => {
          const w = world();
          w.files.pages = 'memory-1';
          if (broken) throwOn(w, (job) => job.externalId === '1');
          await w.run();
          expect(w.files.pages).toBe(saved);
        },
      );
    }
    expect(forgetSitemapReads(memory(NOW), NOW)).not.toBe(memory(NOW));
  });

  it('#463: goes on, logged, when a page memory cannot be read or saved', async () => {
    let asked: string | undefined = 'not asked';
    await withAdapter(
      {
        family: 'sitemap',
        listJobs: async (_ref: unknown, _from: unknown, ctx: AdapterContext) => {
          asked = await ctx.pages?.();
          return { ...page(['1']), validator: OWN_SITEMAP, pages: 'memory-2' };
        },
      },
      async () => {
        const w = world();
        w.deps.files.readPages = async () => {
          throw new Error('S3 is busy');
        };
        w.deps.files.savePages = async () => {
          throw new Error('S3 is busy');
        };
        await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
        expect(asked).toBeUndefined();
        expect(w.calls.ended[0]?.validator).toBe(OWN_SITEMAP);
        expect(w.calls.logs.filter(([level]) => level === 'warn').length).toBeGreaterThanOrEqual(2);
      },
    );
  });

  it('#463: keeps what the adapter carries in the visit’s place, and gives it to the next run', async () => {
    const given: (string | undefined)[] = [];
    let w = world();
    await withAdapter(
      {
        family: 'sitemap',
        listJobs: async (_ref: unknown, from: ListFrom, ctx: AdapterContext) => {
          given.push(ctx.carried);
          if (from.cursor === undefined) {
            w.tick(100_000);
            return { ...page(['1']), complete: false, next: 'c1', pagesRead: 1 };
          }
          return { ...page(['2']), validator: OWN_SITEMAP };
        },
        carry: () => 'the list',
      },
      async () => {
        w = world();
        w.cache.set(HOST, '');
        await expect(w.run()).resolves.toMatchObject({ outcome: 'continued' });
        expect(w.files.place).toMatchObject({ carried: 'the list' });
        await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read' });
        expect(given).toEqual([undefined, 'the list']);
      },
    );
  });

  it('keeps no validator on a list without text while a job is unread, so the first visit that can read it writes it', async () => {
    await withAdapter(NO_TEXT, async () => {
      const w = world({ answers: { [LIST]: page(['1', '2', '3'], { validator: 'etag-1' }) } });
      w.cache.set(HOST, '');
      throwOn(w, (job) => job.jobId === 'job-2');
      await expect(w.run()).resolves.toMatchObject({ outcome: 'read', written: 2, unread: 1 });
      expect(w.calls.ended[0]).toMatchObject({ validator: null });
      // Not answered "unchanged": the list is read, and the job written.
      nextVisit(w);
      w.deps.readers = READERS;
      await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', written: 1, unread: 0 });
      expect(w.jobs.has('job-2')).toBe(true);
      expect(w.calls.ended[1]).toMatchObject({ validator: 'etag-1' });
    });
  });

  it('keeps no validator on a list without text while rewrites are left over', async () => {
    await withAdapter(NO_TEXT, async () => {
      const ids = Array.from({ length: RECLASSIFIED_PER_RUN + 5 }, (_, i) =>
        String(i).padStart(3, '0'),
      );
      const first = world({ answers: { [LIST]: page(ids) } });
      first.tick(-3 * DAY);
      await first.run();
      const w = world({
        jobs: older([...first.jobs.values()]),
        board: { counts: { open: ids.length, detailsWanted: 0 } },
        answers: { [LIST]: page(ids, { validator: 'etag-1' }) },
      });
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({
        outcome: 'read',
        reclassified: RECLASSIFIED_PER_RUN,
      });
      expect(w.calls.ended[0]).toMatchObject({ validator: null });
      // With none left over, the list's own validator, as it came.
      nextVisit(w);
      await expect(w.run(2)).resolves.toMatchObject({ outcome: 'read', reclassified: 5 });
      expect(w.calls.ended[1]).toMatchObject({ validator: 'etag-1' });
    });
    // Over 100 jobs read by the real classifier three times: slow on a shared CI runner (the
    // cap, `RECLASSIFIED_PER_RUN`, is the module's own and not injectable).
  }, 30_000);

  it('counts a rewrite the store says it holds already as written', async () => {
    const ids = ['1'];
    const w = world({ jobs: older(await storedFrom(ids)), answers: { [LIST]: textList(ids) } });
    w.deps.jobs.saveJob = async () => 'stale';
    await expect(w.run()).resolves.toMatchObject({ reclassified: 1 });
  });
});

describe('the lane (#372)', () => {
  it('waits out the gap since the lane’s last request before its first', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.cache.set(HOST, '');
    w.lane({ lastRequestAt: iso(NOW - 400), waitUntil: iso(NOW - DAY) });
    await w.run();
    expect(w.calls.sleeps).toEqual([600]);
    expect(w.calls.noted).toEqual([iso(NOW + 600)]);
  });

  it('keeps a gap the switch lengthened', async () => {
    const w = world({
      switches: {
        ...ON,
        adapters: { greenhouse: { enabled: true, minGapMs: 5000 } },
      } as CatalogSwitches,
      answers: { [LIST]: page(['1']) },
    });
    await w.run();
    expect(w.calls.sleeps).toEqual([5000]);
  });

  it('backs the lane off after a 429 or 503, as long as the site asks, and counts no failure', async () => {
    for (const [error, until] of [
      [httpError('blocked', 429, '120'), NOW + 120_000],
      [httpError('http_error', 503), NOW + 15 * 60_000],
    ] as const) {
      const w = world({ answers: { [LIST]: error } });
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
      expect(w.calls.backOff).toEqual([iso(until)]);
      expect(w.calls.ended[0]).toMatchObject({ notNows: 1 });
      expect(w.calls.ended[0]).not.toHaveProperty('failures');
      // Not a visit the adapter's hour counts: the site said nothing of its format.
      expect(w.calls.counted).toEqual([]);
    }
  });
});

describe('a lane shared with other runners (#452)', () => {
  /** What a lane skip leaves on the board: nothing counted against it, and it stays due. */
  const countsNothing = (w: ReturnType<typeof world>) => {
    const end = w.calls.ended[0];
    expect(end).toBeDefined();
    expect(end).not.toHaveProperty('notNows');
    expect(end).not.toHaveProperty('failures');
    expect(end).not.toHaveProperty('status');
    expect(end).not.toHaveProperty('lastCompleteAt');
    // No count for the adapter's hour, so no trip.
    expect(w.calls.counted).toEqual([]);
  };

  it('skips, counting nothing, when another runner’s 429 makes the lane wait mid-visit', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.cache.set(HOST, '');
    const reads = { n: 0 };
    const lane = w.deps.visits.lane;
    w.deps.visits.lane = async (host) =>
      reads.n++ === 0 ? lane(host) : { waitUntil: iso(NOW + 60_000) };
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'lane_waiting',
      skippedBusy: 1,
      requests: 0,
    });
    expect(w.calls.requests).toEqual([]);
    // The other runner wrote the back-off: this visit writes none of its own.
    expect(w.calls.backOff).toEqual([]);
    countsNothing(w);
  });

  it('skips, counting nothing, when other runners keep claiming the lane’s slots first', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.cache.set(HOST, '');
    let claims = 0;
    w.deps.visits.claimRequest = async () => {
      claims += 1;
      return false;
    };
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'lane_busy',
      skippedBusy: 1,
      requests: 0,
    });
    expect(claims).toBe(LANE_CLAIM_TRIES);
    expect(w.calls.requests).toEqual([]);
    countsNothing(w);
  });

  it('never takes a list stopped mid-way for a whole read: nothing closed, the board due', async () => {
    const PAGE2 = `https://${HOST}/list?page=2`;
    const jobs = await visitedOnce(['1', '2', '8']);
    const w = world({
      jobs,
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [PAGE2]: page(['3']),
      },
    });
    w.cache.set(HOST, '');
    // The first page's slot is claimed; the second's never is.
    let claims = 0;
    const claim = w.deps.visits.claimRequest;
    w.deps.visits.claimRequest = async (host, seen, at) =>
      claims++ === 0 ? claim(host, seen, at) : false;
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'lane_busy',
      skippedBusy: 1,
      requests: 1,
      closed: 0,
    });
    expect(w.calls.requests).toEqual([LIST]);
    // Job 8 was not on page 1, but the list was not read to its end: it stays open, and no
    // close is held back for it either.
    expect(w.jobs.get('job-8')?.closedAt).toBeUndefined();
    expect(w.files.pending).toBeUndefined();
    expect(w.calls.ended[0]).not.toHaveProperty('pendingClose');
    countsNothing(w);
    // Due at the next wave, as any skip. #444: the read's place is kept for the next visit,
    // which goes on from page 2.
    expect(w.calls.ended[0]?.nextVisitAt).toBeDefined();
    expect(w.calls.ended[0]?.resume).toEqual({ visitId: VISIT, cursor: '2', from: iso(NOW) });
    expect(w.files.place).toMatchObject({ seen: ['job-1', 'job-2'] });
    expect(w.calls.deleted).not.toContain('place');
    expect(w.board.visit.state).toBe('idle');
  });

  it('skips a lane that already waits before the first request, as before, unmarked', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.lane({ waitUntil: iso(NOW + 60_000) });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'skipped', why: 'lane_waiting' });
    // A lane the host itself is backing off: the usual skip, not one of the runners' collisions.
    expect(report).not.toHaveProperty('skippedBusy');
  });
});

describe('a site that takes too long (#372)', () => {
  it('tries a board again after a timeout, counts no failure, and only marks its lane', async () => {
    const timeout = Object.assign(new FetchError('timeout', true), { host: HOST });
    const w = world({ answers: { [LIST]: timeout } });
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
    // One board that is slow says nothing of its host: the lane's other boards are read.
    expect(w.calls.backOff).toEqual([]);
    expect(w.calls.timeouts).toEqual([iso(NOW)]);
    expect(w.calls.ended[0]).toMatchObject({ notNows: 1 });
    expect(w.calls.ended[0]).not.toHaveProperty('failures');
    expect(w.calls.counted).toEqual([]);
  });

  it('makes the lane wait when the visit before in it timed out too', async () => {
    const timeout = Object.assign(new FetchError('timeout', true), { host: HOST });
    const w = world({ answers: { [LIST]: timeout } });
    w.cache.set(HOST, '');
    w.lane({ timedOutAt: iso(NOW - 25_000) });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
    // The host is busy, as one that answers 429 without a `Retry-After`: 15 minutes.
    expect(w.calls.backOff).toEqual([iso(NOW + 15 * 60_000)]);
    expect(w.calls.timeouts).toEqual([iso(NOW)]);
  });

  it('forgets a timeout once a visit has read the host', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.cache.set(HOST, '');
    w.lane({ timedOutAt: iso(NOW - 25_000) });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
    expect(w.calls.timeouts).toEqual(['cleared']);
    // Nothing to forget: nothing written.
    const plain = world({ answers: { [LIST]: page(['1']) } });
    await plain.run();
    expect(plain.calls.timeouts).toEqual([]);
  });

  it('takes any answer of the host as the end of its timeout, a long board’s first page too', async () => {
    // The visit before timed out. This one's first page answers; its second times out.
    const w = world({
      answers: {
        [LIST]: page(['1'], { complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: Object.assign(new FetchError('timeout', true), {
          host: HOST,
        }),
      },
    });
    w.cache.set(HOST, '');
    w.lane({ timedOutAt: iso(NOW - 25_000) });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now', written: 1 });
    // Not two in a row: the host answered in between. The mark is the new timeout's.
    expect(w.calls.backOff).toEqual([]);
    expect(w.calls.timeouts).toEqual(['cleared', iso(NOW + 1_000)]);
    // A refusal is an answer too, and so is a body we cannot use.
    for (const answer of [
      httpError('http_error', 404),
      Object.assign(new FetchError('too_large', false), { answeredBy: HOST }),
    ]) {
      const refused = world({ answers: { [LIST]: answer } });
      refused.cache.set(HOST, '');
      refused.lane({ timedOutAt: iso(NOW - 25_000) });
      await refused.run();
      expect(refused.calls.timeouts).toEqual(['cleared']);
    }
  });

  it('never makes the lane wait for a timeout at a host a redirect led to', async () => {
    const other = world({
      answers: {
        [LIST]: Object.assign(new FetchError('timeout', true), { host: 'elsewhere.example.test' }),
      },
    });
    other.cache.set(HOST, '');
    other.lane({ timedOutAt: iso(NOW - 25_000) });
    await expect(other.run()).resolves.toMatchObject({ outcome: 'not_now' });
    expect(other.calls.backOff).toEqual([]);
    expect(other.calls.timeouts).toEqual([]);
  });

  it('still fails a visit on any other fault of the site', async () => {
    for (const code of ['unreachable', 'http_error'] as const) {
      const w = world({ answers: { [LIST]: new FetchError(code, true) } });
      w.cache.set(HOST, '');
      await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: code });
      expect(w.calls.backOff).toEqual([]);
    }
  });
});

describe('a host a redirect led to (#372)', () => {
  it('never makes the lane wait for a 429 another host answered', async () => {
    const w = world({
      answers: { [LIST]: httpError('blocked', 429, '86400', 'elsewhere.example.test') },
    });
    w.cache.set(HOST, '');
    await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
    // This visit waits for its next wave; the lane's other boards do not.
    expect(w.calls.backOff).toEqual([]);
    expect(w.calls.ended[0]).toMatchObject({ notNows: 1 });
  });
});

describe('a site that refuses or fails (#372)', () => {
  it('marks the board blocked on a 403 or a challenge page', async () => {
    const challenge = Object.assign(new FetchError('blocked', false), {
      http: { status: 503, retryAfter: null, challenge: true, host: HOST },
    });
    for (const error of [httpError('blocked', 403), challenge]) {
      const w = world({ answers: { [LIST]: error } });
      await expect(w.run()).resolves.toMatchObject({ outcome: 'blocked', why: 'blocked' });
      expect(w.calls.ended[0]).toMatchObject({ status: 'blocked', lastError: 'blocked' });
      expect(w.calls.backOff).toEqual([]);
      expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    }
  });

  it('obeys robots.txt: a disallowed board is blocked, and nothing is asked of it', async () => {
    const w = world({
      robots: { status: 200, text: 'User-agent: *\nDisallow: /list\n' },
      answers: { [LIST]: page(['1']) },
    });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'blocked',
      why: 'blocked_by_robots',
      requests: 1,
    });
    expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`]);
  });

  it('asks for a robots.txt once a visit, even when its rules are too long to be cached', async () => {
    const long = `User-agent: *\n${Array.from({ length: 9000 }, (_, i) => `Disallow: /private/${i}/${'x'.repeat(8)}`).join('\n')}\n`;
    const w = world({
      robots: { status: 200, text: long },
      answers: {
        [LIST]: page(['1'], { complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: page(['2']),
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', requests: 3 });
    expect(w.cache.size).toBe(0);
    expect(w.calls.requests.filter((url) => url.endsWith('/robots.txt'))).toHaveLength(1);
  });

  it('does not make the lane wait for a robots.txt another host answered', async () => {
    // The lane's robots.txt redirects to the employer's own site, which is busy (or down).
    for (const robots of [
      { status: 429, text: '', retryAfter: '86400', host: 'www.corp.example.test' },
      Object.assign(new FetchError('timeout', true), { host: 'www.corp.example.test' }),
    ]) {
      const w = world({ robots, answers: { [LIST]: page(['1']) } });
      await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
      expect(w.calls.backOff).toEqual([]);
    }
  });

  it('takes a robots.txt answer of the lane’s host as the host answering', async () => {
    const w = world({ robots: { status: 404, text: '' }, answers: { [LIST]: page(['1']) } });
    w.lane({ timedOutAt: iso(NOW - 25_000) });
    await w.run();
    expect(w.calls.timeouts[0]).toBe('cleared');
  });

  it('reads a robots.txt that answers 503, or cannot be reached, as "not now"', async () => {
    for (const robots of [
      { status: 503, text: '', retryAfter: '300' },
      Object.assign(new FetchError('timeout', true), { host: HOST }),
    ]) {
      const w = world({ robots, answers: { [LIST]: page(['1']) } });
      await expect(w.run()).resolves.toMatchObject({ outcome: 'not_now' });
      expect(w.calls.requests).toEqual([`https://${HOST}/robots.txt`]);
      expect(w.calls.backOff).toEqual([
        iso(NOW + (robots instanceof Error ? 15 * 60_000 : 300_000)),
      ]);
      // Nothing is cached: the next visit asks again.
      expect(w.cache.size).toBe(0);
    }
  });

  it('blocks a board that now leads to a host we never read, and counts nothing against its adapter', async () => {
    for (const given of [
      { robots: new RefusedHostError('linkedin.com') },
      { answers: { [LIST]: new RefusedHostError('linkedin.com') } },
    ]) {
      const w = world(given);
      // Not skipped: a skipped board would be asked again at every wave, its jobs open for ever.
      await expect(w.run()).resolves.toMatchObject({ outcome: 'blocked', why: 'never_read' });
      expect(w.calls.ended[0]).toMatchObject({ status: 'blocked', lastError: 'never_read' });
      expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    }
  });

  it('blocks a board whose every listing links to another host, and counts nothing against its adapter (#395)', async () => {
    const w = world({ answers: { [LIST]: { offHost: true } } });
    // #380: said as what it is, not as a host we never read.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'blocked', why: 'moved' });
    expect(w.calls.ended[0]).toMatchObject({ status: 'blocked', lastError: 'moved' });
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    expect(w.calls.tripped).toEqual([]);
  });

  it('fails a board whose answer says it is gone as a 404, never counted toward the trip (#392)', async () => {
    const gone = world({ answers: { [LIST]: { gone: true } } });
    await expect(gone.run()).resolves.toMatchObject({ outcome: 'failed', why: 'not_found' });
    expect(gone.calls.ended[0]).toMatchObject({ failures: 1, lastError: 'not_found' });
    expect(gone.calls.saved).toEqual([]);
    // Not a format failure: the hour's count the trip rule reads is not raised by it.
    expect(gone.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    expect(gone.calls.tripped).toEqual([]);
    // The same as a 404's end.
    const missing = world({ answers: { [LIST]: new FetchError('not_found', false) } });
    await expect(missing.run()).resolves.toMatchObject({ outcome: 'failed', why: 'not_found' });
    expect(missing.calls.ended[0]).toMatchObject({ failures: 1, lastError: 'not_found' });
    expect(missing.calls.counted).toEqual(gone.calls.counted);
  });

  it('counts a failed visit with the fetcher’s code', async () => {
    const w = world({ answers: { [LIST]: new FetchError('unreachable', true) } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: 'unreachable' });
    expect(w.calls.ended[0]).toMatchObject({ failures: 1, lastError: 'unreachable' });
    expect(w.calls.ended[0]).not.toHaveProperty('status');
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
  });

  it('fails a row that points its adapter at another host, without a request', async () => {
    const w = world({
      board: { ref: { ats: 'greenhouse', url: 'https://elsewhere.example.test/list' } },
    });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'invalid_url',
      requests: 0,
    });
    expect(w.calls.logs).toContainEqual(['error', expect.stringContaining('may not call')]);
  });

  it('fails a row whose sitemap lists only another host’s pages, and says so in its own words (#380)', async () => {
    const w = world({ answers: { [LIST]: { offHostSitemap: true } } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: 'invalid_board' });
    expect(w.calls.logs).toContainEqual(['error', expect.stringContaining('another host’s pages')]);
    expect(w.calls.logs).not.toContainEqual(['error', expect.stringContaining('may not call')]);
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    expect(w.calls.tripped).toEqual([]);
  });

  it('fails on a page whose listings mostly could not be read, and closes nothing', async () => {
    // The feed renamed a field: every listing parses to nothing, and the list reads as empty.
    const jobs = await visitedOnce(['1', '2', '3']);
    const w = world({ jobs, answers: { [LIST]: page([], { skipped: 3 }) } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'unreadable_feed',
      written: 0,
      closed: 0,
      held: 0,
    });
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: true }]);
    expect(w.calls.ended[0]).not.toHaveProperty('pendingClose');
    // One odd listing among good ones is only skipped.
    const odd = world({ answers: { [LIST]: page(['1', '2'], { skipped: 1 }) } });
    await expect(odd.run()).resolves.toMatchObject({ outcome: 'read', written: 2 });
  });

  it('ends a list that does not move on, where it would be read for ever', async () => {
    // The feed ignores the place it is asked for: every page is the first again.
    const same = page(['1', '2'], { complete: false, next: '2' });
    const w = world({ answers: { [LIST]: same, [`https://${HOST}/list?page=2`]: same } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'unreadable_feed',
      requests: 3,
      closed: 0,
    });
    expect(w.calls.continued).toEqual([]);
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: true }]);
    // One unreadable listing on the page that comes again does not hide it.
    const odd = page(['1', '2'], { skipped: 1, complete: false, next: '2' });
    const stuck = world({ answers: { [LIST]: odd, [`https://${HOST}/list?page=2`]: odd } });
    await expect(stuck.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'unreadable_feed',
      requests: 3,
    });
    // Nor does a page that is not the last and lists nothing.
    const empty = world({
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: page([], { complete: false, next: '2' }),
      },
    });
    await expect(empty.run()).resolves.toMatchObject({ outcome: 'failed', why: 'unreadable_feed' });
  });

  it('holds back what a read with unreadable listings missed: one of them may be that job', async () => {
    const jobs = await visitedOnce(['1', '2', '3', '4']);
    // Three read, one listing without a title: far from "mostly unreadable".
    const w = world({ jobs, answers: { [LIST]: page(['1', '2', '3'], { skipped: 1 }) } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', closed: 0, held: 1 });
    expect(w.jobs.get('job-4')?.closedAt).toBeUndefined();
    expect(w.files.pending).toMatchObject({ jobIds: ['job-4'] });
    // The same read with every listing readable closes it at once.
    const sure = world({
      jobs: await visitedOnce(['1', '2', '3', '4']),
      answers: { [LIST]: page(['1', '2', '3']) },
    });
    await expect(sure.run()).resolves.toMatchObject({ outcome: 'read', closed: 1, held: 0 });
  });

  it('does not fail a board for one odd posting alone on a later page', async () => {
    const jobs = await visitedOnce(['1', '2', '3']);
    const w = world({
      jobs,
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        // The only listing of the last page has no title.
        [`https://${HOST}/list?page=2`]: page([], { skipped: 1 }),
      },
    });
    // Read; the job the odd listing may be is held back, not closed.
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', closed: 0, held: 1 });
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
    // Five of a run's listings unreadable, and more than were read: the format changed.
    const changed = world({
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: page(['3'], { skipped: 5 }),
      },
    });
    await expect(changed.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'unreadable_feed',
    });
  });

  it('fails a row whose board is another platform’s than its adapter, and throws nothing', async () => {
    const w = world({ board: { ref: { ats: 'lever' } }, answers: { [LIST]: page(['1']) } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'invalid_board',
      requests: 0,
    });
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: false }]);
  });

  it('fails a stored sitemap board on a host another adapter owns, with no request and nothing counted against the adapter', async () => {
    // Workday's own adapter waits on a permission request (#503): the sitemap adapter, reviewed
    // and switched on here, must not read its hosts in its place.
    swap.adapter = sitemapAdapter({ site: { reviewedOn: '2026-12-01' } });
    try {
      for (const host of ['acme.wd5.myworkdayjobs.com', 'wd3.myworkdaysite.com']) {
        const w = world({
          board: {
            boardKey: `sitemap:${host}`,
            ref: {
              ats: 'sitemap',
              host,
              platform: 'site',
              jobPath: '/careers/',
              reviewedOn: '2026-12-01',
              termsUrl: `https://${host}/terms`,
            } as never,
            lane: host,
          },
          switches: { ...ON, adapters: { sitemap: { enabled: true } } } as CatalogSwitches,
          robots: new Error('robots.txt must not be asked for'),
        });
        await expect(w.run()).resolves.toMatchObject({
          outcome: 'failed',
          why: 'invalid_board',
          requests: 0,
        });
        expect(w.calls.requests).toEqual([]);
        expect(w.calls.counted).toEqual([{ boardKey: `sitemap:${host}`, formatFailure: false }]);
        expect(w.calls.tripped).toEqual([]);
        expect(w.calls.saved).toEqual([]);
      }
    } finally {
      swap.adapter = undefined;
    }
  });

  it('fails a row without a board, or whose lane is not its board’s host', async () => {
    for (const board of [{ ref: null as never }, { lane: 'other.example.test' }]) {
      const w = world({ board, answers: { [LIST]: page(['1']) } });
      await expect(w.run()).resolves.toMatchObject({
        outcome: 'failed',
        why: 'invalid_board',
        requests: 0,
      });
    }
  });

  it('gives a visit back without a request when the worker could not hold its message', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    await expect(
      runVisit(w.deps, w.message(), { lastTry: true, release: 'not_held' }),
    ).resolves.toMatchObject({ outcome: 'skipped', why: 'not_held', requests: 0 });
    expect(w.calls.requests).toEqual([]);
    expect(w.calls.backOff).toEqual([]);
    // As any skipped visit: nothing counted against the board.
    expect(w.calls.counted).toEqual([]);
  });

  it('gives the visit back on the last delivery whose message cannot be held, and still fails it', async () => {
    const gone = async () => {
      throw new Error('The message is not in flight');
    };
    const record = (w: ReturnType<typeof world>, receives: string) => ({
      body: w.message(),
      messageId: 'm-1',
      attributes: { MessageGroupId: HOST, ApproximateReceiveCount: receives } as never,
    });
    const retry = async () => {};
    // An earlier delivery: no visit, nothing ended; the next delivery makes it.
    const early = world({ answers: { [LIST]: page(['1']) } });
    await expect(
      visitRecord(record(early, '2'), early.deps, { hold: gone, retry }),
    ).rejects.toThrow('The message is not in flight');
    expect(early.calls.ended).toEqual([]);
    // The last: the visit is ended as skipped without a request, and the failure is thrown,
    // so the message reaches the dead-letter queue and its alarm.
    const w = world({ answers: { [LIST]: page(['1']) } });
    await expect(visitRecord(record(w, '3'), w.deps, { hold: gone, retry })).rejects.toThrow(
      'The message is not in flight',
    );
    expect(w.calls.requests).toEqual([]);
    expect(w.calls.ended).toHaveLength(1);
  });

  it('closes an opted-out board’s jobs though its message could not be held: that makes no request', async () => {
    const w = world({ board: { status: 'opted_out' }, answers: { [LIST]: page(['1']) } });
    await expect(
      runVisit(w.deps, w.message(), { lastTry: true, release: 'not_held' }),
    ).resolves.toMatchObject({ outcome: 'closed_out', requests: 0 });
  });

  it('fails a row that holds another board of the same platform and host', async () => {
    // The adapter reads the row's board as `greenhouse:acme`: not this row's key.
    const w = world({ board: { boardKey: 'greenhouse:other' }, answers: { [LIST]: page(['1']) } });
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'failed',
      why: 'invalid_board',
      requests: 0,
    });
    expect(w.calls.saved).toEqual([]);
  });

  it('makes its fetcher for the board’s own adapter, so a hop to another adapter’s host is refused (#572)', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    await w.run();
    expect(w.calls.readBy).toEqual(['greenhouse']);
  });

  it('blocks a board whose own host is now one we never read, without a request', async () => {
    const w = world({ board: { lane: 'www.linkedin.com' }, answers: { [LIST]: page(['1']) } });
    // Skipped, it would be queued again at every wave with its jobs open for ever.
    await expect(w.run()).resolves.toMatchObject({
      outcome: 'blocked',
      why: 'never_read',
      requests: 0,
    });
    expect(w.calls.ended[0]).toMatchObject({ status: 'blocked', lastError: 'never_read' });
  });

  it('does not obey a wait longer than any it writes', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.cache.set(HOST, '');
    // A bad write: obeyed, it would stop the lane until the item is gone.
    w.lane({ waitUntil: '2099-01-01T00:00:00.000Z' });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', requests: 1 });
    expect(Math.max(0, ...w.calls.sleeps)).toBeLessThanOrEqual(1_000);
    // A day at most is ours, and is obeyed.
    const waiting = world({ answers: { [LIST]: page(['1']) } });
    waiting.lane({ waitUntil: iso(NOW + DAY) });
    await expect(waiting.run()).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'lane_waiting',
    });
  });

  it('reads on past a page of nothing but unreadable listings', async () => {
    const w = world({
      answers: {
        [LIST]: page(['1', '2', '3', '4'], { complete: false, next: '2' }),
        // Not "a list that does not move on", and too few to be a changed format.
        [`https://${HOST}/list?page=2`]: page([], { skipped: 3, complete: false, next: '3' }),
        [`https://${HOST}/list?page=3`]: page(['5']),
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', written: 5 });
  });

  it('counts the visit and ends it though its files could not be removed', async () => {
    const w = world({ answers: { [LIST]: { broken: true } } });
    w.deps.files.deletePlace = async () => {
      throw new Error('S3 is not answering');
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: 'unreadable_feed' });
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: true }]);
  });

  it('ends the visit though it could not be counted: the message does not come back for a count', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.deps.visits.countVisit = async () => {
      throw new Error('DynamoDB is throttling');
    };
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read', written: 1 });
    expect(w.calls.ended).toHaveLength(1);
    expect(w.calls.logs).toContainEqual(['error', expect.stringContaining('Could not count')]);
  });

  it('comes back when a setting could not be read, and ends for the next wave on its last delivery', async () => {
    const w = world({ answers: { [LIST]: page(['1']) } });
    w.deps.costMode = async () => {
      throw new SettingsUnreadableError('The cost mode could not be read');
    };
    await expect(w.run()).rejects.toThrow(SettingsUnreadableError);
    expect(w.calls.ended).toEqual([]);
    await expect(runVisit(w.deps, w.message(), { lastTry: true })).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'settings_unreadable',
      requests: 0,
    });
    expect(Date.parse(w.calls.ended[0]?.nextVisitAt ?? '')).toBeGreaterThan(NOW);
    // Anything else is still thrown on the last delivery.
    const other = world({ answers: { [LIST]: page(['1']) } });
    other.deps.switches = async () => {
      throw new Error('A fault in the code');
    };
    await expect(runVisit(other.deps, other.message(), { lastTry: true })).rejects.toThrow(
      'A fault in the code',
    );
  });

  it('fails on a changed format without writing the page, and trips the adapter when the hour says so', async () => {
    const jobs = await visitedOnce(['1']);
    const w = world({
      jobs,
      answers: { [LIST]: { broken: true } },
      hour: { visits: 40, formatFailures: 20, failedBoards: 5 },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', why: 'unreadable_feed' });
    expect(w.calls.saved).toEqual([]);
    expect(w.calls.counted).toEqual([{ boardKey: BOARD, formatFailure: true }]);
    expect(w.calls.tripped).toEqual(['greenhouse']);
    expect(w.calls.logs).toContainEqual(['error', ADAPTER_TRIPPED]);

    // One odd board does not: the hour's counts are below the rule.
    const odd = world({ answers: { [LIST]: { broken: true } } });
    await odd.run();
    expect(odd.calls.tripped).toEqual([]);
    // Nor an adapter that is tripped already.
    const again = world({
      answers: { [LIST]: { broken: true } },
      hour: { visits: 40, formatFailures: 20, failedBoards: 5, tripped: true },
    });
    await again.run();
    expect(again.calls.tripped).toEqual([]);
  });

  it('keeps what an earlier page wrote when a later one fails', async () => {
    const w = world({
      answers: {
        [LIST]: page(['1', '2'], { complete: false, next: '2' }),
        [`https://${HOST}/list?page=2`]: new FetchError('unreachable', true),
      },
    });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'failed', written: 2, closed: 0 });
    // The board's count stays true, and the saved validator no longer describes the table.
    expect(w.calls.ended[0]).toMatchObject({ open: 2, validator: null, failures: 1 });
  });

  it('closes the jobs of a board that has been failing for 30 days, and removes it', async () => {
    const jobs = await visitedOnce(['1', '2'], NOW - 60 * DAY);
    const w = world({
      jobs,
      board: {
        status: 'failing',
        tier: 'failing',
        failures: 11,
        failingSince: iso(NOW - 31 * DAY),
        failingFrom: 7,
        lastVisitAt: iso(NOW - 7 * DAY),
        counts: { open: 2, detailsWanted: 0 },
        pendingClose: { visitId: VISIT, at: iso(NOW - 40 * DAY), count: 2 },
      },
      answers: { [LIST]: new FetchError('unreachable', false) },
    });
    const report = await w.run();
    expect(report).toMatchObject({ outcome: 'failed', closed: 2 });
    expect([...w.jobs.values()].map((job) => job.closedReason)).toEqual([
      'board_failing',
      'board_failing',
    ]);
    expect(w.calls.ended[0]).toMatchObject({ status: 'removed', open: 0, pendingClose: null });
  });
});

describe('the end of a visit (#372)', () => {
  it('reports a visit the planner took back, and counts nothing for it', async () => {
    const w = world({ ended: 'lost', answers: { [LIST]: page(['1']) } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'lost' });
    expect(w.calls.counted).toEqual([]);
    expect(w.calls.deleted).toEqual(['place']);
  });

  it('still counts a visit whose status a person had set meanwhile', async () => {
    const w = world({ ended: 'status_kept', answers: { [LIST]: page(['1']) } });
    await expect(w.run()).resolves.toMatchObject({ outcome: 'read' });
    expect(w.calls.counted).toHaveLength(1);
  });
});

// The fake adapter's answers are typed loosely; this keeps the shape honest.
const _shape: ListResult = page(['1']) as ListResult;
void _shape;
