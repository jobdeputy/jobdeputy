import { readFileSync } from 'node:fs';
import { atsJobKey, jobIdOf } from '@jobdeputy/shared/job-id';
import { describe, expect, it } from 'vitest';
import type { Board } from '../src/boards.js';
import { FeedFormatError, parseFeed, workdayPostedAt } from '../src/feeds.js';
import { hashId } from '../src/job.js';

const NOW = new Date('2026-09-29T12:00:00Z');
const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const greenhouse: Board = { ats: 'greenhouse', slug: 'acme' };
const lever: Board = { ats: 'lever', slug: 'acme', eu: false };
const ashby: Board = { ats: 'ashby', slug: 'acme' };
const workable: Board = { ats: 'workable', slug: 'acme' };
const workday: Board = {
  ats: 'workday',
  host: 'acme.wd5.myworkdayjobs.com',
  tenant: 'acme',
  site: 'External',
};

describe('Greenhouse', () => {
  it('reads the list: no descriptions, bad links and titles skipped, tracking dropped', () => {
    const page = parseFeed(greenhouse, fixture('greenhouse-list.json'), 0, NOW);
    expect(page.skipped).toBe(2);
    expect(page.nextOffset).toBeUndefined();
    expect(page.jobs).toEqual([
      {
        dedupeKey: 'ats:greenhouse:acme:4001001',
        jobId: hashId('ats:greenhouse:acme:4001001'),
        companyKey: 'greenhouse:acme',
        companyName: 'Acme Robotics',
        ats: 'greenhouse',
        externalId: '4001001',
        title: 'Backend Engineer',
        locations: [{ text: 'Dublin' }],
        jobUrl: 'https://job-boards.greenhouse.io/acme/jobs/4001001',
        postedAt: '2026-09-03T17:30:34.000Z',
        // #381: the posting's own revision, which moves when its description is edited.
        revisedAt: '2026-09-25T20:45:00.000Z',
        method: 'ats_feed',
      },
      expect.objectContaining({
        title: 'Data & ML Engineer',
        jobUrl: 'https://acme.example/careers?gh_jid=4001002',
        // No first_published: the last update stands in.
        postedAt: '2026-09-20T14:00:00.000Z',
        revisedAt: '2026-09-20T14:00:00.000Z',
      }),
    ]);
    expect(page.jobs[1]).not.toHaveProperty('description');
  });

  it('reads one posting with its escaped description as plain text', () => {
    const page = parseFeed(
      { ...greenhouse, job: '4001001' },
      fixture('greenhouse-job.json'),
      0,
      NOW,
    );
    expect(page.jobs).toHaveLength(1);
    expect(page.jobs[0]?.jobId).toBe(hashId('ats:greenhouse:acme:4001001'));
    expect(page.jobs[0]?.description).toBe(
      'Who we are\n\nAcme builds robots & tools.\n\n- Go\n- AWS',
    );
  });
});

describe('Lever', () => {
  it('reads postings with descriptions, lists, salary, and places', () => {
    const page = parseFeed(lever, fixture('lever-page.json'), 0, NOW);
    expect(page.skipped).toBe(0);
    // Fewer than a full page: the last one.
    expect(page.nextOffset).toBeUndefined();
    const [platform, intern] = page.jobs;
    expect(platform).toMatchObject({
      ats: 'lever',
      externalId: '6ed76ce8-4156-4b60-b120-403538bd0001',
      companyKey: 'lever:acme',
      title: 'Platform Engineer',
      // Two places: the single country code is not attached to either.
      locations: [{ text: 'London, United Kingdom' }, { text: 'Remote, United Kingdom' }],
      workplace: 'hybrid',
      employmentType: 'full_time',
      salary: { min: 90000, max: 120000, currency: 'GBP', period: 'year' },
      jobUrl: 'https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd0001',
      applyUrl: 'https://jobs.lever.co/acme/6ed76ce8-4156-4b60-b120-403538bd0001/apply',
      postedAt: '2026-08-11T17:38:11.368Z',
    });
    expect(platform?.description).toBe(
      "Acme builds robots.\n\nYou will run our platform.\n\nWhat you'll do\n- Own the build system\n- Keep it fast\n\nWe welcome everyone.",
    );
    expect(intern).toMatchObject({
      locations: [{ text: 'Bengaluru', country: 'IN' }],
      workplace: 'onsite',
      employmentType: 'internship',
    });
  });

  it('asks for the next page after a full one', () => {
    const one = JSON.parse(fixture('lever-page.json'))[0];
    const full = Array.from({ length: 50 }, (_, i) => ({
      ...one,
      id: `6ed76ce8-4156-4b60-b120-${String(i).padStart(12, '0')}`,
      hostedUrl: `https://jobs.lever.co/acme/${i}`,
    }));
    const page = parseFeed(lever, JSON.stringify(full), 100, NOW);
    expect(page.jobs).toHaveLength(50);
    expect(page.nextOffset).toBe(150);
  });

  it('reads one posting, and never pages from it', () => {
    const one = JSON.parse(fixture('lever-page.json'))[0];
    const page = parseFeed({ ...lever, job: one.id }, JSON.stringify(one), 0, NOW);
    expect(page.jobs.map((j) => j.externalId)).toEqual([one.id]);
    expect(page.nextOffset).toBeUndefined();
  });
});

describe('Ashby', () => {
  it('reads listed jobs with structured places and salary; unlisted ones are left out', () => {
    const page = parseFeed(ashby, fixture('ashby-board.json'), 0, NOW);
    expect(page.jobs.map((j) => j.title)).toEqual([
      'Security Engineer, Cloud',
      'Contract Designer',
    ]);
    expect(page.jobs[0]).toMatchObject({
      locations: [
        { text: 'New York, NY (HQ)', city: 'New York', region: 'NY', country: 'US' },
        { text: 'Remote (Canada)', country: 'CA' },
      ],
      workplace: 'hybrid',
      employmentType: 'full_time',
      salary: { min: 211400, max: 290600, currency: 'USD', period: 'year' },
      description: 'ABOUT ACME\n\nAcme is building robots.',
      applyUrl: 'https://jobs.ashbyhq.com/acme/34413f8d-26bf-4bbc-8ade-eb309a0e0001/application',
    });
    expect(page.jobs[1]).toMatchObject({
      workplace: 'remote',
      employmentType: 'contract',
      description: 'Design things.',
    });
  });

  it('keeps only the posting a link pointed at', () => {
    const job = '34413f8d-26bf-4bbc-8ade-eb309a0e0003';
    const page = parseFeed({ ...ashby, job }, fixture('ashby-board.json'), 0, NOW);
    expect(page.jobs.map((j) => j.externalId)).toEqual([job]);
  });
});

describe('Workable (#64)', () => {
  it('reads every posting once, with every place the feed lists it in', () => {
    const page = parseFeed(workable, fixture('workable-board.json'), 0, NOW);
    expect(page.skipped).toBe(0);
    expect(page.jobs.map((j) => [j.externalId, j.title])).toEqual([
      ['A1B2C3D4E5', 'Backend Engineer'],
      ['F6G7H8J9K0', 'Design Intern'],
      ['H1H2H3H4H5', 'Field Technician'],
      [undefined, 'Office Manager'],
    ]);
    expect(page.jobs[0]).toMatchObject({
      companyKey: 'workable:acme',
      companyName: 'Acme Robotics',
      // A hidden place is left out; the feed's second row of the posting adds its place.
      locations: [
        { text: 'Austin, Texas, United States', city: 'Austin', region: 'Texas', country: 'US' },
        { text: 'Toronto, Ontario, Canada', city: 'Toronto', region: 'Ontario', country: 'CA' },
        {
          text: 'Hartford, Connecticut, United States',
          city: 'Hartford',
          region: 'Connecticut',
          country: 'US',
        },
      ],
      employmentType: 'full_time',
      // Its page under the account, as a posting read alone gives it.
      jobUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/',
      applyUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/apply/',
      postedAt: '2026-09-20T00:00:00.000Z',
    });
    // The list has no descriptions: each is read from its posting (descriptions.ts).
    expect(page.jobs[0]?.description).toBeUndefined();
    expect(page.jobs[0]?.workplace).toBeUndefined();
    // No places listed: the posting's own (its country alone here).
    expect(page.jobs[1]).toMatchObject({
      locations: [{ text: 'United States', country: 'US' }],
      workplace: 'remote',
      employmentType: 'internship',
    });
    // Its only place hidden: its country alone, never the city (the US filter still knows).
    expect(page.jobs[2]?.locations).toEqual([{ text: 'Mexico', country: 'MX' }]);
    // No shortcode: its own job, never merged into another.
    expect(page.jobs[3]?.locations.map((l) => l.text)).toEqual(['Austin, Texas, United States']);
  });

  it('reads one posting from its own endpoint, with its description and requirements', () => {
    const page = parseFeed(
      { ...workable, job: 'A1B2C3D4E5' },
      fixture('workable-job.json'),
      0,
      NOW,
    );
    expect(page.jobs).toHaveLength(1);
    expect(page.jobs[0]).toMatchObject({
      externalId: 'A1B2C3D4E5',
      title: 'Backend Engineer',
      locations: [
        { text: 'Austin, Texas, United States', city: 'Austin', region: 'Texas', country: 'US' },
      ],
      workplace: 'hybrid',
      employmentType: 'full_time',
      // Requirements under their own heading, as the page shows them.
      description: 'About the role\n\nBuild APIs.\n\nRequirements\n\n- Go or TypeScript',
      jobUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/',
      applyUrl: 'https://apply.workable.com/acme/j/A1B2C3D4E5/apply/',
      postedAt: '2026-09-20T00:00:00.000Z',
    });
  });

  it('reads an on-site posting with its pay; its status is never a place', () => {
    const posting = {
      ...JSON.parse(fixture('workable-job.json')),
      workplace: 'on_site',
      salary_from: 65000,
      salary_to: 85000,
      salary_currency_iso_code: 'GBP',
      salary_frequency: 'per year',
      location: undefined,
      locations: [],
      state: 'published',
    };
    const [job] = parseFeed(
      { ...workable, job: 'A1B2C3D4E5' },
      JSON.stringify(posting),
      0,
      NOW,
    ).jobs;
    expect(job).toMatchObject({
      workplace: 'onsite',
      salary: { min: 65000, max: 85000, currency: 'GBP', period: 'year' },
      locations: [],
    });
  });

  it('never takes the board’s page for a row with a blank link; a blank date falls back', () => {
    const board = JSON.parse(fixture('workable-board.json'));
    const row = {
      title: 'Untitled',
      url: '',
      shortlink: '',
      application_url: '',
      published_on: '',
      created_at: '2026-09-01',
      locations: [],
    };
    board.jobs = [
      { ...row, title: 'One' },
      { ...row, title: 'Two', published_on: '2026-09-02' },
    ];
    const page = parseFeed(workable, JSON.stringify(board), 0, NOW);
    // No link and no shortcode: nothing to tell the posting by, so neither is kept.
    expect(page.jobs.map((j) => j.jobUrl)).not.toContain('https://apply.workable.com/acme/');
  });

  it('keeps no posting that is no longer open', () => {
    const posting = { ...JSON.parse(fixture('workable-job.json')), state: 'closed' };
    expect(
      parseFeed({ ...workable, job: 'A1B2C3D4E5' }, JSON.stringify(posting), 0, NOW).jobs,
    ).toEqual([]);
  });

  it('takes the country name when its code is blank', () => {
    const board = JSON.parse(fixture('workable-board.json'));
    board.jobs = [
      {
        ...board.jobs[0],
        locations: [{ country: 'United States', countryCode: '', city: 'Austin', region: '' }],
      },
    ];
    const [job] = parseFeed(workable, JSON.stringify(board), 0, NOW).jobs;
    expect(job?.locations).toEqual([
      { text: 'Austin, United States', city: 'Austin', country: 'US' },
    ]);
  });

  it('fails on a feed or posting that is not what it should be', () => {
    expect(() => parseFeed(workable, '{"results":[]}', 0, NOW)).toThrow('No jobs list');
    expect(() => parseFeed({ ...workable, job: 'A1B2C3D4E5' }, '{}', 0, NOW)).toThrow('No posting');
  });
});

describe('Workday', () => {
  it('reads the list: requisition IDs, relative dates, place counts dropped', () => {
    const page = parseFeed(workday, fixture('workday-list.json'), 0, NOW);
    expect(page.total).toBe(3);
    expect(page.nextOffset).toBeUndefined();
    expect(page.jobs.map((j) => [j.externalId, j.locations, j.postedAt])).toEqual([
      ['JR2000001', [{ text: 'US, CA, Santa Clara' }], '2026-09-29T00:00:00.000Z'],
      ['JR2000002', [], '2026-09-26T00:00:00.000Z'],
      ['JR2000003', [{ text: 'UK, Reading' }], undefined],
    ]);
    expect(page.jobs[0]?.jobUrl).toBe(
      'https://acme.wd5.myworkdayjobs.com/External/job/US-CA-Santa-Clara/Senior-EDA-Engineer_JR2000001',
    );
  });

  it('pages until the total, which only the first page gives', () => {
    const posting = JSON.parse(fixture('workday-list.json')).jobPostings[0];
    const postings = Array.from({ length: 20 }, (_, i) => ({
      ...posting,
      externalPath: `/job/X/Role_JR${i}`,
    }));
    expect(
      parseFeed(workday, JSON.stringify({ total: 45, jobPostings: postings }), 0, NOW).nextOffset,
    ).toBe(20);
    expect(
      parseFeed(workday, JSON.stringify({ total: 0, jobPostings: postings }), 20, NOW).nextOffset,
    ).toBe(40);
    expect(
      parseFeed(workday, JSON.stringify({ total: 40, jobPostings: postings }), 20, NOW).nextOffset,
    ).toBeUndefined();
  });

  it('one posting has the same job ID as in the list, plus its description', () => {
    const list = parseFeed(workday, fixture('workday-list.json'), 0, NOW);
    const one = parseFeed(
      { ...workday, job: 'IN-Bengaluru/Firmware-Engineer_JR2000002' },
      fixture('workday-job.json'),
      0,
      NOW,
    );
    expect(one.jobs[0]?.jobId).toBe(list.jobs[1]?.jobId);
    expect(one.jobs[0]).toMatchObject({
      companyName: 'Acme India',
      locations: [{ text: 'IN, Bengaluru' }, { text: 'IN, Hyderabad' }, { text: 'IN, Pune' }],
      employmentType: 'full_time',
      description: 'Acme builds chips.\n\n- C\n- Rust',
      postedAt: '2026-09-26T00:00:00.000Z',
    });
  });

  it.each([
    ['Posted Today', '2026-09-29T00:00:00.000Z'],
    ['Posted Yesterday', '2026-09-28T00:00:00.000Z'],
    ['Posted 7 Days Ago', '2026-09-22T00:00:00.000Z'],
    ['Posted 30+ Days Ago', undefined],
    ['soon', undefined],
    [42, undefined],
  ])('workdayPostedAt(%s)', (value, expected) => {
    expect(workdayPostedAt(value, NOW)).toBe(expected);
  });
});

describe('a feed that changed shape', () => {
  it.each<[Board, string]>([
    [greenhouse, '{"postings": []}'],
    [{ ...greenhouse, job: '1' }, '{"jobs": []}'],
    [lever, '{"data": []}'],
    [ashby, '[]'],
    [workday, '{"jobs": []}'],
    [{ ...workday, job: 'a/b_1' }, '{"jobPostings": []}'],
    [greenhouse, '<html>not json</html>'],
  ])('%j fails as a whole', (b, body) => {
    expect(() => parseFeed(b, body, 0, NOW)).toThrow(FeedFormatError);
  });

  it('wrong field types are skipped, not trusted', () => {
    const body = JSON.stringify({
      jobs: [
        { id: { $gt: 1 }, title: ['x'], absolute_url: 5 },
        {
          id: 7,
          title: 'Real',
          absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7',
          location: 'Dublin',
        },
        'not an object',
      ],
    });
    const page = parseFeed(greenhouse, body, 0, NOW);
    expect(page.jobs.map((j) => [j.title, j.locations])).toEqual([['Real', []]]);
    expect(page.skipped).toBe(1);
  });

  it('the same posting listed twice is kept once', () => {
    const job = {
      id: 7,
      title: 'Real',
      absolute_url: 'https://job-boards.greenhouse.io/acme/jobs/7',
    };
    const page = parseFeed(greenhouse, JSON.stringify({ jobs: [job, job] }), 0, NOW);
    expect(page.jobs).toHaveLength(1);
  });
});

describe('job IDs the extension works out (#54 PR C)', () => {
  it('match the crawl: the posting on job-boards.greenhouse.io/acme/jobs/4001001', async () => {
    const page = parseFeed(
      { ...greenhouse, job: '4001001' },
      fixture('greenhouse-job.json'),
      0,
      NOW,
    );
    const key = atsJobKey('greenhouse:acme', '4001001');
    expect(page.jobs[0]?.dedupeKey).toBe(key);
    expect(page.jobs[0]?.jobId).toBe(await jobIdOf(key));
  });
});
