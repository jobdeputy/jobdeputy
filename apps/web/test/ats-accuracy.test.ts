import { describe, expect, it } from 'vitest';
import { atsReport, rolesOf, workLines } from '@/lib/ats-check.ts';
import { hasPhone } from '@/lib/ats-contact.ts';
import { readResumeFile } from '@/lib/ats-file.ts';
import { jobTitle, readJobPost } from '@/lib/ats-keywords.ts';
import {
  fieldsOf,
  formattingOf,
  hasKeywords,
  looksLikeResume,
  pageScore,
  sectionsOf,
} from '@/lib/ats-view.ts';
import { fakePdf, type Placed } from './fake-pdf.ts';

/**
 * #1290: made-up résumés and job posts from several fields, each with what the checker must say.
 * The gaps listed in #1290, one test or more for each.
 */
const BACKEND = `Sam Example
sam@example.com | +1 555 010 0199
EXPERIENCE
Software Engineer, Example Ltd
2019 - 2024
- Built services in Java, Spring Boot, FastAPI and Go
- Ran Helm, Prometheus, Spark and RabbitMQ for 40 teams
EDUCATION
Bachelor of Science in Computer Science
SKILLS
Java, Spring Boot, Go, Helm, Spark`;
const BACKEND_JOB = `Senior Backend Engineer
Requirements
Java, Spring Boot, Go, microservices, REST APIs
Helm, Prometheus, Spark, RabbitMQ, FastAPI
Bachelor's degree in Computer Science
Preferred
Kubernetes
Benefits
Python lunches, HubSpot swag and Salesforce tickets`;
const NURSE = `JANE EXAMPLE, RN
jane@example.com
+1 555 010 0100
PROFESSIONAL EXPERIENCE
Registered Nurse, Example Hospital
2018 - 2024
- Cared for 30 ICU patients a week
EDUCATION & CERTIFICATIONS
BSN, Example University
CLINICAL SKILLS
Triage, BLS, ACLS, Epic`;
const NURSE_JOB = `About the job
Registered Nurse
Requirements:
BLS and ACLS certification
ICU experience, triage, Epic charting
RN license
Bachelor's degree in nursing`;
const ACCOUNTANT = `Priya Example
priya@example.com
+91 98765 43210
Work History
Senior Accountant, Example Traders
Apr 2020 - Present
- Closed the books in 4 days a month in Tally and Excel
Education
B.Com, Example University, 2016
Key Skills
GST, TDS, accounts payable, bank reconciliation, Tally, Excel`;
const ACCOUNTANT_JOB = `Accountant
Requirements
- GST and TDS returns, Tally ERP, advanced Excel
- Accounts payable and accounts receivable
- Bachelor's degree in Commerce`;
const MARKETING_JOB = `Marketing Manager
Requirements
SEO, Google Analytics, HubSpot, paid social, copywriting, budget management`;

const scoreOf = (resume: string, job = '') => {
  const sections = sectionsOf(resume);
  return pageScore(atsReport(resume, job), formattingOf([], true, true, sections), sections);
};
const terms = (job: string) => readJobPost(job).map((k) => k.term);

describe('a job’s keywords, in any field', () => {
  it('reads a backend post, and nothing from its benefits', () => {
    expect(terms(BACKEND_JOB).sort()).toEqual(
      [
        "Bachelor's degree",
        'FastAPI',
        'Go',
        'Helm',
        'Java',
        'Kubernetes',
        'Microservices',
        'Prometheus',
        'REST APIs',
        'RabbitMQ',
        'Senior Backend Engineer',
        'Spark',
        'Spring Boot',
      ].sort(),
    );
    expect(readJobPost(BACKEND_JOB).find((k) => k.term === 'Kubernetes')?.required).toBe(false);
  });

  it('reads a nursing and an accounting post', () => {
    expect(terms(NURSE_JOB)).toEqual(
      expect.arrayContaining(['BLS', 'ACLS', 'ICU', 'Triage', 'Epic', 'RN license']),
    );
    expect(terms(ACCOUNTANT_JOB)).toEqual(
      expect.arrayContaining(['GST', 'TDS', 'Tally', 'Microsoft Excel', 'Accounts payable']),
    );
  });

  it('takes a name no list has from the post’s own requirements, never from its story', () => {
    const post = `Payroll Specialist
Join Example Corp in Springfield, home of the Zephyr team.
Requirements
- Payroll in Kronos and ADP
- Experience with Strong communication and the United States market`;
    expect(terms(post)).toEqual(expect.arrayContaining(['Payroll', 'Kronos', 'ADP']));
    for (const word of ['Springfield', 'Zephyr', 'Strong', 'United States', 'Experience'])
      expect(terms(post)).not.toContain(word);
  });

  it('still lists a certificate that is only nice to have', () => {
    const report = atsReport(NURSE, `${NURSE_JOB}\nPreferred\nPALS`);
    expect(report.missing).toEqual([{ term: 'PALS', kind: 'hard_skill', required: false }]);
  });

  it('does not read plain words as tools', () => {
    const post =
      'Shop Assistant\nRequirements\n- Go above and beyond\n- Excel at service\n- An epic team';
    for (const word of ['Go', 'Microsoft Excel', 'Epic']) expect(terms(post)).not.toContain(word);
  });

  it('skips “About the job” for the real title', () => {
    expect(jobTitle(NURSE_JOB)).toBe('Registered Nurse');
    expect(jobTitle('Job description\nJob title: Data Analyst (Remote)\nSQL')).toBe('Data Analyst');
    expect(jobTitle('About the job\nWe build things.')).toBeNull();
  });
});

describe('a résumé against a job', () => {
  it.each([
    ['backend', BACKEND, BACKEND_JOB],
    ['nurse', NURSE, NURSE_JOB],
    ['accountant', ACCOUNTANT, ACCOUNTANT_JOB],
  ])('a %s for their own kind of job scores well', (_name, resume, job) => {
    expect(scoreOf(resume, job)).toBeGreaterThanOrEqual(75);
  });

  it.each([
    ['nurse for marketing', NURSE, MARKETING_JOB],
    ['accountant for backend', ACCOUNTANT, BACKEND_JOB],
    ['backend for nursing', BACKEND, NURSE_JOB],
  ])('a %s stays under 50, however well it reads', (_name, resume, job) => {
    expect(scoreOf(resume, job)).toBeLessThan(50);
  });

  it.each([
    'Bachelor of Science in CS',
    'B.S. Computer Science',
    'BSc',
    'BSN',
    'B.Com',
    'MSc Physics',
  ])('“%s” meets a bachelor’s degree', (degree) => {
    const resume = `${BACKEND.split('EDUCATION')[0]}EDUCATION\n${degree}`;
    expect(atsReport(resume, BACKEND_JOB).matched.map((k) => k.term)).toContain(
      "Bachelor's degree",
    );
  });

  it('a Scrum Master has no master’s degree', () => {
    const resume =
      'Sam Example\nExperience\nScrum Master, Example Ltd, 2020\nSkills\nSQL, Jira, Python';
    const job = "Analyst\nRequirements\nSQL, Jira, Python\nMaster's degree in Statistics";
    expect(atsReport(resume, job).missing.map((k) => k.term)).toContain("Master's degree");
  });

  it('too few keywords in the post: no match, so the score is the résumé’s own', () => {
    const report = atsReport(NURSE, 'Nurse wanted. Call us.');
    expect(hasKeywords(report)).toBe(false);
    expect(scoreOf(NURSE, 'Nurse wanted. Call us.')).toBe(scoreOf(NURSE));
  });
});

describe('what is on the page', () => {
  it('a file that is no résumé is said to be none', () => {
    const list = 'Shopping list for the week with milk and eggs and bread';
    expect(looksLikeResume(list, sectionsOf(list))).toBe(false);
    expect(atsReport(list, '').isResume).toBe(false);
    for (const resume of [BACKEND, NURSE, ACCOUNTANT])
      expect(atsReport(resume, '').isResume).toBe(true);
  });

  it.each([
    ['Education & Certifications', 'education'],
    ['CLINICAL SKILLS', 'skills'],
    ['Relevant Experience', 'experience'],
    ['Work Experience & Projects', 'experience'],
    ['Skills: Python, SQL', 'skills'],
  ] as const)('“%s” is a heading an ATS knows', (heading, section) => {
    expect(sectionsOf(heading)[section]).toBe('found');
  });

  it.each(['CONTACT EXPERIENCE', 'Skills Trainer', 'Experience in retail'])(
    '“%s” is no heading',
    (line) => {
      const { contact: _contact, ...sections } = sectionsOf(line);
      expect(Object.values(sections).every((s) => s === 'missing')).toBe(true);
    },
  );

  it('years are no phone number; phones from several countries are', () => {
    for (const no of ['2019 - 2024', '2018 - 2020 2021 - 2024', '2024-05-01', '12345'])
      expect(hasPhone(no)).toBe(false);
    for (const yes of ['(555) 010-0199', '+91 98765 43210', '+44 20 7946 0958', '555.010.0199'])
      expect(hasPhone(`Call ${yes}`)).toBe(true);
  });

  it.each([
    'JANE EXAMPLE, RN',
    'María José de la Cruz García López',
    'Sam Example | Engineer',
    'Priya',
    'Resume\nSam Example',
  ])('“%s” opens with a name', (text) => {
    expect(fieldsOf(text, [], sectionsOf(text)).name.ok).toBe('yes');
  });

  it.each(['Software Engineer', 'EXPERIENCE', 'we sell milk'])('“%s” is no name', (text) => {
    expect(fieldsOf(text, [], sectionsOf(text)).name.ok).toBe('no');
  });
});

describe('dates and points', () => {
  it('names the jobs with no dates beside them', () => {
    const resume = `Experience
Software Engineer, Example Ltd
2019 - 2024
- Built 3 services
Data Analyst, Sample Bank
- Wrote 12 reports
Education
BSc, 2018`;
    expect(rolesOf(resume)).toMatchObject({ total: 2, undated: ['Data Analyst, Sample Bank'] });
    expect(rolesOf(NURSE).undated).toEqual([]);
  });

  it('joins a wrapped point, and leaves the summary out', () => {
    const resume = `Summary
A careful engineer who has worked on many kinds of large systems.
Experience
Engineer, Example Ltd, 2020
• Built a payments service used by
two million people`;
    expect(workLines(resume)).toEqual(['Built a payments service used by two million people']);
  });

  it('takes any past tense as what the person did', () => {
    expect(atsReport(NURSE, '').writing.find((c) => c.id === 'verbs')?.ok).toBe(true);
  });
});

describe('a PDF’s layout', () => {
  const read = async (placed: Placed[]) => {
    const pdf = await readResumeFile(new File([fakePdf(placed) as BlobPart], 'resume.pdf'));
    if (typeof pdf === 'string') throw new Error(pdf);
    return pdf;
  };
  const down = (x: number, lines: string[], from = 80): Placed[] =>
    lines.map((text, i) => ({ text, x, y: from + i * 18 }));

  it('finds two columns, and they cost points', async () => {
    const pdf = await read([
      { text: 'Sam Example', x: 50, y: 40 },
      ...down(50, ['SKILLS', 'Python', 'Docker', 'AWS', 'SQL']),
      ...down(260, [
        'EXPERIENCE',
        'Engineer, Example',
        '2019 to 2024',
        'Built services',
        'Ran them',
      ]),
    ]);
    expect(pdf.layout).toEqual(['columns']);
    const sections = sectionsOf(pdf.text);
    expect(formattingOf(pdf.layout, true, true, sections).columns).toBe(false);
  });

  it('finds a table', async () => {
    const row = (y: number, cells: string[]): Placed[] =>
      cells.map((text, i) => ({ text, x: 50 + i * 150, y }));
    const pdf = await read([
      { text: 'Sam Example', x: 50, y: 40 },
      { text: 'SKILLS', x: 50, y: 60 },
      ...row(80, ['Tool', 'Level', 'Used']),
      ...row(98, ['Python', 'Expert', 'Daily']),
      ...row(116, ['Docker', 'Good', 'Weekly']),
      ...row(134, ['AWS', 'Good', 'Weekly']),
    ]);
    expect(pdf.layout).toEqual(['tables']);
  });

  it('takes one column with its dates on the right as fine', async () => {
    const jobs = [0, 1, 2, 3, 4].flatMap((i): Placed[] => [
      { text: `Engineer, Example ${i}`, x: 50, y: 80 + i * 18 },
      { text: `201${i} - 201${i + 1}`, x: 420, y: 80 + i * 18 },
    ]);
    expect((await read([{ text: 'EXPERIENCE', x: 50, y: 60 }, ...jobs])).layout).toEqual([]);
  });
});
