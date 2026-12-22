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
    ['sysadmin', 'Systems administrator'],
    ['System administrator', 'Systems administrator'],
  ])('knows the short form %s', (typed, title) => {
    expect(offered(typed)[0]).toBe(title);
  });

  it('knows the titles that were missing, and the UK’s word', () => {
    expect(offered('ai')).toEqual(['AI engineer', 'AI product manager', 'Applied AI engineer']);
    expect(offered('developer')).toEqual(['Software developer', 'Salesforce developer']);
    expect(offered('devops')).toEqual(['DevOps engineer']);
    expect(offered('forward')).toEqual(['Forward deployed engineer']);
    expect(offered('data')).toEqual(['Data engineer', 'Data scientist', 'Data analyst']);
  });

  it('knows networks, systems, support and phones, which had no title', () => {
    expect(offered('network')).toEqual(['Network engineer']);
    expect(offered('systems')).toEqual(['Systems engineer', 'Systems administrator']);
    expect(offered('it su')).toEqual(['IT support specialist']);
    expect(offered('embedded')).toEqual(['Embedded software engineer']);
    expect(offered('ios')).toEqual(['iOS engineer']);
    expect(offered('ux')).toEqual(['UX designer']);
  });

  it('never offers a level with no field, which matches every engineer’s job', () => {
    for (const title of titles) {
      expect(title).not.toMatch(/^(senior|staff|principal|lead) (engineer|developer)$/i);
    }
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

  it('offers nothing for a title typed in full', () => {
    for (const title of titles) expect(offered(title)).toEqual([]);
    expect(offered('Program manager')).toEqual([]);
  });

  it('names a title only for a whole short form: Enter adds anything else as typed', () => {
    expect(offer('SWE').named).toBe('Software engineer');
    const own = ['soft', 'Engineer', 'Software engineer I', 'Analyst', 'Designer', 'sd'];
    for (const typed of own) {
      expect(offered(typed)).not.toEqual([]);
      expect(offer(typed).named).toBeUndefined();
    }
  });

  it('never offers one already chosen, but still names it for its short form', () => {
    expect(offer('SWE', ['Software engineer'])).toEqual({ titles: [], named: 'Software engineer' });
    expect(offer('software', ['software engineer']).titles).toEqual([
      'Software developer',
      'Software engineer in test',
      'Software architect',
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
