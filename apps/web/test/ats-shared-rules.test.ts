import { describe, expect, it } from 'vitest';
import { atsReport, formatChecks, writingChecks } from '@/lib/ats-check.ts';
import { fieldsOf, lineMarks, sectionsOf } from '@/lib/ats-view.ts';

/**
 * #1022: the public checker takes its word lists and limits from `@jobdeputy/shared/resume-rules`,
 * which the check on a saved résumé reads too. These hold its results where they were before that:
 * a change made there for the other check fails here first.
 */
const words = (n: number) => Array(n).fill('word').join(' ');
const check = (text: string, id: string) => writingChecks(text).find((c) => c.id === id);
const length = (text: string) => formatChecks(text).find((c) => c.id === 'length')?.ok;

describe('the public checker keeps its results (#1022)', () => {
  it('takes 250 to 1,200 words', () => {
    expect([249, 250, 1200, 1201].map((n) => length(words(n)))).toEqual([false, true, true, false]);
  });

  it('takes a bullet of 35 words, not 36', () => {
    expect(check(`- ${words(35)}`, 'longBullets')?.ok).toBe(true);
    expect(check(`- ${words(36)}`, 'longBullets')?.ok).toBe(false);
  });

  it('finds the same first-person words', () => {
    const lines = ['- I ran it', '- Gave me', '- Ran my shop', '- Did it myself', '- Mine, in it'];
    expect(lines.map((l) => check(l, 'firstPerson')?.ok)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  it.each([
    'team player',
    'hard-working',
    'hardworking',
    'detail-oriented',
    'go-getter',
    'self-starter',
    'think outside the box',
    'results-driven',
    'synergy',
    'responsible for',
  ])('finds the cliché "%s"', (phrase) => {
    expect(check(`- A ${phrase.toUpperCase()} at work`, 'cliches')?.examples).toEqual([phrase]);
  });

  it('marks the same dates as odd', () => {
    const lines = ["Mar '19", '01/19', '2019/20', '01/2019', '2019 – 2020', '01/02/2019'];
    expect(lineMarks(lines.join('\n')).map((l) => l.mark)).toEqual([
      'date',
      'date',
      'date',
      null,
      null,
      null,
    ]);
    const dates = (text: string) => fieldsOf(text, [], sectionsOf(text)).dates;
    expect(dates('none')).toEqual({ ok: 'no', reason: 'missing' });
    expect(dates('2019/20')).toEqual({ ok: 'warn', reason: 'odd' });
    expect(dates('Mar 2019')).toEqual({ ok: 'yes' });
  });

  it('gives the same report on a résumé alone', () => {
    const text = [
      'Sam Example',
      'sam@example.com',
      'Experience',
      'Engineer, Example Ltd (2019 – 2021)',
      '- I was responsible for the website of the whole company',
      '- Built 3 services',
      'Education',
      'BSc, 2018',
      'Skills',
      'SQL',
    ].join('\n');
    const report = atsReport(text, '');
    expect(report.health).toBe(67);
    expect(report.resumeOnly).toBe(true);
    expect(report.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(['phone', 'length']);
    expect(report.writing.filter((c) => !c.ok).map((c) => c.id)).toEqual([
      'verbs',
      'firstPerson',
      'cliches',
    ]);
  });
});
