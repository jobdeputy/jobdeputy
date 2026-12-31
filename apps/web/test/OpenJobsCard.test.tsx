import type { CountedJobs, SearchCounts } from '@jobdeputy/shared/search-counts';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenJobsCard } from '../src/components/dashboard/open-jobs-card.tsx';

/** #1025: the card on the Dashboard that says how many open jobs the saved search finds. */

afterEach(cleanup);

const NONE: CountedJobs = { total: 0, addedThisWeek: 0, namingSkills: 0, topSkills: [] };
const MANY: CountedJobs = {
  total: 1240,
  addedThisWeek: 86,
  namingSkills: 900,
  topSkills: [
    { skill: 'TypeScript', jobs: 610, inProfile: true },
    { skill: 'Python', jobs: 480, inProfile: false },
    { skill: 'Kubernetes', jobs: 350 },
  ],
};
const counts = (over: Partial<SearchCounts> = {}): SearchCounts => ({
  matching: MANY,
  addable: { ...NONE, total: 300 },
  countries: ['US'],
  countedOn: '2026-12-24',
  ...over,
});
const show = (given: SearchCounts | undefined) => render(<OpenJobsCard counts={given} />).container;
const lines = (container: HTMLElement) =>
  [...container.querySelectorAll('p')].map((each) => each.textContent);
/** Each skill's row, by its cells: the name, how many jobs, and where it stands. */
const skills = () =>
  screen.getAllByRole('listitem').map((row) => [...row.children].map((cell) => cell.textContent));

describe('What’s out there, on the Dashboard (#1025)', () => {
  it.each([
    ['there are no counts', undefined],
    ['no job matches', counts({ matching: NONE, addable: NONE })],
  ])('shows nothing when %s', (_, given) => {
    expect(show(given).innerHTML).toBe('');
  });

  it('says how many match, where, how many are new, the skills they name, and when', () => {
    const container = show(counts());
    const card = within(screen.getByRole('region', { name: 'What’s out there' }));
    expect(lines(container)).toEqual([
      '1,240 open jobs match your search in the US.',
      '86 added this week.',
      'Counted in the 900 jobs that name any skill.',
      'Counted Dec 24, 2026.',
    ]);
    expect(card.getByRole('heading', { level: 3 }).textContent).toBe('Skills they name most');
    expect(card.getByRole('list', { name: 'Skills they name most' })).toBeTruthy();
    expect(card.getByRole('link', { name: 'Find jobs' }).getAttribute('href')).toBe('/search');
  });

  it('promises no jobs to keep: no page lists them, and Find jobs is the one way on', () => {
    const container = show(counts());
    const withThem = container.innerHTML;
    cleanup();
    expect(show(counts({ addable: NONE })).innerHTML).toBe(withThem);
    expect(withThem).not.toMatch(/300|keep/i);
    expect(screen.getAllByRole('link').map((each) => each.textContent)).toEqual(['Find jobs']);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('marks in words only a skill known not to be in the profile', () => {
    show(counts());
    expect(skills()).toEqual([
      ['TypeScript', '610 jobs'],
      ['Python', '480 jobs', 'Not in your profile yet'],
      // The profile couldn't be read: unknown, so nothing is said.
      ['Kubernetes', '350 jobs'],
    ]);
  });

  it('lists five skills at most', () => {
    const topSkills = Array.from({ length: 8 }, (_, at) => ({
      skill: `Skill ${at}`,
      jobs: 9 - at,
    }));
    show(counts({ matching: { ...MANY, topSkills } }));
    expect(skills()).toHaveLength(5);
  });

  it('speaks of one job as one', () => {
    const one: CountedJobs = {
      total: 1,
      addedThisWeek: 1,
      namingSkills: 1,
      topSkills: [{ skill: 'Go', jobs: 1 }],
    };
    expect(lines(show(counts({ matching: one, addable: one })))).toEqual([
      '1 open job matches your search in the US.',
      '1 added this week.',
      'Counted in the 1 job that names any skill.',
      'Counted Dec 24, 2026.',
    ]);
    expect(skills()).toEqual([['Go', '1 job']]);
  });

  it('says "at least" when some jobs couldn’t be read', () => {
    const said = lines(show(counts({ partial: true })));
    expect(said[0]).toBe('At least 1,240 open jobs match your search in the US.');
    expect(said.at(-1)).toBe(
      'Counted Dec 24, 2026. Some jobs couldn’t be read just now, so there may be more.',
    );
  });

  it('leaves out what is none: added this week, skills', () => {
    const container = show(counts({ matching: { ...NONE, total: 7 }, addable: NONE }));
    expect(lines(container)).toEqual([
      '7 open jobs match your search in the US.',
      'Counted Dec 24, 2026.',
    ]);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('link', { name: 'Find jobs' })).toBeTruthy();
  });

  it('names every country counted', () => {
    expect(lines(show(counts({ countries: ['US', 'GB', 'IN'] })))[0]).toBe(
      '1,240 open jobs match your search in the US, the UK, and India.',
    );
  });
});
