import { WORKDAY_EMPLOYERS } from '@jobdeputy/shared/workday-employers';
import { describe, expect, it, vi } from 'vitest';
import { EMPLOYER_LINKS_PAGE, employerLinksPage } from '../src/employer-links.js';

/** Synthetic employers only. */
const EMPLOYERS = Array.from({ length: 8 }, (_, i) => ({
  company: `Employer ${i}`,
  url: `https://employer${i}.wd5.myworkdayjobs.com/Careers`,
}));
const off = async () => [];
const names = (page: { employers: { company: string }[] }) =>
  page.employers.map((e) => Number(e.company.split(' ')[1]));

describe('large employers to link to (#634)', () => {
  it('gives a few at a time, in order, then no more', async () => {
    const deps = { adaptersOn: off, employers: EMPLOYERS };
    const first = await employerLinksPage(0, deps);
    expect(first).toEqual({ employers: EMPLOYERS.slice(0, 6), nextOffset: EMPLOYER_LINKS_PAGE });
    expect(await employerLinksPage(6, deps)).toEqual({ employers: EMPLOYERS.slice(6) });
    expect(await employerLinksPage(8, deps)).toEqual({ employers: [] });
  });

  it('gives none while the catalog reads Workday, and asks nothing of the table', async () => {
    const boardStatus = vi.fn(async () => undefined);
    const deps = { adaptersOn: async () => ['workday'], boardStatus, employers: EMPLOYERS };
    expect(await employerLinksPage(0, deps)).toEqual({ employers: [] });
    expect(boardStatus).not.toHaveBeenCalled();
    const others = { ...deps, adaptersOn: async () => ['greenhouse'] };
    expect((await employerLinksPage(0, others)).employers).toHaveLength(6);
  });

  it('never gives one that opted out or is paused, by its board’s key in the catalog', async () => {
    const rows: Record<string, { status: string }> = {
      'workday:employer1.wd5.myworkdayjobs.com/careers': { status: 'opted_out' },
      'workday:employer2.wd5.myworkdayjobs.com/careers': { status: 'paused' },
      'workday:employer3.wd5.myworkdayjobs.com/careers': { status: 'new' },
    };
    const page = await employerLinksPage(0, {
      adaptersOn: off,
      boardStatus: async (key) => rows[key],
      employers: EMPLOYERS,
    });
    expect(names(page)).toEqual([0, 3, 4, 5]);
    // The next few start where these ended, not after how many were shown.
    expect(page.nextOffset).toBe(6);
  });

  it('leaves out one whose status can’t be read, never linked on a guess', async () => {
    const page = await employerLinksPage(0, {
      adaptersOn: off,
      boardStatus: async (key) => {
        if (key.includes('employer4')) throw new Error('throttled');
        return undefined;
      },
      employers: EMPLOYERS,
    });
    expect(names(page)).toEqual([0, 1, 2, 3, 5]);
  });

  it('can give every employer of the reviewed list, the largest first', async () => {
    const given: string[] = [];
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const page = await employerLinksPage(offset, { adaptersOn: off });
      given.push(...page.employers.map((e) => e.url));
      offset = page.nextOffset;
    }
    expect(given).toEqual(WORKDAY_EMPLOYERS.map((e) => e.url));
  });
});
