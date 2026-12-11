import {
  type AdapterFetch,
  ashby,
  forgetSitemapMark,
  gem,
  hashId,
  pinpoint,
  SITEMAP_PLATFORMS,
  type SitemapBoard,
  sitemapAdapter,
  teamtailor,
  zohoRecruit,
} from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import {
  boardsToReclassify,
  type ReclassifyCandidate,
  reclassifyVersion,
} from '../src/catalog-reclassify.js';
import { carriesText, textValidator, trustedValidator } from '../src/catalog-visit.js';

const idle = { state: 'idle', seq: 3 };
const board = (key: string, over: Partial<ReclassifyCandidate> = {}): ReclassifyCandidate => ({
  boardKey: key,
  status: 'ok',
  adapter: key.split(':')[0] as string,
  visit: idle,
  open: 5,
  ...over,
});
const keys = (boards: readonly ReclassifyCandidate[]) => boards.map((b) => b.boardKey);

describe('which boards the reclassify script queues (#380)', () => {
  it('queues the boards not yet queued for this version, in key order, and counts the rest', () => {
    const { due, pending, queuedBefore, busy } = boardsToReclassify(
      [
        board('greenhouse:c', { reclassifyQueuedFor: 1 }),
        board('greenhouse:a'),
        board('greenhouse:b', { reclassifyQueuedFor: 2 }),
        board('greenhouse:d', { reclassifyQueuedFor: 3 }),
      ],
      2,
    );
    expect(keys(due)).toEqual(['greenhouse:a', 'greenhouse:c', 'greenhouse:d']);
    expect({ pending, queuedBefore, busy }).toEqual({ pending: 3, queuedBefore: 1, busy: 0 });
  });

  it('leaves boards with no open job, stopped or blocked boards, and boards busy with a visit', () => {
    const { due, busy, pending } = boardsToReclassify(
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
    expect(keys(due)).toEqual(['greenhouse:failing']);
    // The busy board is still not queued for this version: the end is not reached.
    expect({ busy, pending }).toEqual({ busy: 1, pending: 2 });
  });

  it('never stalls on boards whose visit ended without running', () => {
    // Their visits end `adapter_off`, `cost_low` or `failed_last_try`: nothing on the board says
    // so, and the script does not wait for it.
    const boards = [
      board('greenhouse:a'),
      board('greenhouse:b'),
      board('greenhouse:c'),
      board('workday:d'),
      board('workday:e'),
    ];
    const queue = () => {
      const { due } = boardsToReclassify(boards, 2, { limit: 3 });
      for (const one of due) Object.assign(one, { reclassifyQueuedFor: 2 });
      return keys(due);
    };
    expect(queue()).toEqual(['greenhouse:a', 'greenhouse:b', 'greenhouse:c']);
    expect(queue()).toEqual(['workday:d', 'workday:e']);
    expect(queue()).toEqual([]);
    expect(boardsToReclassify(boards, 2)).toMatchObject({ pending: 0, queuedBefore: 5 });
    // `--again` queues them once more (after a rollback, or a visit that never ran).
    expect(keys(boardsToReclassify(boards, 2, { again: true, limit: 2 }).due)).toEqual([
      'greenhouse:a',
      'greenhouse:b',
    ]);
  });

  it('takes the boards queued again oldest first, so a limit below their number moves on', () => {
    const at = (minute: number) => `2026-12-10T10:${String(minute).padStart(2, '0')}:00.000Z`;
    const boards = Array.from({ length: 7 }, (_, i) =>
      board(`greenhouse:b${i}`, { reclassifyQueuedFor: 2, reclassifyQueuedAt: at(i) }),
    );
    let minute = 10;
    const queue = () => {
      const { due, left } = boardsToReclassify(boards, 2, { again: true, limit: 3 });
      for (const one of due) Object.assign(one, { reclassifyQueuedAt: at(minute++) });
      return { due: keys(due), left };
    };
    expect(queue()).toEqual({
      due: ['greenhouse:b0', 'greenhouse:b1', 'greenhouse:b2'],
      left: { fresh: 0, again: 4 },
    });
    // The oldest time left in the group: once it passes the time the runs began, all are done.
    expect(boardsToReclassify(boards, 2, { again: true, limit: 3 }).againOldest).toBe(at(6));
    expect(boardsToReclassify(boards, 2, { again: true }).againOldest).toBeUndefined();
    expect(queue().due).toEqual(['greenhouse:b3', 'greenhouse:b4', 'greenhouse:b5']);
    expect(queue().due).toEqual(['greenhouse:b6', 'greenhouse:b0', 'greenhouse:b1']);
    // One with no time (queued before it was recorded) is the oldest.
    const { reclassifyQueuedAt: _, ...untimed } = boards[4] as ReclassifyCandidate;
    boards[4] = untimed;
    expect(keys(boardsToReclassify(boards, 2, { again: true, limit: 1 }).due)).toEqual([
      'greenhouse:b4',
    ]);
  });

  it('says how many of each group are left after the limit', () => {
    const boards = [
      board('greenhouse:a'),
      board('greenhouse:b'),
      board('greenhouse:c', { reclassifyQueuedFor: 2 }),
    ];
    expect(boardsToReclassify(boards, 2, { limit: 1 }).left).toEqual({ fresh: 1, again: 0 });
    expect(boardsToReclassify(boards, 2, { again: true, limit: 1 }).left).toEqual({
      fresh: 1,
      again: 1,
    });
    expect(boardsToReclassify(boards, 2, { again: true }).left).toEqual({ fresh: 0, again: 0 });
  });

  it('queues for the deployed version only: the one given must be the checkout’s', () => {
    expect(() => reclassifyVersion(undefined, 2)).toThrow(/--version/);
    expect(() => reclassifyVersion('1', 2)).toThrow(/checkout/);
    expect(() => reclassifyVersion('x', 2)).toThrow(/--version/);
    expect(reclassifyVersion('2', 2)).toBe(2);
  });

  it('puts the boards not yet queued before those queued again, and keeps one adapter', () => {
    const boards = [
      board('greenhouse:a', { reclassifyQueuedFor: 2 }),
      board('greenhouse:b'),
      board('workday:c'),
    ];
    expect(keys(boardsToReclassify(boards, 2, { again: true }).due)).toEqual([
      'greenhouse:b',
      'workday:c',
      'greenhouse:a',
    ]);
    expect(boardsToReclassify(boards, 2, { adapter: 'workday' })).toMatchObject({
      due: [{ boardKey: 'workday:c' }],
      pending: 1,
      queuedBefore: 0,
    });
  });
});

describe('a text list’s validator, tied to the readers’ version (#380)', () => {
  it('is trusted only with the current readers’ version', () => {
    expect(trustedValidator(textValidator('list:abc', 3), 3)).toBe('list:abc');
    // Another version, or one stored before #380 or by an older build: not trusted.
    expect(trustedValidator(textValidator('list:abc', 2), 3)).toBeUndefined();
    expect(trustedValidator('list:abc', 3)).toBeUndefined();
    expect(trustedValidator(undefined, 3)).toBeUndefined();
    expect(trustedValidator('r3list:abc', 3)).toBeUndefined();
    expect(trustedValidator('x|r3|list:abc', 3)).toBeUndefined();
    expect(trustedValidator('r|list:abc', 3)).toBeUndefined();
  });

  it('splits at the first `|`, so an adapter’s own may hold one', () => {
    expect(trustedValidator(textValidator('a|b|c', 1), 1)).toBe('a|b|c');
    expect(trustedValidator(textValidator('r1|x', 1), 1)).toBe('r1|x');
  });

  it('applies to feeds whose list carries text, never to the sitemap or a list without text', () => {
    const feed = (descriptionInList: boolean) =>
      ({ family: 'feed', supports: { descriptionInList, etag: false, postedAt: 'none' } }) as const;
    expect(carriesText(feed(true))).toBe(true);
    expect(carriesText(feed(false))).toBe(false);
    expect(carriesText({ ...feed(true), family: 'sitemap' })).toBe(false);
  });

  it('applies to Ashby, Gem, Teamtailor, Pinpoint and Zoho Recruit, whose list hashes never look prefixed', () => {
    for (const adapter of [ashby, gem, teamtailor, pinpoint, zohoRecruit]) {
      expect(carriesText(adapter)).toBe(true);
    }
    // Their validator is a list hash (`list:<32 hex>`, the adapters' contract test).
    const hash = `list:${'0'.repeat(32)}`;
    expect(trustedValidator(hash, 1)).toBeUndefined();
    expect(trustedValidator(textValidator(hash, 1), 1)).toBe(hash);
  });
});

describe('the sitemap adapter’s validator (#380)', () => {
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
    // Its list carries text, but its validator is kept as it is (no readers' version).
    expect(carriesText(adapter)).toBe(false);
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
      const validator = carriesText(adapter) ? trustedValidator(saved, 1) : saved;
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

  it('reads again, once its validator is forgotten, a page whose job the catalog did not store', async () => {
    const day = 86_400_000;
    const first = new Date('2026-12-10T12:00:00Z');
    const page = `https://${HOST}/jobs/6000/job-new/job`;
    // A job the catalog holds open, its page unchanged for weeks.
    const old = `https://${HOST}/jobs/6001/job-old/job`;
    const posting = (title: string) =>
      `<script type="application/ld+json">{"@type":"JobPosting","title":"${title}","description":"Work."}</script>`;
    const dated: Record<string, string> = {
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: `<urlset><url><loc>${page}</loc><lastmod>2026-12-09</lastmod></url><url><loc>${old}</loc><lastmod>2026-11-01</lastmod></url></urlset>`,
      [page]: posting('New job'),
      [old]: posting('Old job'),
    };
    const held = new Set<string>();
    const visit = async (now: Date, validator: string | undefined) => {
      const asked: string[] = [];
      const fetch: AdapterFetch = async (url) => {
        asked.push(url);
        const text = dated[url];
        if (text === undefined) throw new Error(`Unexpected request: ${url}`);
        return { url, text };
      };
      // The readers threw on its job: the catalog holds nothing open.
      const result = await adapter.listJobs(ref, validator !== undefined ? { validator } : {}, {
        fetch,
        now,
        heldOpen: async (ids) => new Set(ids.filter((id) => held.has(id))),
        since: new Date(now.getTime() - day),
      });
      return { result, asked };
    };
    const one = await visit(first, undefined);
    expect(one.asked).toContain(page);
    if ('unchanged' in one.result) throw new Error('A first read is never unchanged');
    const saved = one.result.validator;
    for (const job of one.result.jobs) if (job.jobUrl === old) held.add(job.jobId);
    expect(held.size).toBe(1);
    // Kept, the validator moves its mark past the page: the next visit never asks for it.
    const kept = await visit(new Date(first.getTime() + day), saved);
    expect(kept.asked).not.toContain(page);
    // Forgotten (the visit saves none), the page before the mark is read again.
    const forgotten = await visit(new Date(first.getTime() + day), undefined);
    expect(forgotten.asked).toContain(page);
    // So is it with only the mark forgotten, and the round's turn keeps moving from where it
    // stood, where a validator forgotten whole starts the round again.
    const turn = (result: Awaited<ReturnType<typeof visit>>['result']) =>
      'unchanged' in result ? Number.NaN : Number(result.validator?.split(':')[3]);
    const marked = forgetSitemapMark(saved);
    expect(marked).toMatch(/^sitemap:x::\d+:\d+$/);
    const kept2 = await visit(new Date(first.getTime() + day), marked);
    expect(kept2.asked).toContain(page);
    // The held page before the last complete read is not read again (not in its turn).
    expect(kept2.asked).not.toContain(old);
    expect(turn(kept2.result)).toBeGreaterThan(turn(forgotten.result));
    expect(turn(kept2.result)).toBeGreaterThan(turn(one.result));
    // One that is not the adapter's is not changed into one.
    expect(forgetSitemapMark('list:abc')).toBeUndefined();
    expect(forgetSitemapMark(undefined)).toBeUndefined();
  });

  it('reads again in a few requests, with the previous mark kept, a page whose new job the catalog did not store', async () => {
    const day = 86_400_000;
    const first = new Date('2026-12-10T12:00:00Z');
    // Five pages the catalog does not hold open (closed jobs), unchanged for weeks (a day
    // apart: a sitemap that dates every page alike says nothing).
    const old = Array.from({ length: 5 }, (_, i) => `https://${HOST}/jobs/${7000 + i}/old/job`);
    const dated = (pages: string[]) =>
      pages.map((u, i): [string, string] => [u, `2026-11-0${i + 1}`]);
    const fresh = `https://${HOST}/jobs/7100/new/job`;
    const posting = (title: string) =>
      `<script type="application/ld+json">{"@type":"JobPosting","title":"${title}","description":"Work."}</script>`;
    const urls = (pages: Array<[string, string]>) =>
      `<urlset>${pages.map(([u, d]) => `<url><loc>${u}</loc><lastmod>${d}</lastmod></url>`).join('')}</urlset>`;
    const site: Record<string, string> = {
      [`https://${HOST}/robots.txt`]: '',
      [`https://${HOST}/sitemap.xml`]: urls(dated(old)),
      ...Object.fromEntries(old.map((u) => [u, posting('Old job')])),
      [fresh]: posting('New job'),
    };
    const visit = async (now: Date, validator: string | undefined) => {
      const asked: string[] = [];
      const fetch: AdapterFetch = async (url) => {
        asked.push(url);
        const text = site[url];
        if (text === undefined) throw new Error(`Unexpected request: ${url}`);
        return { url, text };
      };
      const result = await adapter.listJobs(ref, validator !== undefined ? { validator } : {}, {
        fetch,
        now,
        heldOpen: async () => new Set<string>(),
        since: new Date(now.getTime() - day),
      });
      if ('unchanged' in result) throw new Error('Not unchanged here');
      return { result, asked };
    };
    const previous = (await visit(first, undefined)).result.validator;
    // The new page; its job is one the readers throw on, so the visit keeps the previous mark.
    site[`https://${HOST}/sitemap.xml`] = urls([...dated(old), [fresh, '2026-12-11']]);
    const lost = await visit(new Date(first.getTime() + day), previous);
    expect(lost.asked).toContain(fresh);
    const marked = forgetSitemapMark(lost.result.validator, previous);
    expect(marked?.split(':')[2]).toBe(previous?.split(':')[2]);
    const again = await visit(new Date(first.getTime() + 2 * day), marked);
    // robots.txt, the sitemap, the page dated on the mark itself, and the new page: none of the
    // four older ones.
    expect(again.asked).toEqual([
      `https://${HOST}/robots.txt`,
      `https://${HOST}/sitemap.xml`,
      old[4],
      fresh,
    ]);
    // With no mark at all, every page the catalog does not hold is read.
    const whole = await visit(
      new Date(first.getTime() + 2 * day),
      forgetSitemapMark(lost.result.validator),
    );
    expect(whole.asked.length).toBe(again.asked.length + 4);
    // The round's place is the new validator's.
    expect(marked?.split(':').slice(3)).toEqual(lost.result.validator?.split(':').slice(3));
  });
});
