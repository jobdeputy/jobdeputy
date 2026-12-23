import { describe, expect, test } from 'vitest';
import { copy } from '@/copy/index.ts';
import { formatChecks } from '@/lib/ats-check.ts';
import { fileName } from '@/lib/file-name.ts';
import { orderSections, templateBlocks, templateText } from '@/lib/resume-template.ts';

const RESUME = [
  'Alex Sample',
  'Software Engineer',
  'alex@example.com | +1 555 0199 | linkedin.com/in/alex-sample',
  'Work Experience:',
  'Software Engineer, Example Corp',
  'Jan 2020 – Present',
  '- Built REST APIs in TypeScript.',
  'SKILLS',
  'Languages: TypeScript, SQL',
  'EDUCATION',
  'B.S. Computer Science, Sample University',
].join('\n');

describe('a résumé’s text as a template’s blocks, without AI (#602)', () => {
  const blocks = templateBlocks(RESUME);

  test('finds the name, headline, contact line, sections, entries, dates, bullets and skills', () => {
    expect(blocks).toEqual([
      { kind: 'name', text: 'Alex Sample' },
      { kind: 'line', text: 'Software Engineer' },
      { kind: 'line', text: 'alex@example.com | +1 555 0199 | linkedin.com/in/alex-sample' },
      { kind: 'heading', text: 'Work Experience' },
      { kind: 'entry', text: 'Software Engineer, Example Corp' },
      { kind: 'meta', text: 'Jan 2020 – Present' },
      { kind: 'bullet', text: 'Built REST APIs in TypeScript.' },
      { kind: 'heading', text: 'Skills' },
      { kind: 'skills', group: 'Languages', items: 'TypeScript, SQL' },
      { kind: 'heading', text: 'Education' },
      { kind: 'entry', text: 'B.S. Computer Science, Sample University' },
    ]);
  });

  test('adds nothing: every word of the blocks is in the résumé', () => {
    const words = (t: string) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    const source = new Set(words(RESUME));
    const used = blocks.flatMap((b) =>
      words(b.kind === 'skills' ? `${b.group} ${b.items}` : b.text),
    );
    expect(used.filter((w) => !source.has(w))).toEqual([]);
  });

  test('round-trips through the editor’s text', () => {
    expect(templateBlocks(templateText(blocks))).toEqual(blocks);
  });

  test('an empty file gives no blocks', () => {
    expect(templateBlocks('  \n\n ')).toEqual([]);
  });

  test('the sample every template shows reads into its parts', () => {
    const sample = templateBlocks(copy.resumeTemplatesPage.samples.software.join('\n'));
    expect(
      sample.filter((b) => b.kind === 'heading').map((b) => b.kind === 'heading' && b.text),
    ).toEqual(['Summary', 'Experience', 'Skills', 'Education', 'Certifications']);
  });
});

describe('a template’s order of sections (#602)', () => {
  const blocks = templateBlocks(RESUME);
  const headings = (b: ReturnType<typeof templateBlocks>) =>
    b.flatMap((x) => (x.kind === 'heading' ? [x.text] : []));

  test('Student puts Education first, Technical puts Skills first, as written keeps the order', () => {
    expect(headings(orderSections(blocks, 'education-first'))).toEqual([
      'Education',
      'Work Experience',
      'Skills',
    ]);
    expect(headings(orderSections(blocks, 'skills-first'))).toEqual([
      'Skills',
      'Work Experience',
      'Education',
    ]);
    expect(orderSections(blocks, 'as-written')).toEqual(blocks);
  });

  test('only moves sections, never drops a block', () => {
    const moved = orderSections(blocks, 'education-first');
    expect(moved).toHaveLength(blocks.length);
    expect(new Set(moved)).toEqual(new Set(blocks));
  });
});

describe('a download’s file name (#773, #602)', () => {
  test.each([
    ['Sam Example', 'resume', 'Sam-Example-resume.docx'],
    ['José Ñúñez', 'cover-letter', 'Jose-Nunez-cover-letter.docx'],
    ['../../etc/passwd', 'resume', 'etc-passwd-resume.docx'],
    ['', 'resume', 'resume.docx'],
  ] as const)('%s', (name, kind, expected) => {
    expect(fileName(name, kind)).toBe(expected);
  });
});

describe('the industry samples (#602)', () => {
  test.each(Object.entries(copy.resumeTemplatesPage.samples))(
    '%s passes every ATS checker format check, and reads into sections',
    (_industry, lines) => {
      const text = lines.join('\n');
      expect(
        formatChecks(text)
          .filter((c) => !c.ok)
          .map((c) => c.id),
      ).toEqual([]);
      const headings = templateBlocks(text).filter((b) => b.kind === 'heading');
      expect(headings.length).toBeGreaterThanOrEqual(4);
    },
  );

  test('every sample is a made-up person (example.com, 555 numbers)', () => {
    for (const lines of Object.values(copy.resumeTemplatesPage.samples)) {
      const text = lines.join('\n');
      expect(text).toMatch(/@example\.com/);
      expect(text).toMatch(/\+1 555 01\d\d/);
    }
  });
});

describe('each template’s own role sample (#602)', () => {
  const roles = copy.resumeTemplatesPage.roleSamples;
  test.each(Object.entries(roles))(
    '%s passes every ATS checker format check, and reads into sections',
    (_id, lines) => {
      const text = lines.join('\n');
      expect(
        formatChecks(text)
          .filter((c) => !c.ok)
          .map((c) => c.id),
      ).toEqual([]);
      expect(
        templateBlocks(text).filter((b) => b.kind === 'heading').length,
      ).toBeGreaterThanOrEqual(4);
    },
  );

  test('every template has its own person in a different role, all made up', () => {
    const ids = Object.keys(copy.resumeTemplatesPage.designs).sort();
    expect(Object.keys(roles).sort()).toEqual(ids);
    expect(Object.keys(copy.resumeTemplatesPage.roles).sort()).toEqual(ids);
    expect(Object.keys(copy.coverLetterPage.sampleLetters).sort()).toEqual(ids);
    const names = Object.values(roles).map((lines) => lines[0]);
    const titles = Object.values(roles).map((lines) => lines[1]);
    expect(new Set(names).size).toBe(ids.length);
    expect(new Set(titles).size).toBe(ids.length);
    for (const lines of Object.values(roles)) {
      const text = lines.join('\n');
      expect(text).toMatch(/@example\.com/);
      expect(text).toMatch(/\+1 555 01\d\d/);
    }
  });

  test('each sample letter is from its template’s person', () => {
    for (const [id, letter] of Object.entries(copy.coverLetterPage.sampleLetters)) {
      const lines = roles[id as keyof typeof roles];
      expect(letter.name).toBe(lines[0]);
      expect(lines[2]).toContain(letter.email);
      expect(letter.paragraphs).toHaveLength(4);
    }
  });
});
