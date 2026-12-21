import { describe, expect, it } from 'vitest';
import {
  displayDate,
  LEARNING_LABEL,
  MAX_RESUME_LEARNING,
  printable,
  RESUME_HEADINGS,
  resumeBlocks,
  resumeText,
  type StructuredResume,
  structuredResume,
} from '../src/resume.js';
import { cutAtWord } from '../src/text.js';

const full: StructuredResume = {
  contact: {
    name: 'Sam Example',
    headline: 'Backend engineer',
    email: 'sam@example.com',
    phone: '(555) 010-1234',
    location: 'Leeds, UK',
    links: ['github.com/sam-example'],
  },
  summary: 'Backend engineer with 5 years on AWS.',
  skills: [
    { group: 'Languages', items: ['TypeScript', 'SQL'] },
    { group: 'Cloud', items: ['AWS Lambda'] },
  ],
  experience: [
    {
      id: 'e1',
      employer: 'Example Logistics',
      title: 'Software Engineer',
      location: 'Leeds, UK',
      start: 'Mar 2022',
      end: 'Present',
      bullets: ['Built REST APIs.', 'Cut latency by 40%.'],
    },
    { id: 'e2', employer: 'Example Agency', title: 'Junior Developer', bullets: [] },
  ],
  education: [
    {
      id: 'd1',
      school: 'University of Example',
      degree: 'BSc',
      field: 'Computer Science',
      end: '2019',
      details: ['First-class honours'],
    },
    {
      id: 'd2',
      school: 'Example College',
      degree: 'MSc in Data Science',
      field: 'Data Science',
      details: [],
    },
  ],
  certifications: [{ id: 'c1', name: 'AWS Certified Developer', issuer: 'AWS', date: '2023' }],
  projects: [{ id: 'p1', name: 'Queue monitor', link: 'github.com/sam/qm', bullets: ['A CLI.'] }],
};

describe('skills being learned (#635)', () => {
  const learner = { ...full, learning: ['Rust', 'Kubernetes'] };

  it('stand on a line of their own, last among the skills, labelled', () => {
    const blocks = resumeBlocks(learner);
    const at = blocks.findIndex((b) => b.kind === 'skills' && b.group === LEARNING_LABEL);
    expect(blocks[at]).toEqual({
      kind: 'skills',
      group: 'Currently learning',
      items: 'Rust, Kubernetes',
    });
    expect(blocks[at - 1]).toMatchObject({ kind: 'skills', group: 'Cloud' });
    // The rest of the file is as it is without them.
    expect(blocks.filter((_, i) => i !== at)).toEqual(resumeBlocks(full));
  });

  it('show under the Skills heading even with no other skill', () => {
    const blocks = resumeBlocks({ ...learner, skills: [] });
    const at = blocks.findIndex((b) => b.kind === 'heading' && b.text === RESUME_HEADINGS.skills);
    expect(blocks[at + 1]).toMatchObject({ kind: 'skills', group: LEARNING_LABEL });
  });

  it('are never in the text a score or a check reads', () => {
    expect(resumeText(learner)).toBe(resumeText(full));
  });

  it('are at most five, and none is no empty list', () => {
    const many = Array.from({ length: MAX_RESUME_LEARNING + 1 }, (_, i) => `skill ${i}`);
    expect(structuredResume.safeParse(learner).success).toBe(true);
    expect(structuredResume.safeParse({ ...full, learning: many }).success).toBe(false);
    expect(structuredResume.safeParse({ ...full, learning: [] }).success).toBe(false);
  });
});

describe('resumeBlocks', () => {
  it('lays out every section in order, one block per line', () => {
    expect(resumeBlocks(full)).toEqual([
      { kind: 'name', text: 'Sam Example' },
      { kind: 'line', text: 'Backend engineer' },
      {
        kind: 'line',
        text: 'sam@example.com | (555) 010-1234 | Leeds, UK | github.com/sam-example',
      },
      { kind: 'heading', text: 'Summary' },
      { kind: 'paragraph', text: 'Backend engineer with 5 years on AWS.' },
      { kind: 'heading', text: 'Skills' },
      { kind: 'skills', group: 'Languages', items: 'TypeScript, SQL' },
      { kind: 'skills', group: 'Cloud', items: 'AWS Lambda' },
      { kind: 'heading', text: 'Experience' },
      { kind: 'entry', text: 'Software Engineer, Example Logistics' },
      { kind: 'meta', text: 'Leeds, UK | Mar 2022 – Present' },
      { kind: 'bullet', text: 'Built REST APIs.' },
      { kind: 'bullet', text: 'Cut latency by 40%.' },
      { kind: 'entry', text: 'Junior Developer, Example Agency' },
      { kind: 'heading', text: 'Education' },
      { kind: 'entry', text: 'BSc in Computer Science, University of Example' },
      { kind: 'meta', text: '2019' },
      { kind: 'bullet', text: 'First-class honours' },
      { kind: 'entry', text: 'MSc in Data Science, Example College' },
      { kind: 'heading', text: 'Certifications' },
      { kind: 'paragraph', text: 'AWS Certified Developer, AWS, 2023' },
      { kind: 'heading', text: 'Projects' },
      { kind: 'entry', text: 'Queue monitor' },
      { kind: 'meta', text: 'github.com/sam/qm' },
      { kind: 'bullet', text: 'A CLI.' },
    ]);
  });

  it('leaves out empty sections and contact lines', () => {
    const blocks = resumeBlocks({
      contact: { name: 'Sam Example', links: [] },
      skills: [],
      experience: [{ id: 'e1', employer: 'Acme', title: 'Dev', bullets: [] }],
      education: [],
      certifications: [],
      projects: [],
    });
    expect(blocks).toEqual([
      { kind: 'name', text: 'Sam Example' },
      { kind: 'heading', text: RESUME_HEADINGS.experience },
      { kind: 'entry', text: 'Dev, Acme' },
    ]);
  });
});

describe('printable', () => {
  it('removes what XML 1.0 forbids, keeping every other character', () => {
    expect(printable('Ada\u0002 Love\u0007lace￾')).toBe('Ada Lovelace');
    expect(printable('a\tb\nc')).toBe('a b c');
    expect(printable('lone \uD800 surrogate')).toBe('lone  surrogate');
    expect(printable('Łukasz 😀 “quotes” – é')).toBe('Łukasz 😀 “quotes” – é');
  });

  it('is applied to every block', () => {
    const blocks = resumeBlocks({
      contact: { name: 'Sam\u0002 Example', headline: '\u0007', links: [] },
      summary: 'Sum\u0000mary',
      skills: [{ group: 'To\u0001ols', items: ['G\u0003o'] }],
      experience: [
        { id: 'e1', employer: 'Ac\u0004me', title: 'Dev', bullets: ['Bu\u0005ilt', '\u0006'] },
      ],
      education: [],
      certifications: [],
      projects: [],
    });
    expect(JSON.stringify(blocks)).not.toMatch(/\\u000[0-7]/);
    expect(blocks).toContainEqual({ kind: 'name', text: 'Sam Example' });
    expect(blocks.filter((b) => b.kind === 'bullet')).toEqual([{ kind: 'bullet', text: 'Built' }]);
    expect(blocks.some((b) => b.kind === 'line')).toBe(false);
  });

  it('leaves out blocks, and headings, that nothing printable is left in', () => {
    const blocks = resumeBlocks({
      contact: { name: '\u0001', links: [] },
      summary: '\u0007',
      skills: [{ group: 'Tools', items: ['\u0002'] }],
      experience: [],
      education: [],
      certifications: [{ id: 'c1', name: '\u0003' }],
      projects: [],
    });
    expect(blocks).toEqual([{ kind: 'name', text: 'Résumé' }]);
  });
});

describe('cutAtWord', () => {
  it('cuts at a break in the last 20%, else hard, never inside an emoji', () => {
    expect(cutAtWord('short', 10)).toBe('short');
    expect(cutAtWord('one two three four', 15)).toBe('one two three');
    expect(cutAtWord('abcdefghijklmnop', 5)).toBe('abcde');
    expect(cutAtWord('abcd😀efgh', 5)).toBe('abcd');
  });
});

describe('displayDate (#166)', () => {
  it('shows every date it reads without doubt as Mon YYYY, the year alone, or Present', () => {
    expect(
      [
        '03/2021',
        '3/2021',
        '2021-03',
        '2022-11',
        '03/2021\u200b',
        'Jan-2019',
        'Mar/2021',
        'March 2021',
        'Mar. 2021',
        'mar 2021',
        'Sept 2021',
        'September, 2021',
        '2019',
        'Present',
        'current',
        'Now',
        'Till date',
        'Present.',
        'Currently',
        'to present',
        'Mar.2021',
      ].map((date) => displayDate(date)),
    ).toEqual([
      'Mar 2021',
      'Mar 2021',
      'Mar 2021',
      'Nov 2022',
      'Mar 2021',
      'Jan 2019',
      'Mar 2021',
      'Mar 2021',
      'Mar 2021',
      'Mar 2021',
      'Sep 2021',
      'Sep 2021',
      '2019',
      'Present',
      'Present',
      'Present',
      'Present',
      'Present',
      'Present',
      'Present',
      'Mar 2021',
    ]);
  });

  it('leaves anything else as written, so no date changes meaning', () => {
    for (const date of [
      '13/2021',
      'Spring 2021',
      'Q3 2021',
      '12 March 2021',
      'Marzo 2021',
      // An academic or fiscal year, never a month.
      '2011-12',
      '2010-11',
      '2008-09',
      '2000-01',
      '2021/3',
    ]) {
      expect(displayDate(date)).toBe(date);
    }
    expect(displayDate(undefined)).toBeUndefined();
    expect(displayDate('  ')).toBe('');
  });

  it('is how resumeBlocks shows an entry’s and a certification’s dates', () => {
    const blocks = resumeBlocks({
      ...full,
      experience: [{ ...full.experience[0], start: '03/2021', end: 'current' }],
      certifications: [{ ...full.certifications[0], date: '06/2022' }],
    } as StructuredResume);
    expect(blocks.some((b) => b.kind === 'meta' && b.text.includes('Mar 2021 – Present'))).toBe(
      true,
    );
    expect(blocks.some((b) => b.kind === 'paragraph' && b.text.endsWith('Jun 2022'))).toBe(true);
  });

  it('reads an entry’s dates together: an ISO month beside a month; two academic years stay', () => {
    const shown = (start: string, end: string) =>
      resumeBlocks({
        ...full,
        experience: [{ ...full.experience[0], start, end }],
      } as StructuredResume).find((b) => b.kind === 'meta')?.text;
    expect(shown('2010-10', '2010-11')).toContain('Oct 2010 – Nov 2010');
    expect(shown('2001-01', '2001-02')).toContain('Jan 2001 – Feb 2001');
    expect(shown('2005-06', '2008-09')).toContain('2005-06 – 2008-09');
    // A start that means now, beside Present: Present once.
    expect(shown('Current', 'Present')).toMatch(/\| Present$/);
  });
});
