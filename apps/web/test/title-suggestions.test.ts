import { describe, expect, it } from 'vitest';
import { copy } from '../src/copy/index.ts';
import { titlesFor } from '../src/lib/title-suggestions.ts';

const { suggestions: titles, shortForms } = copy.setUp.roles;
const offer = (typed: string, chosen: string[] = []) =>
  titlesFor(typed, { titles, shortForms, chosen });
const offered = (typed: string) => offer(typed).titles;

describe('job titles offered as one is typed (#436)', () => {
  it.each([
    ['SWE', 'Software engineer'],
    ['sde', 'Software engineer'],
    ['Software development', 'Software engineer'],
    ['sdet', 'Software engineer in test'],
    ['SRE', 'Site reliability engineer'],
    ['ML', 'Machine learning engineer'],
    ['pm', 'Product manager'],
    ['front-end', 'Frontend engineer'],
    ['fullstack', 'Full-stack engineer'],
  ])('knows the short form %s', (typed, title) => {
    expect(offered(typed)[0]).toBe(title);
  });

  it('knows the titles that were missing, and the UK’s word', () => {
    expect(offered('ai')).toEqual(['AI engineer', 'AI product manager', 'Applied AI engineer']);
    expect(offered('developer')).toEqual(['Software developer']);
    expect(offered('devops')).toEqual(['DevOps engineer']);
    expect(offered('forward')).toEqual(['Forward deployed engineer']);
    expect(offered('data')).toEqual(['Data engineer', 'Data scientist', 'Data analyst']);
  });

  it('matches any one word, or several from the title’s start, hyphens as spaces', () => {
    expect(offered('learning')).toEqual(['Machine learning engineer']);
    expect(offered('machine le')).toEqual(['Machine learning engineer']);
    expect(offered('full stack')).toEqual(['Full-stack engineer']);
    // Inside a word is no match.
    expect(offered('ineer')).toEqual([]);
  });

  it('offers three at most, the likeliest first', () => {
    expect(offered('s')).toEqual([
      'Software engineer',
      'Senior software engineer',
      'Software developer',
    ]);
    expect(offered('  ')).toEqual([]);
  });

  it('offers nothing over a title typed in full: Enter would pick it instead', () => {
    for (const title of titles) expect(offered(title)).toEqual([]);
    expect(offered('Program manager')).toEqual([]);
  });

  it('is sure only of a title that starts as typed, or a whole short form', () => {
    for (const typed of ['soft', 'SWE', 'machine le', 'front end'])
      expect(offer(typed).sure).toBe(true);
    // Titles of their own: Enter must add them as typed.
    for (const typed of ['Analyst', 'Designer', 'Developer', 'Scientist', 'sd']) {
      expect(offered(typed)).not.toEqual([]);
      expect(offer(typed).sure).toBe(false);
    }
  });

  it('never offers one already chosen, nor spends a place on it', () => {
    expect(offer('SWE', ['Software engineer'])).toEqual({ titles: [], sure: false });
    expect(offer('software', ['software engineer']).titles).toEqual([
      'Software developer',
      'Software engineer in test',
      'Senior software engineer',
    ]);
  });

  it('holds each title once, and every short form names one of them, written as it is compared', () => {
    expect(new Set(titles).size).toBe(titles.length);
    for (const [form, title] of Object.entries(shortForms)) {
      expect(titles).toContain(title);
      expect(form).toMatch(/^[a-z0-9]+( [a-z0-9]+)*$/);
    }
  });
});
