import { MAX_COUNTED_SKILLS, SKILL_MAX, searchCountsSchema } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { type Countable, searchCounter, withProfileSkills } from '../src/search-counts.js';

const job = (over: Partial<Countable> = {}): Countable => ({
  firstSeenAt: '2026-12-01T00:00:00.000Z',
  skills: [],
  isAddable: true,
  ...over,
});

/** The counts of these jobs, in the shape the reply promises. */
function count(jobs: Countable[], now = '2026-12-24T15:00:00Z') {
  const counter = searchCounter(Date.parse(now));
  for (const one of jobs) counter.add(one);
  return searchCountsSchema.parse(counter.counts(['US'], false));
}

describe('searchCounter (#1025)', () => {
  it('counts every match, and apart those that can be added with one click', () => {
    const counts = count([job(), job({ isAddable: false }), job()]);
    expect([counts.matching.total, counts.addable.total]).toEqual([3, 2]);
  });

  it.each([
    ['2026-12-24T14:59:00.000Z', 1],
    // The first moment of the sixth UTC day before, and the last of the day before that.
    ['2026-12-18T00:00:00.000Z', 1],
    ['2026-12-17T23:59:59.999Z', 0],
    ['no date', 0],
  ])('added this week: first seen %s counts %i, at any hour of the day', (firstSeenAt, added) => {
    for (const now of ['2026-12-24T00:00:00Z', '2026-12-24T23:59:59Z']) {
      const counts = count([job({ firstSeenAt })], now);
      expect(counts.matching.addedThisWeek).toBe(added);
      expect(counts.countedOn).toBe('2026-12-24');
    }
  });

  it('counts a skill once a job, under one name for all its spellings', () => {
    const counts = count([
      job({ skills: ['Kubernetes', 'K8s', 'Python'] }),
      job({ skills: ['K8s'], isAddable: false }),
    ]);
    expect(counts.matching.topSkills).toEqual([
      { skill: 'Kubernetes', jobs: 2 },
      { skill: 'Python', jobs: 1 },
    ]);
    expect(counts.addable.topSkills[0]).toEqual({ skill: 'Kubernetes', jobs: 1 });
  });

  it('says how many jobs name any skill, and lists none when none does', () => {
    expect(count([job(), job({ skills: ['Python'] })]).matching.namingSkills).toBe(1);
    expect(count([job(), job()]).matching).toMatchObject({
      total: 2,
      namingSkills: 0,
      topSkills: [],
    });
  });

  it('lists the most named only, by name in a tie, and no odd or overlong name', () => {
    const many = Array.from({ length: 12 }, (_, i) => `Tool${String.fromCharCode(76 - i)}`);
    const { topSkills } = count([
      job({ skills: [...many, 'x'.repeat(SKILL_MAX + 1), ' ', 7, null] }),
      job({ skills: ['ToolL'] }),
    ]).matching;
    expect(topSkills).toHaveLength(MAX_COUNTED_SKILLS);
    expect(topSkills.map((one) => one.skill).join(' ')).toBe(
      'ToolL ToolA ToolB ToolC ToolD ToolE ToolF ToolG',
    );
    expect(count([job({ skills: ['x'.repeat(SKILL_MAX + 1)] })]).matching.namingSkills).toBe(0);
  });

  it('says it is partial, and nothing at all without a country', () => {
    expect(searchCounter(0).counts(['US'], true)).toMatchObject({ partial: true });
    expect(searchCounter(0).counts([], true)).toBeUndefined();
  });

  it('marks the skills the profile has, by any of their names; none held is all false', () => {
    const counts = count([job({ skills: ['Kubernetes', 'Rust'] })]);
    const held = (skills: string[]) =>
      withProfileSkills(counts, skills).matching.topSkills.map((one) => one.inProfile);
    expect(held(['k8s'])).toEqual([true, false]);
    expect(held([])).toEqual([false, false]);
  });
});
