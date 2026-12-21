import { describe, expect, it } from 'vitest';
import type { ResumeSuggestions, SuggestedJob } from '../src/lib/api/resume-suggestions.ts';
import { levelsWith, suggestedLevel, suggestedTitles } from '../src/lib/suggested-roles.ts';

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

  it.each([
    ['Software Engineer (Contract)', 'Software Engineer'],
    ['Software Engineer - Payments', 'Software Engineer'],
    ['Backend Developer | Node.js', 'Backend Developer'],
    ['Front-end Developer', 'Front-end Developer'],
    ['Software Engineer, Payments', 'Software Engineer'],
    ['Software Engineer at Acme', 'Software Engineer'],
    ['Software Engineer @ Acme', 'Software Engineer'],
    ['Data Analyst • Growth', 'Data Analyst'],
    ['Director, Engineering', 'Director, Engineering'],
    ['Director - Engineering', 'Director, Engineering'],
    ['VP | Sales', 'VP, Sales'],
    ['Contract - Software Engineer', 'Software Engineer'],
    ['Engineer, Software', 'Engineer, Software'],
    ['Internship Coordinator', 'Internship Coordinator'],
  ])('reads “%s” as “%s”', (title, expected) => {
    expect(suggestedTitles(read([title]))).toEqual([expected]);
  });

  it('leaves internships out unless there is nothing else', () => {
    expect(suggestedTitles(read(['Product Manager Intern', 'Data Analyst']))).toEqual([
      'Data Analyst',
    ]);
    expect(suggestedTitles(read(['Marketing Intern']))).toEqual(['Marketing Intern']);
  });

  it('gives none for a résumé with no jobs, a sentence as a title, or nothing read', () => {
    expect(suggestedTitles(read([]))).toEqual([]);
    expect(
      suggestedTitles(read(['Responsible for '.repeat(5), ' (Contract) ', 'Director at Acme'])),
    ).toEqual([]);
    expect(suggestedTitles({ status: 'reading' })).toEqual([]);
    expect(suggestedTitles(undefined)).toEqual([]);
  });
});

describe('the level suggested from a résumé (#547)', () => {
  it.each([
    ['Director of Engineering', 'director'],
    ['Director - Engineering', 'director'],
    ['Engineering Manager', 'manager'],
    ['Software Development Manager', 'manager'],
    ['Manager, Software Engineering', 'manager'],
    ['Principal Engineer', 'principal'],
    ['Staff Software Engineer', 'lead'],
    ['Senior Staff Engineer', 'lead'],
    ['Sr. Staff Software Engineer', 'lead'],
    ['Senior Lead Software Engineer', 'lead'],
    ['Senior Principal Software Engineer', 'principal'],
    ['Contract - Senior Software Engineer', 'senior'],
    ['Tech Lead', 'lead'],
    ['Lead Data Scientist', 'lead'],
    ['Sr. Data Engineer', 'senior'],
    ['Senior Software Engineer, Payments', 'senior'],
    ['Mid-level Software Engineer', 'mid'],
    ['Software Engineer II, Payments', 'mid'],
    ['Software Engineer I', 'junior'],
    ['Graduate Software Engineer', 'junior'],
  ])('takes what the latest title says: %s is %s', (title, level) => {
    expect(suggestedLevel(read([title, 'Software Engineer'], 9))).toBe(level);
  });

  // The level leaves jobs out: anything but a plain IT title guesses none.
  it.each([
    ['VP of Engineering'],
    ['CTO'],
    ['Chief Architect'],
    ['Executive Assistant to the Director'],
    ['Associate Software Engineer'],
    ['Product Manager'],
    ['Business Development Manager'],
    ['Software Engineer III - Ads'],
    ['Software Engineering Intern'],
    ['Intern Software Engineer'],
    ['Marketing Specialist Intern'],
    ['Internship Coordinator'],
    ['Mid-Market Account Executive'],
    ['Vice Principal'],
    ['Art Director'],
    ['Graduate Admissions Counselor'],
    ['Staff Nurse'],
    ['Lead-Generation Specialist'],
    ['Civil Engineer'],
    ['Java Lead Developer'],
    ['Freelance Senior Web Developer'],
    ['Senior/Lead Software Engineer'],
  ])('guesses none for %s', (title) => {
    expect(suggestedLevel(read([title], 12))).toBeUndefined();
  });

  it('goes by the years when an IT title says no level', () => {
    for (const title of ['Software Engineer', 'Web Developer @ Principal Financial']) {
      expect(suggestedLevel(read([title], 0))).toBe('junior');
      expect(suggestedLevel(read([title], 1))).toBe('junior');
      expect(suggestedLevel(read([title], 2))).toBe('mid');
      expect(suggestedLevel(read([title], 4))).toBe('mid');
      expect(suggestedLevel(read([title], 5))).toBe('senior');
      expect(suggestedLevel(read([title]))).toBeUndefined();
    }
  });

  it('counts the years only when every job is IT’s', () => {
    expect(suggestedLevel(read(['Software Engineer', 'Chef'], 14))).toBeUndefined();
    expect(suggestedLevel(read(['Software Engineer', 'Senior Web Developer'], 6))).toBe('senior');
  });

  it('gives none with no job to go by', () => {
    expect(suggestedLevel(read([], 3))).toBeUndefined();
    expect(suggestedLevel({ status: 'none' })).toBeUndefined();
    expect(suggestedLevel(undefined)).toBeUndefined();
  });
});

describe('the levels saved with the titles chosen (#547)', () => {
  it('keeps the level shown, and adds the level a chosen title says', () => {
    expect(levelsWith('lead', ['Senior software engineer'])).toEqual(['lead', 'senior']);
    expect(levelsWith('lead', ['Staff engineer', 'Software engineer'])).toEqual(['lead']);
    expect(levelsWith('lead', ['Senior product manager'])).toEqual(['lead', 'senior', 'manager']);
    expect(levelsWith('senior', ['Product designer', 'VP, Engineering'])).toEqual(['senior']);
  });
});
