import type { StructuredResume } from '@jobdeputy/shared/resume';
import { structuredResume } from '@jobdeputy/shared/resume';
import { describe, expect, it } from 'vitest';
import { monthOf, withHistory } from '../src/lib/resume-history.ts';

const RESUME: StructuredResume = {
  contact: { name: 'Alex Morgan', links: [] },
  summary: 'Builds things.',
  skills: [{ group: 'Languages', items: ['TypeScript'] }],
  experience: [
    {
      id: 'e1',
      employer: 'Acme Cloud',
      title: 'Staff engineer',
      location: 'Seattle, WA',
      start: 'Mar 2021',
      end: 'Present',
      bullets: ['Led the platform team.'],
    },
  ],
  education: [
    {
      id: 'd1',
      school: 'University of Washington',
      degree: 'BSc',
      field: 'Computer Science',
      start: '2011',
      end: 'June 2015',
      details: ['Dean’s list'],
    },
  ],
  certifications: [],
  projects: [],
};

describe('monthOf (#479)', () => {
  it('reads the résumé’s date words as the month field does', () => {
    expect(monthOf('Mar 2021')).toBe('2021-03');
    expect(monthOf('03/2021')).toBe('2021-03');
    expect(monthOf('Present')).toBeUndefined();
  });
});

describe('withHistory (#479, option A)', () => {
  it('keeps each entry’s ID, location, and own date words while the month is unchanged', () => {
    const resume = withHistory(
      RESUME,
      [
        {
          company: 'Acme Cloud',
          title: 'Principal engineer',
          start: '2021-03',
          description: 'Led the platform team.\nHired 4 engineers.',
        },
      ],
      [{ school: 'University of Washington', degree: 'BSc, Computer Science', end: '2015' }],
    );
    expect(resume.experience).toEqual([
      {
        id: 'e1',
        employer: 'Acme Cloud',
        title: 'Principal engineer',
        location: 'Seattle, WA',
        start: 'Mar 2021',
        end: 'Present',
        bullets: ['Led the platform team.', 'Hired 4 engineers.'],
      },
    ]);
    expect(resume.education).toEqual([
      {
        id: 'd1',
        school: 'University of Washington',
        degree: 'BSc',
        field: 'Computer Science',
        start: '2011',
        end: 'June 2015',
        details: ['Dean’s list'],
      },
    ]);
    // The rest of the copy stays, and it is still a résumé the API takes.
    expect(resume.summary).toBe('Builds things.');
    expect(structuredResume.safeParse(resume).success).toBe(true);
  });

  it('writes a changed month as a résumé would, and an end month when one is chosen', () => {
    const [job] = withHistory(
      RESUME,
      [{ company: 'Acme Cloud', title: 'Staff engineer', start: '2021-04', end: '2024-01' }],
      [],
    ).experience;
    expect(job).toMatchObject({ start: 'Apr 2021', end: 'Jan 2024' });
  });

  it('gives an added job a fresh ID the résumé doesn’t use, and no location', () => {
    const resume = withHistory(
      RESUME,
      [
        { company: 'Acme Cloud', title: 'Staff engineer', start: '2021-03' },
        { company: 'Contoso', title: 'Engineer', start: '2015-06', end: '2017-12' },
      ],
      [],
    );
    const added = resume.experience[1];
    expect(added?.id).toBe('e2');
    expect(added).not.toHaveProperty('location');
    expect(structuredResume.safeParse(resume).success).toBe(true);
  });

  it('removes a job taken off, and keeps at most 10 description lines, blank ones dropped', () => {
    const description = ['', ...Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`)].join('\n');
    const resume = withHistory(
      RESUME,
      [{ company: 'Contoso', title: 'Engineer', description }],
      [],
    );
    expect(resume.experience).toHaveLength(1);
    expect(resume.experience[0]?.bullets).toHaveLength(10);
    expect(resume.experience[0]?.bullets[0]).toBe('Line 1');
    expect(resume.education).toEqual([]);
  });

  it('replaces the degree and field with the degree typed when it changed', () => {
    const [school] = withHistory(
      RESUME,
      [],
      [{ school: 'University of Washington', degree: 'MSc Data Science' }],
    ).education;
    expect(school).toMatchObject({ degree: 'MSc Data Science' });
    expect(school).not.toHaveProperty('field');
  });
});
