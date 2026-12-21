import { describe, expect, it } from 'vitest';
import type { ResumeSuggestions, SuggestedJob } from '../src/lib/api/resume-suggestions.ts';
import { suggestedLevel, suggestedTitles } from '../src/lib/suggested-roles.ts';

function read(
  jobs: (string | Partial<SuggestedJob>)[],
  yearsExperience?: number,
): ResumeSuggestions {
  return {
    status: 'ready',
    profile: yearsExperience === undefined ? {} : { yearsExperience },
    experience: jobs.map((job) => ({
      company: 'Acme',
      title: '',
      ...(typeof job === 'string' ? { title: job } : job),
    })),
  };
}

describe('the job titles suggested from a résumé (#547)', () => {
  it('takes the three most recent, each once', () => {
    expect(
      suggestedTitles(
        read(['Staff Engineer', 'Data Engineer', 'data  engineer', 'QA Analyst', 'Cook']),
      ),
    ).toEqual(['Staff Engineer', 'Data Engineer', 'QA Analyst']);
  });

  it('puts the newest first by its start, when every job has one', () => {
    const old = { title: 'Cook', start: '2012-01', end: '2015-01' };
    const now = { title: 'Head Chef', start: '2019-05' };
    expect(suggestedTitles(read([old, now]))).toEqual(['Head Chef', 'Cook']);
    expect(suggestedTitles(read([old, { title: 'Head Chef' }]))).toEqual(['Cook', 'Head Chef']);
  });

  it.each([
    ['Software Engineer (Contract)', 'Software Engineer'],
    ['Software Engineer - Payments', 'Software Engineer'],
    ['Backend Developer | Node.js', 'Backend Developer'],
    ['Front-end Developer', 'Front-end Developer'],
    ['Director, Engineering', 'Director, Engineering'],
  ])('reads “%s” as “%s”', (title, expected) => {
    expect(suggestedTitles(read([title]))).toEqual([expected]);
  });

  it('leaves internships out unless there is nothing else', () => {
    expect(suggestedTitles(read(['Data Analyst', 'Marketing Intern']))).toEqual(['Data Analyst']);
    expect(suggestedTitles(read(['Marketing Intern']))).toEqual(['Marketing Intern']);
  });

  it('gives none for a résumé with no jobs, a sentence as a title, or nothing read', () => {
    expect(suggestedTitles(read([]))).toEqual([]);
    expect(suggestedTitles(read(['Responsible for '.repeat(5), ' (Contract) ']))).toEqual([]);
    expect(suggestedTitles({ status: 'reading' })).toEqual([]);
    expect(suggestedTitles(undefined)).toEqual([]);
  });
});

describe('the level suggested from a résumé (#547)', () => {
  it.each([
    ['Director of Engineering', 'director'],
    ['Head of Data', 'director'],
    ['Engineering Manager', 'manager'],
    ['Principal Engineer', 'principal'],
    ['Staff Software Engineer', 'lead'],
    ['Tech Lead', 'lead'],
    ['Sr. Data Engineer', 'senior'],
    ['Graduate Engineer', 'junior'],
  ])('takes what the latest title says: %s is %s', (title, level) => {
    expect(suggestedLevel(read([title, 'Engineer'], 3))).toBe(level);
  });

  it.each([
    ['Product Manager'],
    ['Staff Nurse'],
    ['Support Staff'],
    ['Lead Generation Specialist'],
    ['Leadership Coach'],
    ['Software Engineer'],
  ])('goes by the years when the title says no level: %s', (title) => {
    expect(suggestedLevel(read([title], 0))).toBe('junior');
    expect(suggestedLevel(read([title], 1))).toBe('junior');
    expect(suggestedLevel(read([title], 2))).toBe('mid');
    expect(suggestedLevel(read([title], 4))).toBe('mid');
    expect(suggestedLevel(read([title], 5))).toBe('senior');
    expect(suggestedLevel(read([title]))).toBeUndefined();
  });

  it('reads an internship: intern while in it, a first job once it has ended', () => {
    expect(suggestedLevel(read([{ title: 'Software Engineering Intern' }], 0))).toBe('intern');
    expect(suggestedLevel(read([{ title: 'Data Intern', end: '2026-08' }], 1))).toBe('junior');
  });

  it('gives none with no job to go by', () => {
    expect(suggestedLevel(read([], 3))).toBeUndefined();
    expect(suggestedLevel({ status: 'none' })).toBeUndefined();
    expect(suggestedLevel(undefined)).toBeUndefined();
  });
});
