import { appendFileSync } from 'node:fs';
import { ADAPTERS, adapterById, hostChecked, isNeverRead } from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import { createFetcher, decodeBody, USER_AGENT } from '../src/fetch/fetcher.js';
import { notNow } from './not-now.js';

/**
 * #373 (decision on #373): every night, one public board per adapter, read once with the real
 * adapter and the real fetcher (our honest user agent, the never-read list), so a board format
 * that changed shows up in the nightly report before the catalog's visits fail on it. One
 * request per adapter for its list's first page (and the host's robots.txt, which the fetcher
 * reads first, as every visit does), nothing else. No AWS, no stored data. A 429 or 503 (even
 * on robots.txt) is "not now", as for a visit: that board is skipped with a note, and the check
 * does not fail. A 403 fails it: the catalog's visits would be blocked the same way.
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
  // #392: read every night, though the adapter stays off for the catalog until switched on.
  gem: 'https://jobs.gem.com/retool',
  // #395: the platforms' own career sites, read every night though both adapters stay off for
  // the catalog until switched on.
  teamtailor: 'https://career.teamtailor.com/jobs',
  pinpoint: 'https://workwithus.pinpointhq.com/',
  // #397: Zoho's own career site, on its own domain; read every night though the adapter stays
  // off for the catalog until switched on.
  zohorecruit: 'https://careers.zohocorp.com/jobs/Careers',
};

describe('one real board per adapter (nightly, #373)', () => {
  it('lists a board for every adapter', () => {
    // #391: the sitemap adapter reads no platform yet (none is reviewed, SITEMAP_PLATFORMS), so
    // it has no real board here; one joins with the first platform switched on.
    const nightly = ADAPTERS.filter((a) => a.id !== 'sitemap').map((a) => a.id);
    expect(Object.keys(LIVE_BOARDS).sort()).toEqual(nightly.sort());
  });

  it.for(Object.entries(LIVE_BOARDS))(
    '%s: reads its board’s first page',
    async ([id, url], ctx) => {
      const adapter = adapterById(id);
      if (!adapter) throw new Error(`No adapter ${id}`);
      const ref = adapter.boardFromUrl(new URL(url));
      if (!ref) throw new Error(`${id} cannot place ${url}`);
      const fetcher = createFetcher({ refuseHost: isNeverRead });
      let requests = 0;
      const read = adapter.listJobs(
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
      let result: Awaited<typeof read>;
      try {
        result = await read;
      } catch (error) {
        if (!notNow(error)) throw error;
        // As a visit: "not now". Shown in the run's log, not a failure (see #375 for Workday).
        const note = `${id}: not now (${(error as Error).message})`;
        // A warning on the nightly run's summary page (GitHub reads it from the log).
        console.log(`::warning title=Real-board check::${note}`);
        // The nightly email lists the adapters that went unchecked.
        if (process.env.LIVE_SKIPPED_FILE)
          appendFileSync(process.env.LIVE_SKIPPED_FILE, `${note}\n`);
        ctx.skip(note);
        return;
      }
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
    },
  );
});
