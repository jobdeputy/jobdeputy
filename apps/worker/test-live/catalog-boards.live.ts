import { ADAPTERS, adapterById, hostChecked, isNeverRead } from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import { createFetcher, decodeBody, USER_AGENT } from '../src/fetch/fetcher.js';

/**
 * #373 (decision on #373): every night, one public board per adapter, read once with the real
 * adapter and the real fetcher (our honest user agent, the never-read list), so a board format
 * that changed shows up in the nightly report before the catalog's visits fail on it. One
 * request per adapter for its list's first page (and the host's robots.txt, which the fetcher
 * reads first, as every visit does), nothing else. No AWS, no stored data. A host that refuses
 * our bot (a 403 or 429, even on robots.txt) fails here too: the catalog's visits would fail on
 * it the same way.
 *
 * The boards: large employers' public job boards, read through the feeds they publish for that.
 * When one closes or moves, replace it with another of the same platform.
 */
export const LIVE_BOARDS: Record<string, string> = {
  greenhouse: 'https://boards.greenhouse.io/gitlab',
  lever: 'https://jobs.lever.co/palantir',
  ashby: 'https://jobs.ashbyhq.com/ramp',
  workable: 'https://apply.workable.com/huggingface/',
  workday: 'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite',
};

describe('one real board per adapter (nightly, #373)', () => {
  it('lists a board for every adapter', () => {
    expect(Object.keys(LIVE_BOARDS).sort()).toEqual(ADAPTERS.map((a) => a.id).sort());
  });

  it.each(Object.entries(LIVE_BOARDS))('%s: reads its board’s first page', async (id, url) => {
    const adapter = adapterById(id);
    if (!adapter) throw new Error(`No adapter ${id}`);
    const ref = adapter.boardFromUrl(new URL(url));
    if (!ref) throw new Error(`${id} cannot place ${url}`);
    const fetcher = createFetcher({ refuseHost: isNeverRead });
    let requests = 0;
    const result = await adapter.listJobs(
      ref,
      {},
      {
        now: new Date(),
        // As a visit calls it: only the adapter's own hosts, on every redirect too.
        fetch: hostChecked(adapter, async (u, options) => {
          requests += 1;
          if (requests > 1) throw new Error('One request per adapter');
          const page = await fetcher.fetch(u, options);
          return { url: page.url, text: decodeBody(page) };
        }),
      },
    );
    expect(requests).toBe(1);
    expect(USER_AGENT).toMatch(/^JobDeputyBot\//);
    expect('jobs' in result).toBe(true);
    if (!('jobs' in result)) return;
    // A board this size lists jobs; a format change reads as none, or as all skipped.
    expect(result.jobs.length, `${id}: no jobs read`).toBeGreaterThan(0);
    expect(result.skipped, `${id}: listings not readable`).toBeLessThan(result.jobs.length);
    for (const job of result.jobs.slice(0, 5)) {
      expect(job.title, id).toBeTruthy();
      expect(job.jobUrl, id).toMatch(/^https:\/\//);
    }
  });
});
