import { describe, expect, it } from 'vitest';
import { type Known, summaryOf } from '../src/components/profile/summary.ts';

// #856: the Profile's summary, by fixed patterns: every part may be missing, and it still reads.

const US = { country: 'US' };

describe('summaryOf (#856)', () => {
  it.each<[string, Known, string]>([
    [
      'everything',
      {
        headline: 'Senior software engineer',
        years: 9,
        city: 'Seattle',
        levels: ['lead', 'senior'],
        places: [US],
      },
      'Senior software engineer, 9 years, Seattle. Looking for senior and lead roles in the US.',
    ],
    ['nothing at all', {}, ''],
    ['only empty answers', { headline: ' ', years: 0, city: ' ', titles: [''], places: [{}] }, ''],
    // Who they are.
    ['a title alone', { headline: 'Data analyst' }, 'Data analyst.'],
    ['a title and a place', { headline: 'Data analyst', city: 'Leeds' }, 'Data analyst, Leeds.'],
    ['a title and years', { headline: 'data analyst', years: 1 }, 'Data analyst, 1 year.'],
    ['years alone', { years: 1 }, '1 year of experience.'],
    ['years and a place', { years: 4, city: 'Austin' }, '4 years of experience, Austin.'],
    ['a place alone', { city: 'Austin' }, 'Based in Austin.'],
    ['the title in a longer headline', { headline: 'Nurse | ICU · Trauma' }, 'Nurse.'],
    ['a hyphenated title', { headline: 'Full-stack engineer' }, 'Full-stack engineer.'],
    ['a headline with its own stop', { headline: 'I fix things.' }, 'I fix things.'],
    // What they look for.
    ['levels alone', { levels: ['mid'] }, 'Looking for mid-level roles.'],
    ['one job title', { titles: ['iOS developer'] }, 'Looking for iOS developer roles.'],
    [
      'job titles and a place',
      { titles: ['Nurse', 'Care lead'], places: [US] },
      'Looking for Nurse or Care lead roles in the US.',
    ],
    [
      'levels and job titles',
      { levels: ['senior'], titles: ['Data engineer'] },
      'Looking for senior roles, as Data engineer.',
    ],
    [
      'levels, job titles and a place',
      { levels: ['senior'], titles: ['Data engineer'], places: [{ country: 'GB' }] },
      'Looking for senior roles in the UK, as Data engineer.',
    ],
    [
      'places alone, a city by its name',
      { places: [{ city: 'Austin', region: 'TX', country: 'US' }, { country: 'IN' }] },
      'Looking for roles in Austin and India.',
    ],
    [
      'more titles than it names',
      { titles: ['A', 'B', 'C', 'D', 'E', 'A'] },
      'Looking for A, B, C, or 2 more roles.',
    ],
    ['a level it doesn’t know', { levels: ['wizard'] }, ''],
    [
      'someone not looking',
      { headline: 'Nurse', notLooking: true, titles: ['Nurse'], places: [US] },
      'Nurse. Not looking for a job right now.',
    ],
  ])('says %s', (_, known, words) => {
    expect(summaryOf(known)).toBe(words);
  });
});
