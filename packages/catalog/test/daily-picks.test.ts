import { describe, expect, it } from 'vitest';
import {
  EmployersOut,
  employerNames,
  type PoolJob,
  pickPay,
  poolJob,
  rankPool,
} from '../src/daily-picks.js';
import type { FilterProfile, FilterRole, FilterSearch } from '../src/job-filter.js';
import type { SnapshotLine } from '../src/publish.js';

/** Synthetic people, employers and postings only. */
const NOW = new Date('2026-12-20T08:35:00Z');
const line = (id: string, over: Partial<SnapshotLine> = {}): SnapshotLine => ({
  boardKey: 'greenhouse:acme',
  jobId: id,
  title: 'Backend Engineer',
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  companyName: 'Acme',
  locations: [{ text: 'Seattle, WA', city: 'Seattle', region: 'WA', country: 'US' }],
  countries: ['US'],
  field: 'it',
  family: 'software',
  occ: { method: 'rule', confidence: 1 },
  classifierVersion: 5,
  firstSeenAt: '2026-12-10T00:00:00.000Z',
  changedAt: '2026-12-10T00:00:00.000Z',
  rev: 1,
  dupKey: 'acme|backend engineer|seattle',
  hasDescription: false,
  source: { adapter: 'greenhouse' },
  seq: 1,
  ...over,
});
const job = (id: string, over: Partial<SnapshotLine> = {}) => poolJob(line(id, over)) as PoolJob;
const role = (over: Partial<FilterRole> = {}): FilterRole => ({
  roleId: 'R1',
  title: 'Backend Engineer',
  altTitles: [],
  seniority: [],
  exclude: [],
  priority: 50,
  ...over,
});
const search = (over: Partial<FilterSearch> = {}): FilterSearch => ({
  locations: [{ country: 'US' }],
  workplace: [],
  employmentTypes: [],
  seniority: [],
  excludeKeywords: [],
  ...over,
});
const profile = (over: Partial<FilterProfile> = {}): FilterProfile => ({
  roles: [role()],
  search: search(),
  skills: [],
  ...over,
});
const H1B = {
  source: 'uscis_h1b',
  matchedName: 'ACME INC',
  approvals: 9,
  asOf: '2026-11-01',
} as const;
const pay = (min: number, max: number, currency = 'USD') => ({
  min,
  max,
  currency,
  period: 'year',
});
const ranked = (
  pool: PoolJob[],
  who: FilterProfile = profile(),
  adapters: string[] = ['greenhouse'],
  now = NOW,
  recent?: EmployersOut,
) =>
  rankPool(pool, who, { now, adapters: new Set(adapters), ...(recent ? { recent } : {}) }).map(
    (j) => j.jobId,
  );

describe('poolJob (#551)', () => {
  it('leaves out a line without a web address, a title or a readable date', () => {
    expect(poolJob(line('a', { jobUrl: 'javascript:alert(1)' }))).toBeUndefined();
    expect(poolJob(line('a', { title: undefined as unknown as string }))).toBeUndefined();
    expect(poolJob(line('a', { firstSeenAt: 'soon' }))).toBeUndefined();
  });
});

describe('employerNames (#551, #528)', () => {
  const same = (a: string[], b: string[]) => {
    const out = new EmployersOut();
    out.add(a);
    return out.has(b);
  };
  it('knows one employer on two boards by its name, whatever its legal suffix', () => {
    expect(
      same(employerNames('greenhouse:acme', 'Acme, Inc.'), employerNames('lever:acmehq', 'ACME')),
    ).toBe(true);
  });
  it('knows it by its government record when the names differ', () => {
    expect(
      same(
        employerNames('greenhouse:acme', 'Acme', H1B),
        employerNames('lever:x', 'Rocket Skates', H1B),
      ),
    ).toBe(true);
  });
  it('keeps two employers apart, and says nothing of brands with no record in common', () => {
    expect(same(employerNames('greenhouse:acme', 'Acme'), employerNames('lever:b', 'Beta'))).toBe(
      false,
    );
  });
  it('makes no name of an empty one', () => {
    expect(employerNames('lever:a', '')).toEqual(['board:lever:a']);
    expect(employerNames('lever:a', undefined)).toEqual(['board:lever:a']);
  });
});

describe('rankPool (#551)', () => {
  it('ranks by role priority, then stated pay, then a known sponsor, then the newest', () => {
    const who = profile({
      roles: [role({ priority: 90 }), role({ roleId: 'R2', title: 'Data Engineer', priority: 40 })],
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    const pool = [
      job('data-all', { title: 'Data Engineer', salary: pay(200_000, 250_000), sponsor: H1B }),
      job('new', { postedAt: '2026-12-19' }),
      job('old', { postedAt: '2026-12-01' }),
      job('sponsor', { sponsor: H1B, postedAt: '2026-11-30' }),
      job('paid', { salary: pay(140_000, 160_000), postedAt: '2026-11-25' }),
    ];
    const order = ['paid', 'sponsor', 'new', 'old', 'data-all'];
    expect(ranked(pool, who)).toEqual(order);
    expect(ranked([...pool].reverse(), who)).toEqual(order);
  });

  it('settles a full tie by the job’s ID, then its board', () => {
    const a = job('a');
    const b = job('b');
    const other = job('a', { boardKey: 'greenhouse:zeta' });
    expect(ranked([b, a])).toEqual(['a', 'b']);
    const keys = (pool: PoolJob[]) =>
      rankPool(pool, profile(), { now: NOW, adapters: new Set(['greenhouse']) }).map(
        (j) => j.boardKey,
      );
    expect(keys([other, a])).toEqual(['greenhouse:acme', 'greenhouse:zeta']);
    expect(keys([a, other])).toEqual(['greenhouse:acme', 'greenhouse:zeta']);
  });

  it('does not let a posting dated ahead go before today’s', () => {
    expect(
      ranked([
        job('b', { postedAt: '2027-06-01' }),
        job('a', { postedAt: '2026-12-20T08:35:00Z' }),
      ]),
    ).toEqual(['a', 'b']);
  });

  it('gives a job published for two countries once', () => {
    expect(ranked([job('a'), job('a')])).toEqual(['a']);
  });

  it('keeps every open job of the last 30 days, not only today’s', () => {
    const edge = new Date(NOW.getTime() - 30 * 86_400_000).toISOString();
    const past = new Date(NOW.getTime() - 30 * 86_400_000 - 1).toISOString();
    expect(
      ranked([job('edge', { firstSeenAt: edge }), job('past', { firstSeenAt: past })]),
    ).toEqual(['edge']);
  });

  it('leaves out a source whose adapter is off', () => {
    expect(ranked([job('a')], profile(), ['lever'])).toEqual([]);
  });

  it('never gives a job that does not fit: title, pay below the minimum, place', () => {
    const who = profile({
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    expect(
      ranked(
        [
          job('title', { title: 'Account Executive' }),
          job('pay', { salary: pay(90_000, 120_000) }),
          job('place', { locations: [{ text: 'London', city: 'London', country: 'GB' }] }),
        ],
        who,
      ),
    ).toEqual([]);
  });

  it('leaves out a job whose text refuses sponsorship where the person needs it, and only there', () => {
    const refusing = job('a', { facets: { sponsorship: 'not_offered' }, sponsor: H1B });
    expect(ranked([refusing], profile({ needsSponsorshipIn: ['US'] }))).toEqual([]);
    expect(ranked([refusing], profile({ needsSponsorshipIn: ['GB'] }))).toEqual(['a']);
    expect(ranked([refusing])).toEqual(['a']);
    const remote = job('b', {
      locations: [{ text: 'Remote' }],
      workplace: 'remote',
      remoteCountries: ['US'],
      facets: { sponsorship: 'not_offered' },
    });
    expect(ranked([remote], profile({ needsSponsorshipIn: ['US'] }))).toEqual([]);
  });

  it('keeps only known sponsors when the person asked for them', () => {
    const who = profile({ search: search({ sponsorsOnly: true }) });
    expect(ranked([job('a'), job('b', { sponsor: H1B })], who)).toEqual(['b']);
  });
});

describe('pickPay (#551)', () => {
  const min = profile({
    search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
  });
  it('says what the job’s pay tells of the minimum', () => {
    expect(pickPay({ salary: pay(140_000, 160_000) }, min)).toBe('meets');
    expect(pickPay({}, min)).toBe('not_stated');
    expect(pickPay({ salary: pay(100_000, 120_000, 'GBP') }, min)).toBe('not_compared');
  });
  it('says nothing without a minimum', () => {
    expect(pickPay({ salary: pay(1, 2) }, profile())).toBeUndefined();
  });
});

describe('the level asked for (#551)', () => {
  /** Newest first is the order when nothing else tells jobs apart: the titles in that order. */
  const inOrder = (titles: string[], who: FilterProfile) =>
    ranked(
      titles.map((title, i) => job(title, { title, postedAt: `2026-12-${19 - i}` })),
      who,
    );
  const saved = (seniority: FilterRole['seniority'], title = 'Software Engineer') =>
    profile({ roles: [role({ title, seniority })] });
  const titled = (title: string) => saved([], title);

  it('senior saved: Senior, then a title with no level, then Staff, which can mean senior', () => {
    const titles = [
      'Staff Software Engineer',
      'Senior Staff Software Engineer',
      'Software Engineer III',
      'Software Engineer',
      'Senior Software Engineer',
      'Sr. Software Engineer II',
    ];
    const order = [
      'Senior Software Engineer',
      'Sr. Software Engineer II',
      'Software Engineer III',
      'Software Engineer',
      'Staff Software Engineer',
      'Senior Staff Software Engineer',
    ];
    expect(inOrder(titles, saved(['senior']))).toEqual(order);
    // Saved in the settings, not on the role.
    expect(
      inOrder(
        titles,
        profile({
          roles: [role({ title: 'Software Engineer' })],
          search: search({ seniority: ['senior'] }),
        }),
      ),
    ).toEqual(order);
  });

  it('none saved: the level in the role’s own title', () => {
    expect(
      inOrder(
        [
          'Staff Software Engineer',
          'Principal Software Engineer',
          'Lead Software Engineer',
          'Junior Software Engineer',
          'Software Engineer',
          'Senior Software Engineer',
        ],
        titled('Senior Software Engineer'),
      ),
    ).toEqual([
      'Senior Software Engineer',
      'Software Engineer',
      'Staff Software Engineer',
      'Principal Software Engineer',
      'Lead Software Engineer',
      'Junior Software Engineer',
    ]);
    expect(
      inOrder(
        ['Senior Software Engineer', 'Software Engineer', 'Staff Software Engineer'],
        titled('Staff Software Engineer'),
      )[0],
    ).toBe('Staff Software Engineer');
  });

  it('a saved level goes before the title’s', () => {
    expect(
      inOrder(
        ['Senior Software Engineer', 'Principal Software Engineer'],
        saved(['senior', 'principal'], 'Senior Software Engineer'),
      ),
    ).toEqual(['Senior Software Engineer', 'Principal Software Engineer']);
    expect(
      inOrder(
        ['Staff Software Engineer', 'Principal Software Engineer'],
        saved(['principal'], 'Staff Software Engineer'),
      ),
    ).toEqual(['Principal Software Engineer', 'Staff Software Engineer']);
  });

  it('reads grades as the filter does: "II" is mid, and "I" is not what a "II" asked for', () => {
    expect(inOrder(['Software Engineer', 'Software Engineer II'], saved(['mid']))).toEqual([
      'Software Engineer II',
      'Software Engineer',
    ]);
    expect(
      inOrder(
        ['Software Engineer I', 'Software Engineer', 'Software Engineer 2'],
        titled('Software Engineer II'),
      ),
    ).toEqual(['Software Engineer 2', 'Software Engineer', 'Software Engineer I']);
    expect(
      inOrder(['Software Engineer II', 'Junior Software Engineer'], saved(['junior'])),
    ).toEqual(['Junior Software Engineer', 'Software Engineer II']);
  });

  it('no level asked for: the order is as without this rule', () => {
    const titles = ['Staff Software Engineer', 'Software Engineer', 'Senior Software Engineer'];
    expect(inOrder(titles, titled('Software Engineer'))).toEqual(titles);
  });

  it('a role that asks for no level is not put behind one that does', () => {
    const who = profile({
      roles: [
        role({ title: 'Senior Software Engineer' }),
        role({ roleId: 'R2', title: 'Data Engineer' }),
      ],
    });
    const titles = ['Data Engineer', 'Staff Data Engineer', 'Senior Software Engineer'];
    expect(inOrder(titles, who)).toEqual(titles);
  });

  it('goes after the role’s priority, and before pay, sponsor and date', () => {
    const who = profile({
      roles: [
        role({ title: 'Senior Software Engineer', priority: 40 }),
        role({ roleId: 'R2', title: 'Senior Data Engineer', priority: 90 }),
      ],
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    expect(
      ranked(
        [
          job('senior', { title: 'Senior Software Engineer', postedAt: '2026-11-25' }),
          job('staff', {
            title: 'Staff Software Engineer',
            salary: pay(200_000, 250_000),
            sponsor: H1B,
            postedAt: '2026-12-19',
          }),
          job('data', { title: 'Staff Data Engineer', postedAt: '2026-11-24' }),
        ],
        who,
      ),
    ).toEqual(['data', 'senior', 'staff']);
  });
});

describe('titles that name the role (#755)', () => {
  const inOrder = (title: string, titles: string[]) =>
    ranked(
      titles.map((t, i) => job(t, { title: t, postedAt: `2026-12-${19 - i}` })),
      profile({ roles: [role({ title })] }),
    );

  it.each([
    ['Data engineer', 'Data Center Engineer', 'Senior Data Engineer II'],
    ['Data engineer', 'Civil Engineer - Data Center', 'Software Engineer, Data'],
    ['Data engineer', 'Civil Engineer, Data', 'Data & ML Engineer'],
    ['Data engineer', 'Senior Manager, Data Engineering', 'Data Engineer'],
    ['Data engineer', 'Head of Data Engineering', 'Data Engineer'],
    ['Data engineer', 'Data Engineering - Senior Manager', 'Data Engineer (Partner Team)'],
    ['Data engineer', 'Sr. Mgr, Data Engineering', 'Data Engineer'],
    ['Data engineer', 'Data Center Engineer', 'Data Engineer (the)'],
    ['VP of Engineering', 'VP, Sales Engineering', 'Vice President, Engineering'],
    ['Pre-Sales Engineer', 'Engineer, Pre-Sales Tools', 'Pre-Sales Engineer'],
    ['Lead Data Engineer', 'Lead Data Center Engineer', 'Lead Software Engineer, Data'],
    ['Backend engineer', 'Engineer, Backend Tools', 'Software Engineer, Backend (Payments)'],
    ['Backend engineer', 'Engineer, Backend Tools', 'Back-End Software Engineer'],
    ['Backend engineer', 'Engineer, Backend Tools', 'Senior Backend Engineer, Ads Manager'],
    ['Backend engineer', 'Engineer, Backend Tools', 'Senior Software Engineer II Backend'],
    ['Backend engineer', 'Engineer, Backend Tools', 'Software Engineer Intern, Backend'],
    ['Backend engineer', 'Backend Security Engineer', 'Backend Java Engineer'],
    ['Backend engineer', 'Backend Security Engineer', 'Backend Ruby on Rails Engineer'],
    ['Backend engineer', 'Backend Security Engineer', 'Backend Node JS Engineer'],
    ['Backend engineer', 'Backend Security Engineer', 'Backend .NET Engineer'],
    ['Backend engineer', 'Backend Security Engineer', 'Backend ASP.NET Core Engineer'],
    ['.NET developer', 'Developer, .NET Tools', '.NET Core Developer'],
    ['.NET Core developer', 'Developer, .NET Core Tools', '.NET Core Developer'],
    ['C# developer', 'Developer, C# Tools', 'C# Developer'],
    // #762: by its short form, or by the same letters as the role's.
    ['Registered nurse', 'Nurse Manager, RN Registered Staff', 'Hospice RN'],
    ['HR manager', 'Manager, HR Software Sales', 'Human Resources Manager'],
    ['it support specialist', 'Specialist, Sales Support for IT, It', 'IT Support Specialist'],
    ['BI developer', 'Developer, Sales Tools for BI', 'Power BI Developer'],
    ['BI developer', 'Developer, Sales Tools for BI', 'BI-Developer'],
    ['Node.js developer', 'Developer, Node Tools', 'NodeJS Developer'],
    ['Full-stack engineer', 'Full Stack Security Engineer', 'Full Stack Java Engineer'],
    ['Frontend engineer', 'Frontend Test Engineer', 'Frontend React/TypeScript Engineer'],
    ['Java developer', 'Developer, Java Tools', 'Java Software Developer'],
    ['Software Engineer, Backend', 'Software Engineer, Backend Tools', 'Backend Software Engineer'],
    ['AI engineer', 'Network Engineer, AI Infra', 'AI/ML Engineer'],
    ['Platform engineer', 'Engineer, Platform Tools', 'Staff+ Software Engineer, Platform'],
    ['C++ developer', 'Developer, C++ Tools', 'C++ Developer'],
    ['Engineering lead', 'Lead Quality Engineer', 'Engineering Lead, Payments'],
    ['AI/ML Engineer', 'AI Engineer, ML Tools', 'Software Engineer, AI/ML'],
    ['Presales Engineer', 'Engineer, Presales Tools', 'Pre-Sales Engineer'],
    ['Systems engineer', 'Mechanical Engineer, Infotainment Systems', 'System Engineer'],
    ['Engineering manager', 'Manager, Engineering Tools', 'Senior Manager, Engineering'],
    ['Engineering manager', 'Manager, Engineering Tools', 'Manager of Software Engineering'],
    ['Product engineer', 'Sr. Counsel - Product, Engineering & AI', 'Product Engineer'],
    ['Product manager', 'Product Operations Manager', 'Product Manager, Growth'],
    ['Product manager', 'Engineering Manager, Product', 'Product Manager'],
    ['AI product manager', 'Product Operations Manager, AI Tools', 'Senior Product Manager, AI'],
  ])('%s: "%s" comes after "%s", though newer', (title, shares, names) => {
    expect(inOrder(title, [shares, names])).toEqual([names, shares]);
  });

  it('leaves the order alone where every title names the role, or none does', () => {
    const names = ['Data Engineer, Growth', 'Staff Data Engineer'];
    expect(inOrder('Data engineer', names)).toEqual(names);
    const shares = ['Data Center Engineer', 'Engineer, Data Tools'];
    expect(inOrder('Data engineer', shares)).toEqual(shares);
  });
});

describe('employers picked lately (#551)', () => {
  const lately = (...names: string[][]) => {
    const recent = new EmployersOut();
    for (const n of names) recent.add(n);
    return recent;
  };
  const rank = (pool: PoolJob[], recent: EmployersOut, who = profile()) =>
    ranked(pool, who, ['greenhouse', 'lever'], NOW, recent);

  it('go after others of the same level, whatever their pay, sponsor and date', () => {
    const who = profile({
      search: search({ minSalary: { amount: 150_000, currency: 'USD', period: 'year' } }),
    });
    const again = job('again', {
      salary: pay(200_000, 250_000),
      sponsor: H1B,
      postedAt: '2026-12-19',
    });
    const other = job('other', {
      boardKey: 'greenhouse:beta',
      dupKey: 'beta|x|y',
      postedAt: '2026-11-25',
    });
    expect(rank([again, other], lately(), who)).toEqual(['again', 'other']);
    expect(rank([again, other], lately(again.employers), who)).toEqual(['other', 'again']);
  });

  it('but before a job of another level', () => {
    const who = profile({ roles: [role({ title: 'Senior Backend Engineer' })] });
    const again = job('again', { title: 'Senior Backend Engineer' });
    const other = job('other', {
      boardKey: 'greenhouse:beta',
      dupKey: 'beta|x|y',
      title: 'Staff Backend Engineer',
    });
    expect(rank([other, again], lately(again.employers), who)).toEqual(['again', 'other']);
  });

  it('are still given when nothing else fits', () => {
    const again = job('again');
    expect(rank([again], lately(again.employers))).toEqual(['again']);
  });

  it('are known on another board, by name or by record', () => {
    const other = job('other', {
      boardKey: 'greenhouse:beta',
      dupKey: 'beta|x|y',
      postedAt: '2026-11-25',
    });
    const board2 = job('board2', { boardKey: 'lever:acmehq', source: { adapter: 'lever' } });
    expect(rank([board2, other], lately(employerNames('greenhouse:acme', 'Acme Inc')))).toEqual([
      'other',
      'board2',
    ]);
    const brand = job('brand', {
      boardKey: 'lever:x',
      dupKey: 'rocket|x|y',
      source: { adapter: 'lever' },
      sponsor: { ...H1B, approvals: 1 },
    });
    expect(rank([brand, other], lately(employerNames('greenhouse:acme', 'Acme', H1B)))).toEqual([
      'other',
      'brand',
    ]);
  });
});

describe('how sure a sponsor is (#551)', () => {
  const record = (approvals?: number) => {
    const { approvals: _nine, ...rest } = H1B;
    return approvals === undefined ? rest : { ...rest, approvals };
  };
  it('ranks an offer, a UK entry and 5 petitions alike, then fewer or no count, then none', () => {
    const pool = [
      job('none', { postedAt: '2026-12-19' }),
      job('one', { sponsor: record(1), postedAt: '2026-12-18' }),
      job('no-count', { sponsor: record(), postedAt: '2026-12-17' }),
      job('four', { sponsor: record(4), postedAt: '2026-12-16' }),
      job('five', { sponsor: record(5), postedAt: '2026-12-15' }),
      job('uk', {
        sponsor: { source: 'uk_sponsor_register', matchedName: 'ACME LTD', asOf: '2026-11-01' },
        postedAt: '2026-12-14',
      }),
      job('text', {
        facets: { sponsorship: 'offered' },
        sponsor: record(1),
        postedAt: '2026-12-13',
      }),
    ];
    expect(ranked(pool)).toEqual(['five', 'uk', 'text', 'one', 'no-count', 'four', 'none']);
  });

  it('a record of one petition is still a known sponsor for a person who wants only those', () => {
    const who = profile({ search: search({ sponsorsOnly: true }) });
    expect(ranked([job('one', { sponsor: record(1) }), job('none')], who)).toEqual(['one']);
  });
});
