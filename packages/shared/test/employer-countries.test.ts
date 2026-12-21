import { describe, expect, it } from 'vitest';
import { workdayBoardOf } from '../src/bridges.js';
import { employersFor, GB_EMPLOYERS } from '../src/employer-countries.js';
import { EMPLOYER_SITES } from '../src/employer-sites.js';
import { WORKDAY_EMPLOYERS } from '../src/workday-employers.js';

const ALL = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];

describe('the employers linked per country (#558)', () => {
  it('names only employers of the lists, each a Workday site that filters no country', () => {
    for (const company of Object.keys(GB_EMPLOYERS)) {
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
    const ranks = Object.values(GB_EMPLOYERS);
    expect(new Set(ranks).size).toBe(ranks.length);
    for (const rank of ranks) expect(rank >= 1 && rank <= 100).toBe(true);
  });
});
