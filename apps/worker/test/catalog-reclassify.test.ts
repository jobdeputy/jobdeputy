import {
  type AdapterFetch,
  hashId,
  SITEMAP_PLATFORMS,
  type SitemapBoard,
  sitemapAdapter,
} from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import { boardsToReclassify, type ReclassifyCandidate } from '../src/catalog-reclassify.js';
import { sendsValidator } from '../src/catalog-visit.js';

const idle = { state: 'idle', seq: 3 };
const board = (key: string, over: Partial<ReclassifyCandidate> = {}): ReclassifyCandidate => ({
  boardKey: key,
  status: 'ok',
  visit: idle,
  open: 5,
  ...over,
});

describe('which boards the reclassify script queues (#380)', () => {
  it('queues the boards read with another classifier version, never read again, or after a rollback', () => {
    const { due, busy, done } = boardsToReclassify(
      [
        board('greenhouse:c', { classifierVersion: 1 }),
        board('greenhouse:a'),
        board('greenhouse:b', { classifierVersion: 2 }),
        board('greenhouse:d', { classifierVersion: 3 }),
      ],
      2,
    );
    expect(due.map((b) => b.boardKey)).toEqual(['greenhouse:a', 'greenhouse:c', 'greenhouse:d']);
    expect({ busy, done }).toEqual({ busy: 0, done: 1 });
  });

  it('leaves boards with no open job, stopped or blocked boards, and boards busy with a visit', () => {
    const { due, busy } = boardsToReclassify(
      [
        board('greenhouse:empty', { open: 0 }),
        board('greenhouse:opted', { status: 'opted_out' }),
        board('greenhouse:paused', { status: 'paused' }),
        board('greenhouse:removed', { status: 'removed' }),
        board('greenhouse:busy', { visit: { state: 'running', seq: 4 } }),
        board('greenhouse:blocked', { status: 'blocked' }),
        board('greenhouse:failing', { status: 'failing' }),
      ],
      1,
    );
    expect(due.map((b) => b.boardKey)).toEqual(['greenhouse:failing']);
    expect(busy).toBe(1);
  });

  it('takes at most the limit, by key', () => {
    const boards = ['greenhouse:z', 'greenhouse:y', 'greenhouse:x'].map((key) => board(key));
    expect(boardsToReclassify(boards, 1, 2).due.map((b) => b.boardKey)).toEqual([
      'greenhouse:x',
      'greenhouse:y',
    ]);
  });

  it('does not queue a board its reclassify visit ran for, marked or not, so each run makes progress', () => {
    // More boards whose list carries text than the limit: a reclassify visit runs on each and
    // leaves it unmarked (its list visit marks it).
    const boards = Array.from({ length: 450 }, (_, i) =>
      board(`ashby:${String(i).padStart(3, '0')}`),
    );
    const queued = new Set<string>();
    for (let run = 0; run < 3; run++) {
      const { due } = boardsToReclassify(boards, 2, 200);
      for (const one of due) {
        expect(queued.has(one.boardKey)).toBe(false);
        queued.add(one.boardKey);
        // Its visit ran for version 2 and did not mark it.
        Object.assign(one, { reclassifyRanFor: 2 });
      }
    }
    expect(queued.size).toBe(450);
    expect(boardsToReclassify(boards, 2, 200)).toMatchObject({ due: [], ran: 450, done: 0 });
  });

  it('takes the boards never queued first, then those last run for another version', () => {
    const { due } = boardsToReclassify(
      [
        board('greenhouse:a', { reclassifyRanFor: 1 }),
        board('greenhouse:b'),
        board('greenhouse:c', { reclassifyRanFor: 1, classifierVersion: 1 }),
        board('greenhouse:d'),
      ],
      2,
      3,
    );
    expect(due.map((b) => b.boardKey)).toEqual(['greenhouse:b', 'greenhouse:d', 'greenhouse:a']);
  });
});

describe('the sitemap adapter’s validator while its board is not marked (#380)', () => {
  const HOST = 'careers-acme.icims.com';
  const ref: SitemapBoard = {
    ats: 'sitemap',
    host: HOST,
    platform: 'icims',
    sitemap: '/sitemap.xml',
  };
  const loc = (i: number) => `https://${HOST}/jobs/${5000 + i}/job-${i}/job`;
  const ids = [0, 1].map((i) => hashId(`ats:sitemap:${HOST}:${5000 + i}`));
  // Two pages the catalog holds open, with no `lastmod`.
  const answers: Record<string, string> = {
    [`https://${HOST}/robots.txt`]: '',
    [`https://${HOST}/sitemap.xml`]: `<urlset><url><loc>${loc(0)}</loc></url><url><loc>${loc(1)}</loc></url></urlset>`,
  };
  for (const i of [0, 1]) {
    answers[loc(i)] =
      `<script type="application/ld+json">{"@type":"JobPosting","title":"Job ${i}","description":"Work ${i}."}</script>`;
  }
  const adapter = sitemapAdapter({ ...SITEMAP_PLATFORMS, icims: { reviewedOn: '2026-12-10' } });

  it('is sent, so its round of re-reads moves on and reads every page it holds', async () => {
    const start = Date.parse('2026-12-10T12:00:00Z');
    const day = 86_400_000;
    // A board whose list carries text, not marked with the deployed version.
    const unmarked = { classifierVersion: 0 };
    expect(sendsValidator(adapter, unmarked, 1)).toBe(true);
    let saved: string | undefined;
    const read = new Map<string, number>();
    for (let visit = 1; visit <= 56; visit++) {
      const now = new Date(start + visit * day);
      const fetch: AdapterFetch = async (url) => {
        if (url.includes('/jobs/')) read.set(url, (read.get(url) ?? 0) + 1);
        const text = answers[url];
        if (text === undefined) throw new Error(`Unexpected request: ${url}`);
        return { url, text };
      };
      const validator = sendsValidator(adapter, unmarked, 1) ? saved : undefined;
      const result = await adapter.listJobs(ref, validator !== undefined ? { validator } : {}, {
        fetch,
        now,
        heldOpen: async (asked) => new Set(asked.filter((id) => ids.includes(id))),
        since: new Date(now.getTime() - day),
      });
      if (!('unchanged' in result) && result.validator !== undefined) saved = result.validator;
    }
    // Each page is read again in its turn, about every two weeks.
    expect(read.get(loc(0)) ?? 0).toBeGreaterThanOrEqual(3);
    expect(read.get(loc(1)) ?? 0).toBeGreaterThanOrEqual(3);
  });

  it('is withheld only on a feed whose list carries text, while its board is not marked', () => {
    const feed = (descriptionInList: boolean) =>
      ({ family: 'feed', supports: { descriptionInList, etag: false, postedAt: 'none' } }) as const;
    expect(sendsValidator(feed(true), { classifierVersion: 0 }, 1)).toBe(false);
    expect(sendsValidator(feed(true), {}, 1)).toBe(false);
    expect(sendsValidator(feed(true), { classifierVersion: 1 }, 1)).toBe(true);
    expect(sendsValidator(feed(false), {}, 1)).toBe(true);
  });
});
