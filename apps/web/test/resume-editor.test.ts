import type { StructuredResume } from '@jobdeputy/shared/resume';
import { describe, expect, it } from 'vitest';
import { draftOf, resumeOf } from '../src/components/jobs/resume-editor.tsx';

const resume: StructuredResume = {
  contact: { name: 'Sam Example', links: [] },
  summary: 'Backend engineer.',
  skills: [
    { group: 'Cloud', items: ['AWS (Lambda, S3)', 'DynamoDB'] },
    { group: 'Languages', items: ['TypeScript'] },
  ],
  experience: [
    { id: 'e1', employer: 'Example Logistics', title: 'Engineer', bullets: ['Built APIs.'] },
  ],
  education: [],
  certifications: [],
  projects: [],
};

describe('resumeOf (#124)', () => {
  it('keeps an untouched group’s items as read, even one with a comma in it', () => {
    const made = resumeOf(resume, draftOf(resume));
    expect(made).toEqual({ resume });
  });

  it('splits a typed group at its commas, and leaves out empty points', () => {
    const draft = draftOf(resume);
    draft.skills[1] = {
      ...(draft.skills[1] as Draft['skills'][number]),
      items: 'TypeScript, Go , ',
    };
    const first = draft.experience[0];
    if (first) first.bullets = [...first.bullets, { key: -1, text: '   ' }];
    const made = resumeOf(resume, draft);
    expect('resume' in made && made.resume.skills[1]?.items).toEqual(['TypeScript', 'Go']);
    expect('resume' in made && made.resume.experience[0]?.bullets).toEqual(['Built APIs.']);
  });

  it('says what to fix: a group with no name, one with no skills, a skill too long', () => {
    const unnamed = draftOf(resume);
    unnamed.skills.push({ key: -2, group: '', items: 'Rust' });
    expect(resumeOf(resume, unnamed)).toEqual({ problem: 'Name each skills group, or remove it.' });
    const empty = draftOf(resume);
    empty.skills[1] = { key: -3, group: 'Languages', items: ' , ' };
    expect(resumeOf(resume, empty)).toEqual({ problem: 'Add a skill to Languages, or remove it.' });
    const long = draftOf(resume);
    long.skills[1] = { key: -4, group: 'Languages', items: 'x'.repeat(61) };
    expect(resumeOf(resume, long)).toEqual({
      problem: `“${'x'.repeat(24)}…” in Languages is too long: 60 characters at most.`,
    });
  });
});

type Draft = ReturnType<typeof draftOf>;
