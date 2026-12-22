import { GB_EMPLOYERS, IN_EMPLOYERS } from '@jobdeputy/shared/employer-countries';
import { EMPLOYER_SITES } from '@jobdeputy/shared/employer-sites';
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

  /** #653: employers whose own search is not on Workday, one of them between two on Workday. */
  const SITE = {
    company: 'Employer 9',
    url: 'https://careers.employer9.example/search/',
    search: { keywords: 'q', with: { country: 'US' } },
  };

  it('keeps an employer’s own site, with how it is searched, while the catalog reads Workday', async () => {
    const employers = [...EMPLOYERS.slice(0, 7), SITE];
    const on = { adaptersOn: async () => ['workday'], employers };
    // On the first page, though seven Workday employers come before it.
    expect(await employerLinksPage(0, on)).toEqual({ employers: [SITE] });
    const rest = await employerLinksPage(6, { adaptersOn: off, employers });
    expect(rest).toEqual({ employers: [EMPLOYERS[6], SITE] });
  });

  it('never gives an own site whose host opted out, nor one whose status can’t be read', async () => {
    const boardStatus = vi.fn(async () => ({ status: 'opted_out' }));
    const deps = { adaptersOn: off, employers: [SITE] };
    expect(await employerLinksPage(0, { ...deps, boardStatus })).toEqual({ employers: [] });
    expect(boardStatus).toHaveBeenCalledWith('sitemap:careers.employer9.example');
    const failing = async () => {
      throw new Error('throttled');
    };
    expect(await employerLinksPage(0, { ...deps, boardStatus: failing })).toEqual({
      employers: [],
    });
  });

  it('can give every employer of the reviewed lists, the largest first', async () => {
    const given: string[] = [];
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const page = await employerLinksPage(offset, { adaptersOn: off });
      given.push(...page.employers.map((e) => e.url));
      offset = page.nextOffset;
    }
    const listed = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];
    expect(new Set(given)).toEqual(new Set(listed.map((e) => e.url)));
    expect(given).toHaveLength(listed.length);
    const weights = given.map((url) => listed.find((e) => e.url === url)?.weight ?? 0);
    expect(weights).toEqual([...weights].sort((a, b) => b - a));
  });

  it('gives a person who searches in GB only the UK’s employers, by their UK rank (#558)', async () => {
    const given: string[] = [];
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const page = await employerLinksPage(offset, { adaptersOn: off, country: 'GB' });
      given.push(...page.employers.map((e) => e.company));
      offset = page.nextOffset;
    }
    expect(given).toEqual(
      Object.entries(GB_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(given.slice(0, 3)).toEqual(['BT', 'PwC', 'Barclays']);
  });

  it('gives a person who searches in IN only India’s employers, by their India rank (#559)', async () => {
    const given: { company: string; url: string; search?: unknown }[] = [];
    for (let offset: number | undefined = 0; offset !== undefined; ) {
      const page = await employerLinksPage(offset, { adaptersOn: off, country: 'IN' });
      given.push(...page.employers);
      offset = page.nextOffset;
    }
    expect(given.map((e) => e.company)).toEqual(
      Object.entries(IN_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(given.slice(0, 3).map((e) => e.company)).toEqual([
      'Tata Consultancy Services',
      'Accenture',
      'Infosys',
    ]);
    // Each at its own India address, or a Workday site whose address filters no country: never
    // a US address (#559).
    const us = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES].filter(
      (e) => 'search' in e || /-us$/.test(new URL(e.url).pathname),
    );
    for (const employer of given) {
      const usSame = us.find((e) => e.url === employer.url);
      if (usSame) {
        expect(employer.search, employer.company).not.toEqual(
          'search' in usSame ? usSame.search : undefined,
        );
      }
      if (!employer.search) expect(new URL(employer.url).search, employer.company).toBe('');
      expect(JSON.stringify(employer.search ?? {}), employer.company).not.toMatch(/United States/);
    }
    expect(given.find((e) => e.company === 'Bank of America')?.url).toBe(
      'https://careers.bankofamerica.com/en-us/job-search',
    );
  });

  it('still gives the US’s employers when no country is given', async () => {
    const us = await employerLinksPage(0, { adaptersOn: off });
    const said = await employerLinksPage(0, { adaptersOn: off, country: 'US' });
    expect(us).toEqual(said);
    expect(us.employers.map((e) => e.company)).not.toEqual(
      (await employerLinksPage(0, { adaptersOn: off, country: 'GB' })).employers.map(
        (e) => e.company,
      ),
    );
  });
});
