import { describe, expect, it } from 'vitest';
import { atsReport, rolesOf, workLines } from '@/lib/ats-check.ts';
import { findingsOf, planScore } from '@/lib/ats-desk.ts';
import { docxWithMarks } from '@/lib/ats-file.ts';
import { ResumeTerms, readJobPost } from '@/lib/ats-keywords.ts';
import { fixesOf, formattingOf, linesUnder, pageScore, sectionsOf } from '@/lib/ats-view.ts';

/** #1290: what the code review of the new checker found, each case kept as a test. */
const terms = (post: string) => readJobPost(post).map((k) => k.term);
const required = (post: string) =>
  readJobPost(post)
    .filter((k) => k.required)
    .map((k) => k.term);

describe('a job post’s keywords', () => {
  it('never adds a piece of a skill it already knows', () => {
    const post = 'Engineer\nRequirements\n- REST APIs, SQL Server, CI/CD, Machine learning';
    expect(terms(post)).toEqual(expect.arrayContaining(['CI/CD', 'Machine learning']));
    for (const piece of ['CI', 'CD', 'Machine', 'REST', 'Server']) {
      expect(terms(post)).not.toContain(piece);
    }
  });

  it('still takes the post’s own names beside a known skill', () => {
    expect(terms('Nurse\nRequirements\n- Epic, Omnicell and Kronos')).toEqual(
      expect.arrayContaining(['Epic', 'Omnicell', 'Kronos']),
    );
  });

  it('reads no teaching degree in a 24-bed ward, and one where it is asked for', () => {
    const ward = 'Nurse\nRequirements\nRN license, BLS\nWork on our 24-bed ICU, 300 beds in all';
    expect(terms(ward)).not.toContain('B.Ed');
    expect(terms('Teacher\nRequirements\nB.Ed or PGCE')).toContain('B.Ed');
    const [bed] = readJobPost('Teacher\nRequirements\nB.Ed').filter((k) => k.term === 'B.Ed');
    expect(bed && new ResumeTerms('Ran a 24-bed ward').matches(bed)).toBe(false);
    expect(bed && new ResumeTerms('BEd, University of Example').matches(bed)).toBe(true);
  });

  it('tells a tool or method from the plain word', () => {
    const plain =
      'Requirements\nA lean team\nThe workday starts at 9\nTriage bugs and tickets\nAWS EMR clusters';
    for (const term of ['Lean manufacturing', 'Workday', 'Triage', 'Electronic health records']) {
      expect(terms(plain)).not.toContain(term);
    }
    const meant = 'Requirements\nLean, Six Sigma\nWorkday, BambooHR\nPatient triage\nEMR charting';
    expect(terms(meant)).toEqual(
      expect.arrayContaining([
        'Lean manufacturing',
        'Workday',
        'Triage',
        'Electronic health records',
      ]),
    );
  });

  it('takes a list’s item for no heading, though it starts like one', () => {
    const nice = 'Engineer\nNice to have\nExperience with Kafka\nTerraform\nGrafana';
    expect(required(nice)).toEqual(['Engineer']);
    const books = 'Bookkeeper\nRequirements\nPay attention to detail\nQuickBooks\nXero\nPayroll';
    expect(terms(books)).toEqual(expect.arrayContaining(['QuickBooks', 'Xero', 'Payroll']));
  });

  it('still reads real headings, and one with its list on the same line', () => {
    const post =
      'Engineer\nWhat you’ll need to succeed\nJava\nPreferred qualifications\nKafka\nBenefits and perks\nDocker';
    expect(required(post)).toContain('Java');
    expect(required(post)).not.toContain('Kafka');
    expect(terms(post)).not.toContain('Docker');
    expect(required('Engineer\nRequirements: Java\nNice to have: Kafka')).toContain('Java');
    expect(required('Engineer\nRequirements: Java\nNice to have: Kafka')).not.toContain('Kafka');
  });

  it('reads no degree in the name Ben, and one in its short forms', () => {
    const ben = 'Analyst\nRequirements\nReporting to Ben, the CFO\nSQL, Python, Excel';
    expect(terms(ben)).not.toContain("Bachelor's degree");
    for (const line of ['BSc in Maths', 'B.Eng', 'BE/BTech', 'BS or MS', "Bachelor's degree"]) {
      expect(terms(`Analyst\nRequirements\n${line}`), line).toContain("Bachelor's degree");
    }
  });

  it('makes no skill of a line in title case', () => {
    const post = 'Clerk\nRequirements\nExcellent Attention To Detail\nStrong Work Ethic\nSQL';
    for (const word of ['Attention', 'Detail', 'Ethic', 'Work Ethic']) {
      expect(terms(post)).not.toContain(word);
    }
    expect(terms('Designer\nRequirements\n- Adobe Creative Suite, Procreate')).toContain(
      'Procreate',
    );
  });
});

describe('the résumé’s jobs and duties', () => {
  it('takes a duty that names a job for no job', () => {
    const resume = `Experience
Software Engineer, Example Ltd
2019 - 2024
Worked with the product manager to ship a new checkout
Reported weekly progress to the engineering director`;
    expect(rolesOf(resume)).toEqual({ total: 1, undated: [], undatedNth: [] });
    expect(rolesOf('Experience\nRegistered Nurse, Example Hospital').undated).toHaveLength(1);
  });

  it('keeps the next job’s dates, and the next duty, out of the one before', () => {
    expect(workLines('Experience\n• Improved the build\n2019 - 2021\nEngineer, B Ltd')).toEqual([
      'Improved the build',
    ]);
    expect(
      workLines(
        'Experience\nMoved every one of the old services to new servers in a year\niOS app work with a team of four people',
      ),
    ).toHaveLength(2);
    expect(workLines('Experience\n• Cut the cost of builds by\n30% in a year')).toEqual([
      'Cut the cost of builds by 30% in a year',
    ]);
  });

  it('stops at no line that only names experience or employment', () => {
    const resume = `Experience
Designer, Example Ltd
2019 - 2024
User Experience Research
Web Developer, Third Co`;
    expect(linesUnder(resume, 'experience')).toContain('Web Developer, Third Co');
    expect(sectionsOf('Skills\nCustomer Experience\nEmployment Law').experience).toBe('missing');
    for (const heading of ['Clinical Experience', 'Work Experience & Projects']) {
      expect(sectionsOf(heading).experience, heading).toBe('found');
    }
  });

  it('marks a Word file’s bullets for the writing checks', async () => {
    const { strFromU8, strToU8, unzipSync, zipSync } = await import('fflate');
    const xml =
      '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>Led it</w:t></w:r></w:p>';
    const marked = await docxWithMarks(zipSync({ 'word/document.xml': strToU8(xml) }));
    expect(strFromU8(unzipSync(marked)['word/document.xml'] as Uint8Array)).toContain('• ');
  });
});

describe('the findings and the plan', () => {
  const work = (text: string) => {
    const report = atsReport(text, '');
    const sections = sectionsOf(text);
    const formatting = formattingOf([], false, true, sections);
    const fixes = fixesOf(report, formatting, sections, text, new Set(), 99);
    return {
      findings: findingsOf(report, fixes, text),
      fixes,
      now: pageScore(report, formatting, sections),
      after: planScore(report, formatting, sections, new Set()),
    };
  };

  it('keeps every scored fix, however many slips come before it', () => {
    const { findings, fixes, now, after } = work(`Sam Example
sam@example.com | +1 555 010 0199
Experience
Engineer, One Ltd
- Responsible for the release process
Developer, Two Ltd
- I am a team player who helped with everything
Analyst, Three Ltd
- Various tasks
Education
BSc, 2015
Expertise
Java`);
    expect(after).toBeGreaterThan(now);
    expect(findings.filter((f) => f.kind === 'fix')).toHaveLength(fixes.length);
    expect(findings.some((f) => f.kind === 'fix' && f.fix.kind === 'unusual')).toBe(true);
  });

  it('takes no points for an optional summary’s heading', () => {
    const { now, after, fixes } = work(`Sam Example
sam@example.com | +1 555 010 0199
Personal Statement
Engineer of ten years.
Experience
Engineer, One Ltd, 2019 - 2024
Education
BSc, 2015
Skills
Java`);
    expect(fixes).toEqual([]);
    expect(now).toBe(after);
  });

  it('points two jobs of one title at their own lines, never the headline', () => {
    const { findings } = work(`Sam Example
Software Engineer
sam@example.com
Experience
Software Engineer
- Built it
Software Engineer
- Ran it`);
    const dates = findings.filter((f) => f.kind === 'dates');
    expect(dates.map((f) => f.line)).toEqual([4, 6]);
    expect(new Set(dates.map((f) => f.id)).size).toBe(2);
  });
});
