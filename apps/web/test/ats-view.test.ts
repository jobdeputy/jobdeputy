import { describe, expect, it } from 'vitest';
import { atsReport } from '@/lib/ats-check.ts';
import {
  fieldsOf,
  fixesOf,
  formattingOf,
  hasKeywords,
  lineMarks,
  pageScore,
  sectionsOf,
} from '@/lib/ats-view.ts';
import { FAKE_RESUME } from './fake-docx.ts';

/** The ATS checker page's own view of a check (lib/ats-view.ts). */
const RESUME = FAKE_RESUME.join('\n');
const JOB = `Backend Engineer
Requirements:
- Python and PostgreSQL
- AWS and Kubernetes`;

describe('sections and fields', () => {
  it('finds standard sections, flags unusual headings and missing ones', () => {
    expect(sectionsOf(RESUME)).toEqual({
      contact: 'found',
      summary: 'missing',
      experience: 'found',
      education: 'found',
      skills: 'found',
    });
    const unusual = sectionsOf(RESUME.replace('\nSkills\n', '\nExpertise\n'));
    expect(unusual.skills).toBe('unusual');
    expect(sectionsOf(RESUME.replace('sam@example.com · ', '')).contact).toBe('missing');
  });

  it('says contact details are lost when they sit in a Word header', () => {
    const noContact = RESUME.replace('sam@example.com · +1 555 010 0199\n', '');
    const fields = fieldsOf(noContact, ['headerContact'], sectionsOf(noContact));
    expect(fields.email).toEqual({ ok: 'no', reason: 'header' });
    expect(fields.phone).toEqual({ ok: 'no', reason: 'header' });
    expect(fields.name).toEqual({ ok: 'yes' });
  });

  it('warns about dates an ATS may misread, and marks those lines', () => {
    const odd = RESUME.replace('2018', "Jan '18");
    expect(fieldsOf(odd, [], sectionsOf(odd)).dates).toEqual({ ok: 'warn', reason: 'odd' });
    expect(lineMarks(odd).find((l) => l.line.includes("'18"))?.mark).toBe('date');
    const heading = lineMarks(RESUME.replace('\nSkills\n', '\nExpertise\n'));
    expect(heading.find((l) => l.line === 'Expertise')?.mark).toBe('heading');
    expect(heading.find((l) => l.line === 'Experience')?.mark).toBeNull();
  });
});

describe('formatting', () => {
  it('reads a PDF’s layout, but not its page header or any file’s fonts, so says so (null)', () => {
    const pdf = formattingOf(['columns'], true, true, sectionsOf(RESUME));
    expect(pdf.columns).toBe(false);
    expect(pdf.tables).toBe(true);
    expect(pdf.headerContact).toBeNull();
    expect(pdf.fonts).toBeNull();
    const docx = formattingOf(['tables', 'textBoxes'], false, true, sectionsOf(RESUME));
    expect(docx.tables).toBe(false);
    expect(docx.images).toBe(false);
    expect(docx.columns).toBe(true);
    expect(formattingOf([], false, false, sectionsOf(RESUME)).fileSize).toBe(false);
  });
});

describe('the page’s score and fixes', () => {
  const sections = sectionsOf(RESUME);
  const clean = formattingOf([], false, true, sections);

  it('without a job post: formatting 60%, sections 40%', () => {
    const report = atsReport(RESUME, '', []);
    expect(hasKeywords(report)).toBe(false);
    expect(pageScore(report, clean, sections)).toBe(100);
    const tables = formattingOf(['tables'], false, true, sections);
    // 4 of the 5 rows that count pass: 60 × 4/5 + 40 = 88.
    expect(pageScore(report, tables, sections)).toBe(88);
  });

  it('with a job post, keywords count half; a required keyword weighs twice', () => {
    const report = atsReport(RESUME, JOB, []);
    expect(hasKeywords(report)).toBe(true);
    expect(report.missing.map((k) => k.term)).toContain('Kubernetes');
    const score = pageScore(report, clean, sections);
    expect(score).toBeGreaterThan(50);
    expect(score).toBeLessThan(100);
  });

  it('ranks fixes by points, at most 3, and never suggests a keyword marked “I don’t”', () => {
    const report = atsReport(RESUME, JOB, []);
    const layout = formattingOf(['tables', 'columns'], false, true, sections);
    const fixes = fixesOf(report, layout, sections, RESUME, new Set());
    expect(fixes.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < fixes.length; i++) {
      expect(fixes[i - 1]?.points).toBeGreaterThanOrEqual(fixes[i]?.points ?? 0);
    }
    expect(fixes.some((f) => f.kind === 'keyword' && f.keyword.term === 'Kubernetes')).toBe(true);
    const declined = fixesOf(report, layout, sections, RESUME, new Set(['Kubernetes']), 99);
    expect(declined.some((f) => f.kind === 'keyword' && f.keyword.term === 'Kubernetes')).toBe(
      false,
    );
  });

  it('asks for the missing contact detail, and for a standard heading', () => {
    const noPhone = RESUME.replace(' · +1 555 010 0199', '').replace('\nSkills\n', '\nExpertise\n');
    const s = sectionsOf(noPhone);
    const fixes = fixesOf(atsReport(noPhone, '', []), clean, s, noPhone, new Set(), 99);
    expect(fixes).toContainEqual(expect.objectContaining({ kind: 'contact', what: 'phone' }));
    expect(fixes).toContainEqual(expect.objectContaining({ kind: 'unusual', section: 'skills' }));
  });
});
