import { describe, expect, it } from 'vitest';
import {
  type FitPersonFacts,
  fitLines,
  fitLinesSchema,
  levelsAskedFor,
  MAX_FIT_SKILLS,
} from '../src/fit-lines.js';
import { MIN_WORD_LIST_SKILLS } from '../src/match-score.js';

const answer = (skill: string, kind: 'learning' | 'not_for_me') => ({
  skill,
  answer: kind,
  at: '2026-12-23T00:00:00.000Z',
});
const skillsOf = (skills: unknown[], person: FitPersonFacts) =>
  fitLines({ skills }, person)?.skills;

describe('fitLines: skills (#1023)', () => {
  it('sorts the skills a posting names by what the profile holds, with a count', () => {
    expect(skillsOf(['Python', 'AWS', 'Kafka', 'gRPC'], { skills: ['Python', 'AWS'] })).toEqual({
      have: ['Python', 'AWS'],
      notInProfile: ['Kafka', 'gRPC'],
      learning: [],
      notForMe: [],
      count: { have: 2, of: 4 },
    });
  });

  it('compares names as the match score does: other names, any case, and a skill inside another', () => {
    const line = skillsOf(['Kubernetes', 'PostgreSQL', 'Node.js', 'Go', 'AWS', 'Java'], {
      skills: ['k8s', 'postgres', 'NODEJS', 'golang', 'AWS Lambda', 'JavaScript'],
    });
    expect(line?.have).toEqual(['Kubernetes', 'PostgreSQL', 'Node.js', 'Go', 'AWS']);
    expect(line?.notInProfile).toEqual(['Java']);
  });

  it('counts one skill under two names once', () => {
    const line = skillsOf(['Kubernetes', 'K8s', 'AWS', 'SQL'], { skills: ['SQL'] });
    expect(line?.count).toEqual({ have: 1, of: 3 });
    expect(line?.notInProfile).toEqual(['Kubernetes', 'AWS']);
  });

  it('keeps answered skills in their own lists, and counts them in what the job names', () => {
    expect(
      skillsOf(['Kubernetes', 'PHP', 'Kafka', 'SQL'], {
        skills: ['SQL'],
        answers: [answer('k8s', 'learning'), answer('php', 'not_for_me')],
      }),
    ).toEqual({
      have: ['SQL'],
      notInProfile: ['Kafka'],
      learning: ['Kubernetes'],
      notForMe: ['PHP'],
      count: { have: 1, of: 4 },
    });
  });

  it('lets a skill since added to the profile win over an older answer', () => {
    const line = skillsOf(['Kubernetes'], {
      skills: ['Kubernetes'],
      answers: [answer('K8s', 'learning')],
    });
    expect(line).toMatchObject({ have: ['Kubernetes'], learning: [] });
  });

  it('gives the names without a count under the score’s floor', () => {
    expect(MIN_WORD_LIST_SKILLS).toBe(3);
    const two = skillsOf(['Python', 'Kafka'], { skills: ['Python'] });
    expect(two).toMatchObject({ have: ['Python'], notInProfile: ['Kafka'] });
    expect(two).not.toHaveProperty('count');
    expect(skillsOf(['Python', 'Kafka', 'AWS'], { skills: ['Python'] })?.count).toEqual({
      have: 1,
      of: 3,
    });
  });

  it('says nothing when either side has no skills', () => {
    expect(fitLines({}, {})).toBeUndefined();
    expect(fitLines({ skills: [] }, { skills: ['Python'] })).toBeUndefined();
    // Nothing saved yet is not "0 of 3".
    expect(fitLines({ skills: ['Python', 'AWS', 'Kafka'] }, { skills: [] })).toBeUndefined();
    expect(fitLines({ skills: ['Python', 'AWS', 'Kafka'] }, {})).toBeUndefined();
  });

  it('is bounded, whatever the posting holds', () => {
    const many = Array.from({ length: 500 }, (_, i) => `Skill${i}x`);
    const lines = fitLines(
      { skills: [null, 7, { a: 1 }, '  ', 'x'.repeat(61), ...many] },
      { skills: ['Skill0x'] },
    );
    expect(lines?.skills?.count).toEqual({ have: 1, of: MAX_FIT_SKILLS });
    expect(lines?.skills?.notInProfile).toHaveLength(MAX_FIT_SKILLS - 1);
    expect(fitLinesSchema.safeParse(lines).success).toBe(true);
  });
});

describe('fitLines: level (#1023)', () => {
  it('puts the job’s level next to the levels asked for, lowest first', () => {
    expect(fitLines({ level: 'senior' }, { levelsAskedFor: ['lead', 'senior'] })).toEqual({
      level: { job: 'senior', askedFor: ['senior', 'lead'], isAskedFor: true },
    });
    expect(fitLines({ level: 'manager' }, { levelsAskedFor: ['senior'] })?.level).toEqual({
      job: 'manager',
      askedFor: ['senior'],
      isAskedFor: false,
    });
  });

  it('says nothing without a level we know on both sides', () => {
    expect(fitLines({}, { levelsAskedFor: ['senior'] })).toBeUndefined();
    expect(fitLines({ level: 'senior' }, {})).toBeUndefined();
    expect(fitLines({ level: 'senior' }, { levelsAskedFor: [] })).toBeUndefined();
    expect(fitLines({ level: 'wizard' }, { levelsAskedFor: ['wizard'] })).toBeUndefined();
  });
});

describe('levelsAskedFor (#1023)', () => {
  const search = { seniority: ['mid'] };
  it('takes each role’s own levels, else the search’s', () => {
    expect(levelsAskedFor([], search)).toEqual(['mid']);
    expect(levelsAskedFor([{ seniority: ['lead'] }], search)).toEqual(['lead']);
    expect(levelsAskedFor([{ seniority: ['lead'] }, { seniority: [] }], search)).toEqual([
      'lead',
      'mid',
    ]);
  });

  it('is any level when one of the roles takes any', () => {
    expect(levelsAskedFor([{ seniority: ['lead'] }, {}], undefined)).toEqual([]);
    expect(levelsAskedFor([], undefined)).toEqual([]);
  });
});
