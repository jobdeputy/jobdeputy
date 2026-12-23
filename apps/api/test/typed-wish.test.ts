import { describe, expect, it } from 'vitest';
import { readWish } from '../src/typed-wish.js';

describe('readWish (#890)', () => {
  it.each([
    ['remote software engineer', 'software engineer', { remote: true }],
    ['Software Engineer (Remote)', 'Software Engineer', { remote: true }],
    ['work from home data analyst', 'data analyst', { remote: true }],
    ['entry level software engineer', 'software engineer', { level: 'junior' }],
    ['Jr. developer', 'developer', { level: 'junior' }],
    ['software engineer with visa sponsorship', 'software engineer', { sponsor: 'sponsors' }],
    ['h1b software engineer', 'software engineer', { sponsor: 'sponsors' }],
    [
      'remote entry level data analyst in chicago',
      'data analyst',
      { remote: true, level: 'junior', place: 'Chicago' },
    ],
  ])('reads the filters out of "%s"', (typed, query, understood) => {
    const read = readWish(typed, ['US']);
    expect(read.call.query).toBe(query);
    expect(read.understood).toEqual(understood);
  });

  it.each([
    ['software engineer in Seattle', 'US', ['Seattle'], 'Seattle'],
    ['software engineer new york', 'US', ['new york', 'New York'], 'New York'],
    ['software engineer, Austin, TX', 'US', ['Austin, TX'], 'Austin'],
    ['software engineer in the Bay Area', 'US', ['Bay Area'], 'Bay Area'],
    ['software engineer in WA', 'US', ['WA'], 'WA'],
    ['software engineer sf', 'US', ['sf', 'San Francisco'], 'San Francisco'],
    ['software engineer in Bangalore', 'IN', ['Bangalore', 'Bengaluru'], 'Bengaluru'],
    ['software engineer in Birmingham UK', 'GB', ['Birmingham'], 'Birmingham'],
    ['software engineer in India', 'IN', undefined, 'India'],
    ['software engineer uk', 'GB', undefined, 'United Kingdom'],
  ])('reads the place at the end of "%s"', (typed, country, place, name) => {
    const { call, understood } = readWish(typed, ['US']);
    expect(call).toMatchObject({ query: 'software engineer', country });
    expect(call.place).toEqual(place);
    expect(understood).toEqual({ place: name });
  });

  it('takes a name two countries have as the person’s own, and guesses none', () => {
    expect(readWish('nurse in Cambridge', ['GB']).call.country).toBe('GB');
    expect(readWish('nurse in Cambridge', ['US']).call.country).toBe('US');
    expect(readWish('nurse in Cambridge', ['IN'])).toEqual({
      call: { query: 'nurse in Cambridge' },
    });
  });

  it.each([
    'data engineer',
    'remote sensing engineer',
    'engineer at Remote',
    'visa sponsorship manager',
    'software engineer no visa sponsorship',
    'software engineer in test',
    'manager in training',
    'Bank of America',
    'software engineer Bank of America',
    'Air India',
    'University of Washington',
    'City of Austin',
    'engineer Phoenix',
    'Boston Dynamics',
    // Nothing else is typed: there is no work to look for without them.
    'remote jobs',
    'Seattle',
  ])('leaves "%s" as typed', (typed) => {
    expect(readWish(typed, ['US'])).toEqual({ call: { query: typed } });
  });
});
