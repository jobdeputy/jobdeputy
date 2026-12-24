import { describe, expect, it } from 'vitest';
import { type StructuredResume, structuredResume } from '../src/resume.js';
import {
  FINDING_SECTIONS,
  type FindingSeverity,
  MAX_FINDINGS,
  RESUME_FINDINGS,
  type ResumeFindingId,
  type ResumeFindings,
  resumeFindings,
} from '../src/resume-findings.js';

// Everyone and everything here is made up.
const NOW = new Date('2026-06-15T12:00:00Z');
const LONG_TEXT =
  'Rebuilt the order service for the warehouse teams, with a clear plan for each release and weekly notes for 14 support staff.';

const job = (over: Partial<StructuredResume['experience'][number]> = {}) => ({
  id: 'e1',
  employer: 'Example Logistics',
  title: 'Backend Engineer',
  start: 'Mar 2022',
  end: 'Present',
  bullets: [LONG_TEXT, 'Cut the nightly report from 40 minutes to 6 with SQL.'],
  ...over,
});

/** A clean résumé of about 300 words: nothing to fix, improve or note. */
const clean: StructuredResume = structuredResume.parse({
  contact: {
    name: 'Sam Example',
    headline: 'Backend engineer',
    email: 'sam@example.com',
    phone: '+44 20 7946 0000',
    location: 'Leeds, UK',
    links: ['example.com/sam'],
  },
  summary: 'Backend engineer with 9 years of work on order and delivery systems for online shops.',
  skills: [
    { group: 'Languages', items: ['TypeScript', 'SQL'] },
    { group: 'Cloud', items: ['Kubernetes'] },
  ],
  experience: [
    job({
      bullets: [
        LONG_TEXT,
        'Cut the nightly report from 40 minutes to 6 with SQL.',
        'Moved 12 services to K8s, and wrote the guide that other teams in the company now follow for their own.',
        'Led a group of five engineers through a change of supplier, with no lost orders and no late deliveries.',
      ],
    }),
    job({
      id: 'e2',
      employer: 'Example Agency',
      title: 'Developer',
      start: '09/2017',
      end: 'February 2022',
      bullets: [
        'Built a TypeScript booking site used by 30,000 people a month, from the first sketch to the live service.',
        'Halved the time a page took to load, by sending images only when the reader came to them.',
        'Trained 4 new developers, and kept the shared notes on tests, releases and support up to date.',
        'Wrote the checks that every change has to pass, which found 60 faults before a customer did.',
      ],
    }),
  ],
  education: [
    {
      id: 'd1',
      school: 'University of Example',
      degree: 'BSc',
      field: 'Computer Science',
      start: '2014',
      end: '2017',
      details: ['Final project on route planning for small delivery vans in busy towns.'],
    },
  ],
  certifications: [{ id: 'c1', name: 'Example Cloud Developer', issuer: 'Example', date: '2023' }],
  projects: [
    {
      id: 'p1',
      name: 'Queue monitor',
      link: 'https://example.org/queue-monitor',
      bullets: [
        'Made a small tool that shows how long each queue is, with 200 downloads in its first month.',
        'Answered every question from its users within 2 days, and shipped a fix for each real fault.',
        'Kept it free of outside packages, so that it starts in under 1 second on an old laptop.',
      ],
    },
  ],
});

const run = (resume: unknown, options: Partial<Parameters<typeof resumeFindings>[1]> = {}) =>
  resumeFindings(resume as StructuredResume, { now: NOW, ...options });
const of = (result: ResumeFindings, id: ResumeFindingId) =>
  result.findings.filter((f) => f.id === id);
const ids = (result: ResumeFindings) => result.findings.map((f) => f.id);
const withContact = (over: Record<string, unknown>) => ({
  ...clean,
  contact: { ...clean.contact, ...over },
});
/** The clean résumé with these jobs only, and no education to fill a gap. */
const withJobs = (...experience: Partial<StructuredResume['experience'][number]>[]) => ({
  ...clean,
  education: [],
  experience: experience.map((e) => job(e)),
});
const withBullets = (...bullets: string[]) => withJobs({ bullets });

describe('a clean résumé (#1022)', () => {
  it('has no finding at all', () => {
    expect(run(clean)).toEqual({ findings: [], counts: { fix: 0, improve: 0, note: 0 } });
  });

  it('is left as it was', () => {
    const before = structuredClone(clean);
    run(clean);
    expect(clean).toEqual(before);
  });
});

describe('an empty copy', () => {
  it.each([
    ['nothing', undefined],
    ['null', null],
    ['an empty object', {}],
    ['only the stand-in name', { contact: { name: 'Résumé', links: [] }, experience: [{}] }],
    ['only blanks and invisible marks', { summary: ' \u200b\n', skills: [{ items: ['  '] }] }],
  ])('gives one finding: %s', (_, copy) => {
    expect(run(copy)).toEqual({
      findings: [{ id: 'resume-empty', severity: 'fix', section: 'resume' }],
      counts: { fix: 1, improve: 0, note: 0 },
    });
  });
});

describe('contact', () => {
  it.each([
    ['name', 'contact-name-missing'],
    ['email', 'contact-email-missing'],
    ['phone', 'contact-phone-missing'],
    ['location', 'contact-location-missing'],
  ] as const)('names a missing %s', (field, id) => {
    expect(run(withContact({ [field]: undefined })).findings).toEqual([
      { id, severity: RESUME_FINDINGS[id], section: 'contact', where: { field } },
    ]);
  });

  it('takes the stand-in name as none', () => {
    expect(ids(run(withContact({ name: 'Résumé' })))).toEqual(['contact-name-missing']);
  });

  it('tells an address that can take no mail, in any script', () => {
    for (const email of ['sam@example', 'sam example.com', 'sam@example.com, x@example.com']) {
      expect(ids(run(withContact({ email })))).toEqual(['contact-email-invalid']);
    }
    expect(ids(run(withContact({ email: 'सम@उदाहरण.भारत' })))).toEqual([]);
  });

  it('tells a phone number with digits missing, in any script', () => {
    expect(ids(run(withContact({ phone: '+44 20' })))).toEqual(['contact-phone-unclear']);
    expect(ids(run(withContact({ phone: '٠٢٠ ٧٩٤٦ ٠٠٠٠' })))).toEqual([]);
  });

  it('notes no links, and points at each that opens nothing', () => {
    expect(run(withContact({ links: [] })).findings).toEqual([
      {
        id: 'contact-links-missing',
        severity: 'note',
        section: 'contact',
        where: { field: 'links' },
      },
    ]);
    const links = ['example.com/sam', 'Portfolio: example.com', 'mailto:sam@example.com', 'sam'];
    expect(of(run(withContact({ links })), 'link-invalid').map((f) => f.where)).toEqual([
      { field: 'links', entryIndex: 1 },
      { field: 'links', entryIndex: 2 },
      { field: 'links', entryIndex: 3 },
    ]);
  });

  it('takes the ways a web address is written', () => {
    const links = ['HTTPS://Example.com/a?b=c', 'www.example.co.uk', 'example.com:8080/x'];
    expect(ids(run(withContact({ links: [...links, 'пример.рф'] })))).toEqual([]);
  });

  it("points at a project's link", () => {
    const projects = [{ ...clean.projects[0], link: 'see my page' }];
    expect(run({ ...clean, projects }).findings).toEqual([
      {
        id: 'link-invalid',
        severity: 'fix',
        section: 'projects',
        where: { entryIndex: 0, field: 'link' },
      },
    ]);
  });
});

describe('summary', () => {
  it('is missing, or over 80 words', () => {
    expect(ids(run({ ...clean, summary: undefined }))).toEqual(['summary-missing']);
    expect(ids(run({ ...clean, summary: 'word '.repeat(80) }))).toEqual([]);
    expect(run({ ...clean, summary: 'word '.repeat(81) }).findings).toEqual([
      {
        id: 'summary-long',
        severity: 'improve',
        section: 'summary',
        data: { words: 81, limit: 80 },
      },
    ]);
  });
});

describe('dates', () => {
  it('are missing from a job (fix) or a degree (only a note)', () => {
    const none = { start: undefined, end: undefined };
    expect(of(run(withJobs(none)), 'experience-dates-missing')).toEqual([
      {
        id: 'experience-dates-missing',
        severity: 'fix',
        section: 'experience',
        where: { entryIndex: 0, field: 'start' },
      },
    ]);
    const education = [{ ...clean.education[0], ...none }];
    expect(run({ ...clean, education }).findings).toEqual([
      {
        id: 'education-dates-missing',
        severity: 'note',
        section: 'education',
        where: { entryIndex: 0, field: 'end' },
      },
    ]);
  });

  it('are half there', () => {
    const partial = (over: object) =>
      of(run(withJobs(over)), 'experience-dates-partial').map((f) => f.where?.field);
    expect(partial({ end: undefined })).toEqual(['end']);
    expect(partial({ start: undefined, end: '2024' })).toEqual(['start']);
    // One field that holds both.
    for (const start of ['2019 – 2021', 'Jan-Mar 2021', 'May 2020 to now', '2008-09']) {
      expect(partial({ start, end: undefined })).toEqual([]);
    }
  });

  it('end before they start', () => {
    const reversed = (start: string, end: string) =>
      of(run(withJobs({ start, end })), 'dates-reversed').length === 1;
    expect(reversed('Mar 2022', 'Feb 2022')).toBe(true);
    expect(reversed('2022', '2021')).toBe(true);
    expect(reversed('Present', '2019')).toBe(true);
    expect(reversed('Mar 2022', '2022')).toBe(false);
    expect(reversed('Mar 2022', 'Mar 2022')).toBe(false);
    // Academic years, and dates it can't read: no doubt is ever a finding.
    expect(reversed('2008-09', '2009')).toBe(false);
    expect(reversed('Mar 2022', 'heute')).toBe(false);
    const education = [{ ...clean.education[0], start: '2019', end: '2015' }];
    expect(run({ ...clean, education }).findings).toEqual([
      {
        id: 'dates-reversed',
        severity: 'fix',
        section: 'education',
        where: { entryIndex: 0, field: 'end' },
      },
    ]);
  });

  it('are in the future, for a job only, by the clock given', () => {
    const future = (over: object, now = NOW) =>
      of(run(withJobs(over), { now }), 'date-in-future').map((f) => f.where?.field);
    expect(future({ start: 'Jul 2026' })).toEqual(['start']);
    expect(future({ end: 'Dec 2027' })).toEqual(['end']);
    expect(future({ start: 'Jun 2026' })).toEqual([]);
    expect(future({ end: '2026' })).toEqual([]);
    // Already July where the day starts first.
    expect(future({ start: 'Jul 2026' }, new Date('2026-06-30T12:00:00Z'))).toEqual([]);
    expect(future({ start: 'Jul 2026' }, new Date(Number.NaN))).toEqual([]);
    const education = [{ ...clean.education[0], end: '2029' }];
    expect(ids(run({ ...clean, education }))).toEqual([]);
  });

  it('are written so an ATS may misread them', () => {
    const unclear = (start: string) =>
      of(run(withJobs({ start })), 'date-unclear').map((f) => f.where);
    expect(unclear("Mar '19")).toEqual([{ entryIndex: 0, field: 'start' }]);
    expect(unclear('01/19')).toHaveLength(1);
    for (const fine of ['01/2019', '2019-01', 'Sept 2019', 'März 2019', 'printemps 2019']) {
      expect(unclear(fine)).toEqual([]);
    }
  });
});

describe('gaps and overlaps', () => {
  const gaps = (copy: unknown) => of(run(copy), 'employment-gap');
  const now = { id: 'e1', employer: 'Example One', start: 'Jan 2024', end: 'Present' };

  it('notes six whole months or more between two jobs', () => {
    const before = (end: string) =>
      withJobs(now, { id: 'e2', employer: 'Example Two', start: '2019', end });
    expect(gaps(before('Jun 2023'))).toEqual([
      {
        id: 'employment-gap',
        severity: 'note',
        section: 'experience',
        where: { entryIndex: 0, field: 'start' },
        data: { months: 6, otherEntryIndex: 1 },
      },
    ]);
    expect(gaps(before('Jul 2023'))).toEqual([]);
    // A year alone may end in December.
    expect(gaps(before('2023'))).toEqual([]);
  });

  it('says nothing when study fills it, or a date is missing or unread', () => {
    const jobs = [now, { id: 'e2', employer: 'Example Two', start: '2019', end: 'Jun 2022' }];
    expect(gaps(withJobs(...jobs))).toHaveLength(1);
    const study = [{ ...clean.education[0], start: '2022', end: '2023' }];
    expect(gaps({ ...withJobs(...jobs), education: study })).toEqual([]);
    const unknown = { id: 'e3', employer: 'Example Three', start: undefined, end: undefined };
    expect(gaps(withJobs(...jobs, unknown))).toEqual([]);
    expect(gaps(withJobs(...jobs, { ...unknown, start: 'bald', end: 'heute' }))).toEqual([]);
  });

  it('says nothing of the time before the first job or since the last', () => {
    const only = withJobs({ start: '2015', end: '2016' });
    expect(gaps({ ...only, education: [{ ...clean.education[0], end: '2008' }] })).toEqual([]);
  });

  it('notes two jobs at once, but no handover or promotion', () => {
    const overlaps = (over: object) =>
      of(run(withJobs(now, { id: 'e2', start: '2019', ...over })), 'employment-overlap');
    expect(overlaps({ employer: 'Example Two', end: 'Mar 2024' })).toEqual([
      {
        id: 'employment-overlap',
        severity: 'note',
        section: 'experience',
        where: { entryIndex: 0, field: 'start' },
        data: { months: 3, otherEntryIndex: 1 },
      },
    ]);
    expect(overlaps({ employer: 'Example Two', end: 'Feb 2024' })).toEqual([]);
    expect(overlaps({ employer: 'EXAMPLE ONE', end: 'Present' })).toEqual([]);
  });
});

describe('bullets', () => {
  it('are missing or too many', () => {
    expect(of(run(withBullets()), 'bullets-missing')[0]?.where).toEqual({
      entryIndex: 0,
      field: 'bullets',
    });
    const some = (n: number) => Array.from({ length: n }, (_, i) => `Task${'abcdefghij'[i]} 1 of`);
    expect(of(run(withBullets(...some(8))), 'bullets-many')).toEqual([]);
    expect(of(run(withBullets(...some(9))), 'bullets-many')[0]?.data).toEqual({
      count: 9,
      limit: 8,
    });
  });

  it('are over 35 words, at their own index though a blank one comes before', () => {
    const words = (n: number) => `Built ${'word '.repeat(n - 1)}`;
    const result = run(withBullets(words(35), ' ', words(36)));
    expect(of(result, 'bullet-long')).toEqual([
      {
        id: 'bullet-long',
        severity: 'improve',
        section: 'experience',
        where: { entryIndex: 0, bulletIndex: 2 },
        data: { words: 36, limit: 35 },
      },
    ]);
  });

  it('mostly show no number: one count for the entry', () => {
    const numbers = (...bullets: string[]) =>
      of(run(withBullets(...bullets)), 'bullets-without-number').map((f) => f.data);
    expect(numbers('Built a site', 'Moved files to S3', 'Served 4 teams')).toEqual([
      { count: 2, of: 3 },
    ]);
    expect(numbers('Built a site', 'Served 4 teams')).toEqual([]);
    expect(numbers('Doubled sign-ups', 'Led five people', 'Saved $1.2M', '提高40%')).toEqual([]);
    expect(numbers('خفض التكلفة ٤٠٪')).toEqual([]);
  });

  it('open with the same word three times', () => {
    const repeated = (...bullets: string[]) =>
      of(run(withBullets(...bullets)), 'bullets-repeated-opening').map((f) => f.data);
    expect(repeated('Built A', 'built B', 'Built, then ran C', 'Led D')).toEqual([
      { phrase: 'built', count: 3, of: 4 },
    ]);
    expect(repeated('Built A', 'Built B', 'Led D')).toEqual([]);
    expect(repeated('管理团队', '管理团队', '管理团队')).toEqual([]);
  });

  it('open weakly, said once and not again as a cliché', () => {
    const result = run(withBullets('Responsible for 3 sites', 'Took charge, responsible for 2'));
    expect(of(result, 'bullet-weak-opening')).toMatchObject([
      { where: { entryIndex: 0, bulletIndex: 0 }, data: { phrase: 'responsible for' } },
    ]);
    expect(of(result, 'cliche')).toMatchObject([
      { where: { entryIndex: 0, bulletIndex: 1 }, data: { phrase: 'responsible for' } },
    ]);
  });

  it('of a project are checked as a job’s', () => {
    const projects = [{ ...clean.projects[0], bullets: ['Worked on 2 tools'] }];
    expect(of(run({ ...clean, projects }), 'bullet-weak-opening')).toMatchObject([
      {
        section: 'projects',
        where: { entryIndex: 0, bulletIndex: 0 },
      },
    ]);
  });
});

describe('wording', () => {
  it('finds a cliché in the summary', () => {
    expect(run({ ...clean, summary: 'A Team Player with 9 years of it.' }).findings).toEqual([
      { id: 'cliche', severity: 'improve', section: 'summary', data: { phrase: 'team player' } },
    ]);
  });

  it('finds "I" and "my", but not I/O, A.I. or Phase I', () => {
    const first = (bullet: string) =>
      of(run({ ...withBullets(LONG_TEXT, bullet) }), 'first-person').map((f) => f.where);
    expect(first('I built 3 sites')).toEqual([{ entryIndex: 0, bulletIndex: 1 }]);
    expect(first('Ran my team of 3')).toHaveLength(1);
    for (const fine of ['Cut I/O by 30%', 'Built 2 A.I. tools', 'Ran 3 Phase I trials']) {
      expect(first(fine)).toEqual([]);
    }
  });

  it('reads no English "I" or "me" into another language', () => {
    const italian = {
      ...withBullets('Gestito 3 sedi e I sistemi di vendita', 'Per me 4 premi'),
      summary: 'Responsabile di negozio, 9 anni.',
      projects: [],
    };
    expect(of(run(italian), 'first-person')).toEqual([]);
  });
});

describe('skills', () => {
  it('are missing', () => {
    expect(run({ ...clean, skills: [] }).findings).toEqual([
      { id: 'skills-empty', severity: 'fix', section: 'skills' },
    ]);
    expect(ids(run({ ...clean, skills: [{ group: 'Tools', items: [' '] }] }))).toEqual([
      'skills-empty',
    ]);
  });

  it('are listed but shown in no entry, each once, by the match score’s names', () => {
    const skills = [
      { group: 'Tools', items: ['Kubernetes', 'SQL (advanced)', 'Terraform'] },
      { group: 'More', items: ['terraform', 'Kafka', 'French', 'Spanish (fluent)', '項目管理'] },
    ];
    expect(run({ ...clean, skills }).findings).toEqual([
      {
        id: 'skills-not-shown',
        severity: 'note',
        section: 'skills',
        where: { entryIndex: 0, bulletIndex: 2, field: 'items' },
        data: { count: 2, names: ['Terraform', 'Kafka'] },
      },
    ]);
  });

  it('name at most ten, and count them all', () => {
    const items = Array.from({ length: 15 }, (_, i) => `Exampletool${i}`);
    const [finding] = of(run({ ...clean, skills: [{ group: 'T', items }] }), 'skills-not-shown');
    expect(finding?.data?.count).toBe(15);
    expect(finding?.data?.names).toHaveLength(10);
  });

  it('say nothing when no entry has a bullet to show them', () => {
    const copy = { ...withBullets(), projects: [] };
    expect(of(run(copy), 'skills-not-shown')).toEqual([]);
  });

  it('are shown but not listed, by the names the caller finds', () => {
    const skillsIn = (text: string) =>
      ['Kubernetes', 'Redis', 'Redis', 'SQL'].filter((_, i) => i !== 0 || text.includes('K8s'));
    expect(run(clean, { skillsIn }).findings).toEqual([
      {
        id: 'skills-not-listed',
        severity: 'improve',
        section: 'skills',
        data: { count: 1, names: ['Redis'] },
      },
    ]);
  });
});

describe('whole sections and length', () => {
  it('names no jobs and no education', () => {
    expect(ids(run({ ...clean, experience: [] }))).toContain('experience-empty');
    expect(ids(run({ ...clean, education: [] }))).toContain('education-empty');
  });

  it('is under 250 or over 1,200 words', () => {
    const short = of(run(withBullets('Built 2 sites')), 'length-short')[0];
    expect(short?.data?.limit).toBe(250);
    expect(short?.data?.words).toBeLessThan(250);
    const experience = Array.from({ length: 10 }, (_, i) =>
      job({ id: `e${i}`, bullets: Array(4).fill(`Built 1 ${'word '.repeat(30)}`) }),
    );
    expect(of(run({ ...clean, experience }), 'length-long')[0]?.data).toMatchObject({
      limit: 1200,
    });
  });

  it('counts no words in a script written without spaces', () => {
    expect(of(run(withBullets('负责3个网站的开发')), 'length-short')).toEqual([]);
  });
});

describe('what is never read', () => {
  it('personal details change nothing, wherever they are', () => {
    const personal = {
      photo: 'me.jpg',
      dateOfBirth: '1960',
      age: 66,
      gender: 'x',
      nationality: 'x',
      maritalStatus: 'x',
    };
    const copy = { ...clean, ...personal, contact: { ...clean.contact, ...personal } };
    expect(run(copy)).toEqual(run(clean));
  });

  it('a skill still being learned is not one listed or shown', () => {
    expect(run({ ...clean, learning: ['Rust'] })).toEqual(run(clean));
  });
});

describe('order, caps and every kind', () => {
  const messy = {
    contact: { links: ['nope'] },
    skills: [{ group: 'T', items: ['Terraform'] }],
    experience: [
      job({ bullets: ['Worked on my site', 'Team player'] }),
      job({ id: 'e2', start: undefined, end: undefined, bullets: [] }),
      job({ id: 'e3', start: '2022', end: '2020', bullets: ['I ran the shop for the owner'] }),
    ],
  };

  it('goes by severity, then the résumé’s order, an entry before its bullets', () => {
    const { findings } = run(messy);
    const rank = (f: (typeof findings)[number]) => [
      ['fix', 'improve', 'note'].indexOf(f.severity),
      FINDING_SECTIONS.indexOf(f.section),
      f.where?.entryIndex ?? -1,
      f.where?.bulletIndex ?? -1,
    ];
    const ranks = findings.map(rank);
    const inOrder = [...ranks].sort((a, b) => a.reduce((by, n, i) => by || n - (b[i] ?? 0), 0));
    expect(ranks).toEqual(inOrder);
    expect(new Set(findings.map((f) => f.severity)).size).toBe(3);
    expect(run(messy)).toEqual(run(structuredClone(messy)));
  });

  it('lists 50 at most, the most serious first, and counts them all', () => {
    const experience = Array.from({ length: 12 }, (_, i) =>
      job({
        id: `e${i}`,
        start: undefined,
        end: undefined,
        bullets: Array(10).fill('Worked on it'),
      }),
    );
    const { findings, counts } = run({ ...clean, experience });
    expect(findings).toHaveLength(MAX_FINDINGS);
    expect(findings.filter((f) => f.severity === 'fix')).toHaveLength(12);
    expect(counts.fix).toBe(12);
    expect(counts.fix + counts.improve + counts.note).toBeGreaterThan(120);
  });

  it('gives each finding its own severity from the table', () => {
    for (const f of run(messy).findings) expect(f.severity).toBe(RESUME_FINDINGS[f.id]);
    const levels: FindingSeverity[] = Object.values(RESUME_FINDINGS);
    expect(levels).toHaveLength(34);
  });
});

/** The same numbers every run, so a failure can be run again. */
function random(seed: number) {
  let s = seed;
  return (below: number) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * below);
  };
}

const ODD = [
  undefined,
  null,
  0,
  Number.NaN,
  true,
  '',
  ' ',
  '\u0000\ufffe\u200b',
  '\ud800',
  '👩‍💻 ★ ½',
  'مهندس برمجيات',
  'Mar 2021',
  '2008-09',
  "'19",
  '2099',
  'http://',
  'https://[::1',
  'a@b',
  '((((((',
  'I',
  '- - - - -',
  'Worked on 3 things',
  [],
  {},
  [[]],
  [null],
];

function odd(next: (below: number) => number, depth = 0): unknown {
  const kind = depth > 4 ? 0 : next(3);
  if (kind === 0) return ODD[next(ODD.length)];
  if (kind === 1) return Array.from({ length: next(5) }, () => odd(next, depth + 1));
  const keys = [
    ...['contact', 'summary', 'skills', 'experience', 'education', 'certifications', 'projects'],
    ...['name', 'email', 'phone', 'location', 'links', 'items', 'start', 'end', 'date', 'bullets'],
    ...['title', 'employer', 'link', 'details'],
  ];
  return Object.fromEntries(keys.filter(() => next(2)).map((k) => [k, odd(next, depth + 1)]));
}

describe('any copy at all', () => {
  it('never throws, keeps to the cap, and points at places that exist', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const next = random(seed);
      const copy =
        seed % 2
          ? odd(next)
          : { ...clean, [['experience', 'skills'][seed % 4 ? 0 : 1] as string]: odd(next) };
      const { findings, counts } = run(copy);
      expect(findings.length, `seed ${seed}`).toBe(
        Math.min(MAX_FINDINGS, counts.fix + counts.improve + counts.note),
      );
      for (const f of findings) {
        if (f.where?.entryIndex === undefined || f.section === 'contact') continue;
        const entry = (copy as Record<string, unknown[]>)[f.section]?.[f.where.entryIndex];
        expect(entry, `seed ${seed}`).toBeTruthy();
        if (f.where.bulletIndex === undefined) continue;
        const { bullets, items } = entry as { bullets?: string[]; items?: string[] };
        expect(
          (f.section === 'skills' ? items : bullets)?.[f.where.bulletIndex],
          `seed ${seed}`,
        ).toBeTruthy();
      }
    }
  });

  it('reads a bounded part of a huge copy, however huge (counted, not timed)', () => {
    let reads = 0;
    const counted = <T extends object>(target: T): T =>
      new Proxy(target, {
        get(t, key, self) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
          return Reflect.get(t, key, self);
        },
      });
    const huge = (size: number) => {
      reads = 0;
      const bullets = counted(Array(size).fill('Built 1 thing '.repeat(2_000)));
      const list = counted(
        Array(size).fill({ title: 'T', employer: 'E', bullets, details: bullets }),
      );
      const items = counted(Array(size).fill('x'.repeat(50_000)));
      const copy = {
        ...clean,
        experience: list,
        education: list,
        projects: list,
        skills: counted(Array(size).fill({ items })),
      };
      const result = run(copy);
      expect(result.findings.length).toBeLessThanOrEqual(MAX_FINDINGS);
      return reads;
    };
    const small = huge(100);
    expect(small).toBeGreaterThan(0);
    expect(huge(100_000)).toBe(small);
  });

  it('is not slowed by text made to slow a pattern', () => {
    // Each is cut to 1,000 characters first: a pattern that backtracks would still hang here.
    for (const piece of ['a', '1', ' ', '- ', '(', 'I/', '@', 'a.', '19', 'a-', '\u200b']) {
      const text = piece.repeat(50_000);
      const entry = {
        title: text,
        employer: text,
        link: text,
        start: text,
        end: text,
        bullets: [text, text],
      };
      const contact = { name: text, email: text, phone: text, location: text, links: [text] };
      const skills = [{ group: text, items: [text] }];
      expect(() =>
        run({ contact, summary: text, skills, experience: [entry], projects: [entry] }),
      ).not.toThrow();
    }
  });

  it('reads the largest valid copy whole', () => {
    const bullets = Array.from({ length: 10 }, () => 'w '.repeat(199).trim());
    const experience = Array.from({ length: 12 }, (_, i) => job({ id: `e${i}`, bullets }));
    const { counts, findings } = run(structuredResume.parse({ ...clean, experience }));
    expect(findings).toHaveLength(MAX_FINDINGS);
    // Every one of the 120 bullets is long, the last too.
    expect(counts.improve).toBeGreaterThanOrEqual(120);
  });
});
