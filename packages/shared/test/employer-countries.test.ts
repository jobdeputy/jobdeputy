import { describe, expect, it } from 'vitest';
import { workdayBoardOf } from '../src/bridges.js';
import {
  employersFor,
  GB_EMPLOYERS,
  IN_EMPLOYERS,
  RANKED_EMPLOYERS,
} from '../src/employer-countries.js';
import { EMPLOYER_SITES } from '../src/employer-sites.js';
import { WORKDAY_EMPLOYERS } from '../src/workday-employers.js';

const ALL = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];

describe('the employers linked per country (#558)', () => {
  it('names only employers of the lists, each a Workday site that filters no country', () => {
    const ranked = Object.values(RANKED_EMPLOYERS).flatMap((ranks) => Object.keys(ranks));
    for (const company of ranked) {
      const found = ALL.filter((e) => e.company === company);
      expect(found, company).toHaveLength(1);
      const [employer] = found;
      // A Workday link takes only the keywords; an own site's link searches the United States.
      expect(employer?.search, company).toBeUndefined();
      expect(workdayBoardOf(employer?.url ?? ''), company).toBeDefined();
      expect(new URL(employer?.url ?? '').search, company).toBe('');
    }
  });

  it('gives the US every employer by weight, and GB its own by rank', () => {
    const us = employersFor('US', ALL);
    expect(us).toHaveLength(ALL.length);
    expect(us.map((e) => e.weight)).toEqual(us.map((e) => e.weight).sort((a, b) => b - a));
    const gb = employersFor('GB', ALL).map((e) => e.company);
    expect(gb).toHaveLength(Object.keys(GB_EMPLOYERS).length);
    expect(gb.map((c) => GB_EMPLOYERS[c])).toEqual(
      Object.values(GB_EMPLOYERS).sort((a, b) => a - b),
    );
  });

  it('ranks each one once, from 1 to 100', () => {
    for (const ranks of [GB_EMPLOYERS, IN_EMPLOYERS].map((r) => Object.values(r))) {
      expect(new Set(ranks).size).toBe(ranks.length);
      for (const rank of ranks) expect(rank >= 1 && rank <= 100).toBe(true);
    }
  });

  it('gives IN only its Workday employers whose address filters no country, by rank (#559)', () => {
    const india = employersFor('IN', ALL);
    expect(india.map((e) => e.company)).toEqual(
      Object.entries(IN_EMPLOYERS)
        .sort(([, a], [, b]) => a - b)
        .map(([company]) => company),
    );
    expect(india.slice(0, 3).map((e) => e.company)).toEqual([
      'Accenture',
      'Genpact',
      'DXC Technology',
    ]);
    for (const { company, url } of india) {
      expect('search' in (ALL.find((e) => e.url === url) ?? {}), company).toBe(false);
      // No query (no location filter), and not a site for the US only (`lateral-us`).
      expect(new URL(url).search, company).toBe('');
      expect(new URL(url).pathname, company).not.toMatch(/-us$/i);
    }
  });

  it('never gives IN an address that searches the United States (#559)', () => {
    const india = new Set(employersFor('IN', ALL).map((e) => e.url));
    // The US-only Workday site (Bank of America's `lateral-us`) and every own site whose link
    // searches the United States.
    const usOnly = ALL.filter(
      (e) =>
        /-us$/.test(new URL(e.url).pathname) ||
        Object.values(('search' in e && e.search.with) || {}).some((v) =>
          /^(US|United States(?: of America)?)$/.test(v),
        ),
    );
    expect(usOnly.map((e) => e.company)).toEqual(
      expect.arrayContaining(['Bank of America', 'JPMorgan Chase', 'Oracle', 'Wipro']),
    );
    for (const { company, url } of usOnly) expect(india.has(url), company).toBe(false);
  });
});
