import { describe, expect, it } from 'vitest';
import {
  amazonFilters,
  BRIDGE_KEYWORDS_MAX,
  BRIDGE_LOCATION_MAX,
  BRIDGE_SITES,
  BRIDGE_SOURCES_ON,
  type BridgeJob,
  type BridgeSite,
  bridgeFilters,
  bridgesFor,
  bridgeText,
  EMPLOYER_BRIDGES_MAX,
  employerBridgesFor,
  heldEmployersOf,
  largeEmployerBridges,
  managesPeople,
  searchesIn,
  tenantName,
  usStateName,
  WORKDAY_BRIDGE,
  type WorkdayBoard,
  workdayBoardOf,
  workdayBoardsFrom,
  workdayCompanyName,
  workdaySearchUrl,
} from '../src/bridges.js';
import { EMPLOYER_SITES } from '../src/employer-sites.js';
import { WORKDAY_EMPLOYERS } from '../src/workday-employers.js';

const amazon = BRIDGE_SITES.find((site) => site.id === 'amazon') as BridgeSite;
const SEATTLE = { city: 'Seattle', region: 'WA', country: 'US' };

/** The `filters` parameter of an atoz.amazon link, read back. */
function filtersOf(url: string): unknown {
  const raw = new URL(url).searchParams.get('filters');
  return raw === null ? undefined : JSON.parse(raw);
}

describe('the bridge sites (#498)', () => {
  it('holds Amazon first, on atoz.amazon, checked by the maintainer by hand', () => {
    expect(BRIDGE_SITES.map((site) => site.id)).toEqual([
      'amazon',
      'google',
      'apple',
      'microsoft',
      'meta',
      'tesla',
      'cognizant',
      'infosys',
    ]);
    expect(amazon).toMatchObject({ name: 'Amazon', host: 'atoz.amazon', checkedBy: 'maintainer' });
    expect(amazon.notes).toContain('#504');
    // Checked by hand by the maintainer (#498).
    expect(amazon.checkedOn).toBe('2026-12-12');
    for (const site of BRIDGE_SITES) expect(site.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const site of BRIDGE_SITES) {
      expect(site.host).toMatch(/^[a-z0-9.-]+$/);
      expect(new URL(site.url({})).host).toBe(site.host);
      expect(new URL(site.url({ keywords: 'x', place: SEATTLE })).protocol).toBe('https:');
      if (site.fallback) expect(new URL(site.fallback.url({})).host).toBe(site.fallback.host);
    }
  });

  it('builds the maintainer’s sample exactly', () => {
    const url = amazon.url({
      keywords: 'software engineer',
      place: SEATTLE,
      yearsExperience: 5,
      fullTime: true,
      manager: false,
    });
    expect(url).toBe(
      'https://atoz.amazon/en-us/jobs/search?q=software%20engineer&filters=%5B%7B%22filterName%22%3A%22isManager%22%2C%22filterValues%22%3A%5B%220%22%5D%7D%2C%7B%22filterName%22%3A%22state%22%2C%22filterValues%22%3A%5B%22Washington%22%5D%7D%2C%7B%22filterName%22%3A%22city%22%2C%22filterValues%22%3A%5B%22Seattle%22%5D%7D%2C%7B%22filterName%22%3A%22scheduleTypeGroup%22%2C%22filterValues%22%3A%5B%22Full%20Time%22%5D%7D%2C%7B%22filterName%22%3A%22industryExperience%22%2C%22filterValues%22%3A%5B%22four_to_six_years%22%5D%7D%5D',
    );
    // The filters are JSON.stringify, then encodeURIComponent.
    expect(filtersOf(url)).toEqual([
      { filterName: 'isManager', filterValues: ['0'] },
      { filterName: 'state', filterValues: ['Washington'] },
      { filterName: 'city', filterValues: ['Seattle'] },
      { filterName: 'scheduleTypeGroup', filterValues: ['Full Time'] },
      { filterName: 'industryExperience', filterValues: ['four_to_six_years'] },
    ]);
  });

  it('keeps characters with a meaning in a URL inside their parameter', () => {
    const url = new URL(
      amazon.url({ keywords: 'C++ & C# dev?=#/', place: { city: 'A&B "x"', country: 'US' } }),
    );
    expect([...url.searchParams.keys()]).toEqual(['q', 'filters']);
    expect(url.searchParams.get('q')).toBe('C++ & C# dev?=#/');
    expect(filtersOf(url.href)).toEqual([{ filterName: 'city', filterValues: ['A&B "x"'] }]);
    expect(url.hash).toBe('');
  });

  it('opens the plain search page with no keywords, and leaves out `filters` when none apply', () => {
    expect(amazon.url({})).toBe('https://atoz.amazon/en-us/jobs/search');
    expect(amazon.url({ keywords: '  ', place: SEATTLE, fullTime: true })).toBe(
      'https://atoz.amazon/en-us/jobs/search',
    );
    expect(amazon.url({ keywords: 'nurse' })).toBe('https://atoz.amazon/en-us/jobs/search?q=nurse');
    // No remote filter: Amazon's search has none we know.
    expect(amazon.url({ keywords: 'nurse', remote: true })).toBe(
      'https://atoz.amazon/en-us/jobs/search?q=nurse',
    );
  });

  it('caps long input at a word, and flattens control characters', () => {
    const long = `${'word '.repeat(60)}end`;
    const url = amazon.url({ keywords: long, place: { city: long, country: 'US' } });
    const q = new URL(url).searchParams.get('q') ?? '';
    expect(q.length).toBeLessThanOrEqual(BRIDGE_KEYWORDS_MAX);
    expect(q.endsWith('word')).toBe(true);
    const [city] = filtersOf(url) as { filterValues: string[] }[];
    expect(city?.filterValues[0]?.length).toBeLessThanOrEqual(BRIDGE_LOCATION_MAX);
    expect(bridgeText('data\n\tengineer​ ', 100)).toBe('data engineer');
    expect(bridgeText(undefined, 10)).toBe('');
    expect(bridgeText('x'.repeat(500), BRIDGE_KEYWORDS_MAX)).toHaveLength(BRIDGE_KEYWORDS_MAX);
  });

  it('keeps amazon.jobs as an unshown fallback', () => {
    expect(amazon.fallback?.host).toBe('www.amazon.jobs');
    expect(amazon.fallback?.url({ keywords: 'software engineer', place: SEATTLE })).toBe(
      'https://www.amazon.jobs/en/search?base_query=software%20engineer&loc_query=Seattle%2C%20WA',
    );
    expect(amazon.fallback?.url({})).toBe('https://www.amazon.jobs/en/search');
  });
});

describe('Amazon’s filters, each from the person’s own (#498)', () => {
  const names = (filters: Parameters<typeof amazonFilters>[0]) =>
    amazonFilters(filters).map((f) => `${f.filterName}=${f.filterValues.join('|')}`);

  it('city and state from the place, the US state written out in full', () => {
    expect(names({ place: SEATTLE })).toEqual(['state=Washington', 'city=Seattle']);
    expect(names({ place: { city: 'Austin', region: 'texas', country: 'US' } })).toEqual([
      'state=Texas',
      'city=Austin',
    ]);
    expect(names({ place: { region: 'N.Y.', country: 'US' } })).toEqual([]);
    expect(names({ place: { region: 'NY.', country: 'US' } })).toEqual(['state=New York']);
  });

  it('leaves the state out when it can’t be read cleanly, or outside the US', () => {
    expect(names({ place: { city: 'Seattle', region: 'Wash', country: 'US' } })).toEqual([
      'city=Seattle',
    ]);
    expect(names({ place: { city: 'Leeds', region: 'West Yorkshire', country: 'GB' } })).toEqual([
      'city=Leeds',
    ]);
    expect(names({ place: { city: 'Pune', region: 'MH', country: 'IN' } })).toEqual(['city=Pune']);
    expect(names({})).toEqual([]);
  });

  it('industryExperience only for 4 to 6 years, the one band seen in real links', () => {
    for (const years of [4, 5, 6]) {
      expect(names({ yearsExperience: years })).toEqual(['industryExperience=four_to_six_years']);
    }
    for (const years of [0, 1, 3, 7, 10, 30]) expect(names({ yearsExperience: years })).toEqual([]);
  });

  it('isManager 1 or 0 only when known', () => {
    expect(names({ manager: true })).toEqual(['isManager=1']);
    expect(names({ manager: false })).toEqual(['isManager=0']);
    expect(names({})).toEqual([]);
  });

  it('scheduleTypeGroup Full Time only for full time', () => {
    expect(names({ fullTime: true })).toEqual(['scheduleTypeGroup=Full Time']);
    expect(names({ fullTime: false })).toEqual([]);
  });

  it('never an opaque ID, a hire type, a business or a function category', () => {
    const all = amazonFilters({
      place: SEATTLE,
      yearsExperience: 5,
      manager: true,
      fullTime: true,
    }).map((f) => f.filterName);
    expect(all).toEqual(['isManager', 'state', 'city', 'scheduleTypeGroup', 'industryExperience']);
  });

  it('usStateName reads codes and names, and nothing else', () => {
    expect(usStateName('wa')).toBe('Washington');
    expect(usStateName('District of Columbia')).toBe('District of Columbia');
    expect(usStateName('Washington DC')).toBeUndefined();
    expect(usStateName(undefined)).toBeUndefined();
  });
});

describe('managesPeople (#498)', () => {
  it.each([
    [{ title: 'Software engineer' }, false],
    [{ title: 'Data analyst', seniority: ['senior'] }, false],
    [{ title: 'Director of engineering' }, true],
    [{ title: 'Engineering manager' }, true],
    [{ title: 'VP, Product' }, true],
    [{ title: 'Operations manager', seniority: ['manager'] }, true],
    // A seniority alone, with a title that doesn't say so either way, is not enough.
    [{ title: 'Operations', seniority: ['manager'] }, undefined],
    [{ title: 'Product manager' }, undefined],
    [{ title: 'Tech lead' }, undefined],
    [{ title: 'Principal engineer' }, undefined],
    [{ title: 'Software engineer', seniority: ['manager'] }, undefined],
    [{ title: 'Engineering manager', seniority: ['senior'] }, undefined],
    [{ title: 'Operations', seniority: ['senior', 'manager'] }, undefined],
    [{}, undefined],
  ])('%o is %s', (role, expected) => {
    expect(managesPeople(role)).toBe(expected);
  });
});

describe('the large employers’ own searches (#636)', () => {
  const urls = (filters: Parameters<BridgeSite['url']>[0]) =>
    Object.fromEntries(BRIDGE_SITES.slice(1).map((site) => [site.id, site.url(filters)]));

  it('builds the links the maintainer opened by hand', () => {
    expect(urls({ keywords: 'software engineer', place: SEATTLE, yearsExperience: 5 })).toEqual({
      google:
        'https://www.google.com/about/careers/applications/jobs/results/?q=software%20engineer&location=United%20States',
      apple:
        'https://jobs.apple.com/en-us/search?search=software%20engineer&location=united-states-USA',
      microsoft:
        'https://apply.careers.microsoft.com/careers?query=software%20engineer&location=United%20States',
      meta: 'https://www.metacareers.com/jobsearch/?q=software%20engineer',
      tesla: 'https://www.tesla.com/careers/search/?query=software%20engineer&site=US',
      cognizant: 'https://careers.cognizant.com/us-en/jobs/?keyword=software%20engineer',
      infosys: 'https://career.infosys.com/joblist',
    });
  });

  it('keep the country with no keywords, and a keyword’s signs inside its parameter', () => {
    expect(urls({})).toMatchObject({
      tesla: 'https://www.tesla.com/careers/search/?site=US',
      meta: 'https://www.metacareers.com/jobsearch/',
    });
    const google = new URL(urls({ keywords: 'C++ & C#' }).google ?? '');
    expect(google.searchParams.get('q')).toBe('C++ & C#');
    expect([...google.searchParams.keys()]).toEqual(['q', 'location']);
  });

  it('show in the US only, whatever adapters are on, and none leaves IBM’s broken link', () => {
    const sites = (country: string) =>
      bridgesFor({ country, keywords: 'x' }, { adaptersOn: ['workday'] }).map((l) => l.site);
    expect(sites('US')).toEqual([
      'Amazon',
      'Google',
      'Apple',
      'Microsoft',
      'Meta',
      'Tesla',
      'Cognizant',
      'Infosys',
    ]);
    expect(sites('GB')).toEqual(['Amazon']);
    expect(sites('IN')).toEqual(['Amazon']);
  });
});

describe('bridgesFor (#498)', () => {
  const person = { country: 'US', keywords: 'software engineer', place: SEATTLE };

  it('gives a link per site serving the person’s country', () => {
    const [link] = bridgesFor(person);
    expect(link).toMatchObject({ site: 'Amazon', host: 'atoz.amazon' });
    expect(
      link?.url.startsWith('https://atoz.amazon/en-us/jobs/search?q=software%20engineer&'),
    ).toBe(true);
    expect(bridgesFor({ ...person, country: 'FR' })).toEqual([]);
    expect(bridgesFor({ keywords: 'x' })).toEqual([]);
  });

  it('matches a site by field: every field, or the person’s own', () => {
    const itOnly: BridgeSite = { ...amazon, id: 'it-only', fields: ['it'] };
    const sites = [amazon, itOnly];
    expect(bridgesFor(person, { sites })).toHaveLength(1);
    expect(bridgesFor({ ...person, field: 'it' }, { sites })).toHaveLength(2);
  });

  it('drops a site whose catalog source is switched on', () => {
    expect(BRIDGE_SOURCES_ON).toEqual([]);
    const all = bridgesFor(person);
    expect(bridgesFor(person, { sourcesOn: ['amazon'] })).toEqual(all.slice(1));
    expect(bridgesFor(person, { sourcesOn: ['greenhouse'] })).toEqual(all);
  });
});

describe('bridgeFilters (#498)', () => {
  it('takes the top active role, the first search place, experience and full time', () => {
    expect(
      bridgeFilters({
        profile: {
          location: { city: 'Austin', region: 'TX', country: 'US' },
          yearsExperience: 5,
        },
        search: {
          locations: [SEATTLE],
          workplace: [],
          employmentTypes: ['full_time'],
        },
        roles: [
          { title: 'Data analyst', priority: 50 },
          { title: 'Software engineer', priority: 80 },
          { title: 'Staff engineer', priority: 90, active: false },
          { title: 'Backend engineer', priority: 80 },
        ],
      }),
    ).toEqual({
      keywords: 'Software engineer',
      place: SEATTLE,
      yearsExperience: 5,
      manager: false,
      fullTime: true,
      country: 'US',
    });
  });

  it('full time only when it is the only kind of work chosen', () => {
    const of = (employmentTypes: string[]) =>
      bridgeFilters({ search: { employmentTypes } }).fullTime;
    expect(of(['full_time'])).toBe(true);
    expect(of(['full_time', 'contract'])).toBeUndefined();
    expect(of([])).toBeUndefined();
  });

  it('leaves out an unclear manager, and experience that isn’t a whole number', () => {
    expect(bridgeFilters({ roles: [{ title: 'Product manager' }] })).toEqual({
      keywords: 'Product manager',
    });
    expect(bridgeFilters({ profile: { yearsExperience: 4.5 } })).toEqual({});
    expect(bridgeFilters({ profile: { yearsExperience: '5' } })).toEqual({});
  });

  it('falls back to the person’s own place, but not for a remote-only search', () => {
    const profile = { location: { city: 'Austin', region: 'TX', country: 'US' } };
    expect(bridgeFilters({ profile })).toEqual({
      place: { city: 'Austin', region: 'TX', country: 'US' },
      country: 'US',
    });
    expect(bridgeFilters({ profile, search: { workplace: ['remote'] } })).toEqual({
      remote: true,
      country: 'US',
    });
  });

  it('reads nothing from nothing, and never a bad country', () => {
    expect(bridgeFilters({})).toEqual({});
    expect(bridgeFilters({ profile: { location: { country: 'usa' } } })).toEqual({});
    expect(bridgeFilters({ search: { locations: [{ country: 'GB' }] } })).toEqual({
      country: 'GB',
    });
  });

  it('puts no other detail in the URL (name, email, postcode, role words)', () => {
    const filters = bridgeFilters({
      profile: {
        firstName: 'Test',
        email: 'someone@example.com',
        location: { city: 'Austin', region: 'TX', country: 'US', postalCode: '73301' },
      },
      roles: [{ title: 'Nurse', mustHave: ['ICU'], exclude: ['night'] }],
    });
    const [link] = bridgesFor(filters);
    for (const leak of ['Test', 'someone', '73301', 'ICU', 'night']) {
      expect(decodeURIComponent(link?.url ?? '')).not.toContain(leak);
    }
  });
});

describe('Workday employer links (#498 part 2)', () => {
  const NVIDIA =
    'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA/Engineer_JR1';
  const job = (over: Partial<BridgeJob>): BridgeJob => ({
    firstSeenAt: '2026-12-01T00:00:00.000Z',
    ...over,
  });

  it('builds the maintainer’s checked link exactly', () => {
    const board = workdayBoardOf(NVIDIA);
    expect(board).toEqual({
      host: 'nvidia.wd5.myworkdayjobs.com',
      tenant: 'nvidia',
      site: 'NVIDIAExternalCareerSite',
    });
    expect(workdaySearchUrl(board as WorkdayBoard, 'software engineer')).toBe(
      'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite?q=software%20engineer',
    );
    expect(WORKDAY_BRIDGE).toMatchObject({
      id: 'workday',
      name: 'Workday',
      checkedBy: 'maintainer',
      checkedOn: '2026-12-12',
      gate: { adapter: 'workday' },
    });
    expect(WORKDAY_BRIDGE.notes).toContain('#503');
  });

  it('reads both shapes, a locale left out, the site’s case kept', () => {
    expect(
      workdayBoardOf(
        'https://Acme.WD1.myworkdayjobs.com/en-US/AcmeCareers/job/Remote/Dev_R1/apply',
      ),
    ).toEqual({ host: 'acme.wd1.myworkdayjobs.com', tenant: 'acme', site: 'AcmeCareers' });
    const shared = workdayBoardOf(
      'https://wd3.myworkdaysite.com/fr-FR/recruiting/Contoso/ContosoJobs/job/Paris/Dev_R2',
    );
    expect(shared).toEqual({
      host: 'wd3.myworkdaysite.com',
      tenant: 'Contoso',
      site: 'ContosoJobs',
    });
    expect(workdaySearchUrl(shared as WorkdayBoard, 'C++ & data')).toBe(
      'https://wd3.myworkdaysite.com/recruiting/Contoso/ContosoJobs?q=C%2B%2B%20%26%20data',
    );
    // No keywords: the plain site.
    expect(workdaySearchUrl(shared as WorkdayBoard)).toBe(
      'https://wd3.myworkdaysite.com/recruiting/Contoso/ContosoJobs',
    );
    expect(workdaySearchUrl(shared as WorkdayBoard, '  ')).toBe(
      'https://wd3.myworkdaysite.com/recruiting/Contoso/ContosoJobs',
    );
  });

  it('ignores links that aren’t a Workday career site', () => {
    for (const link of [
      undefined,
      '',
      'not a link',
      'https://boards.greenhouse.io/acme/jobs/1',
      'https://acme.wd5.myworkdayjobs.com/',
      'https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/External/jobs',
      'https://wd3.myworkdaysite.com/recruiting/acme',
      'https://wd3.myworkdaysite.com/acme/External',
      'https://acme.wd5.myworkdayjobs.com.evil.example/External',
      'ftp://acme.wd5.myworkdayjobs.com/External',
    ]) {
      expect(workdayBoardOf(link), String(link)).toBeUndefined();
    }
    expect(
      workdayBoardsFrom([
        job({ jobUrl: 'https://boards.greenhouse.io/acme/jobs/1', companyName: 'Acme' }),
        job({ companyName: 'No link' }),
      ]),
    ).toEqual([]);
  });

  it('takes the apply link when the job’s own link isn’t Workday’s', () => {
    expect(
      workdayBoardsFrom([
        job({
          jobUrl: 'https://acme.example/careers/1',
          applyUrl: 'https://acme.wd5.myworkdayjobs.com/External/job/x/apply',
          companyName: 'Acme',
        }),
      ]).map((b) => b.site),
    ).toEqual(['External']);
  });

  it('gives each site once, on the lowercase host and site (and the tenant on the shared host)', () => {
    const boards = workdayBoardsFrom([
      job({ jobUrl: 'https://acme.wd5.myworkdayjobs.com/External/job/1', companyName: 'Acme' }),
      job({
        jobUrl: 'https://ACME.wd5.myworkdayjobs.com/en-US/external/job/2',
        companyName: 'Acme',
      }),
      // Another site of the same employer: its own link.
      job({ jobUrl: 'https://acme.wd5.myworkdayjobs.com/Interns', companyName: 'Acme' }),
      job({ jobUrl: 'https://wd3.myworkdaysite.com/recruiting/one/Jobs', companyName: 'One' }),
      job({
        jobUrl: 'https://wd3.myworkdaysite.com/recruiting/ONE/jobs/job/3',
        companyName: 'One',
      }),
      // The same site's name under another tenant on the shared host: its own link.
      job({ jobUrl: 'https://wd3.myworkdaysite.com/recruiting/two/Jobs', companyName: 'Two' }),
    ]);
    expect(boards.map((b) => `${b.host}/${b.tenant}/${b.site}`)).toEqual([
      'acme.wd5.myworkdayjobs.com/acme/External',
      'acme.wd5.myworkdayjobs.com/acme/Interns',
      'wd3.myworkdaysite.com/one/Jobs',
      'wd3.myworkdaysite.com/two/Jobs',
    ]);
  });

  it('puts applied first, then brought, then found, newest first in each; at most 5', () => {
    const at = (day: number) => `2026-12-${String(day).padStart(2, '0')}T00:00:00.000Z`;
    const site = (name: string) => `https://${name}.wd1.myworkdayjobs.com/Careers`;
    const boards = workdayBoardsFrom([
      job({ jobUrl: site('found-old'), firstSeenAt: at(1) }),
      job({ jobUrl: site('found-new'), firstSeenAt: at(9) }),
      job({ jobUrl: site('brought-old'), origin: 'pasted', firstSeenAt: at(2) }),
      job({ jobUrl: site('brought-new'), origin: 'agent', firstSeenAt: at(8) }),
      job({ jobUrl: site('applied-old'), status: 'applied', appliedAt: at(3), firstSeenAt: at(7) }),
      job({ jobUrl: site('applied-new'), status: 'interviewing', appliedAt: at(5) }),
    ]);
    expect(EMPLOYER_BRIDGES_MAX).toBe(5);
    expect(boards.map((b) => b.tenant)).toEqual([
      'applied-new',
      'applied-old',
      'brought-new',
      'brought-old',
      'found-new',
    ]);
  });

  it('names a Workday company key by its tenant, capitalised (#576)', () => {
    expect(workdayCompanyName('workday:cadence.wd1.myworkdayjobs.com/university_talent_ncg')).toBe(
      'Cadence',
    );
    // The shared host: the catalog's key, and the form with `recruiting/` as its links write it.
    expect(workdayCompanyName('workday:wd3.myworkdaysite.com/globex/jobs')).toBe('Globex');
    expect(workdayCompanyName('workday:wd3.myworkdaysite.com/recruiting/globex/jobs')).toBe(
      'Globex',
    );
    // The per-person key on the shared host names no tenant; other keys aren't Workday's.
    expect(workdayCompanyName('workday:wd3.myworkdaysite.com/jobs')).toBeUndefined();
    expect(workdayCompanyName('greenhouse:acme')).toBeUndefined();
    expect(workdayCompanyName('name:cadence.wd1.myworkdayjobs.com/site')).toBeUndefined();
    expect(workdayCompanyName('workday:example.com/site')).toBeUndefined();
    expect(tenantName('cadence')).toBe('Cadence');
    expect(tenantName('Contoso')).toBe('Contoso');
  });

  it('names each by its job’s company, else its tenant', () => {
    const boards = workdayBoardsFrom([
      job({ jobUrl: 'https://acme.wd5.myworkdayjobs.com/External', companyName: ' Acme\tCorp ' }),
      job({ jobUrl: 'https://wd3.myworkdaysite.com/recruiting/globex/Jobs' }),
      job({ jobUrl: 'https://initech.wd1.myworkdayjobs.com/Jobs', companyName: '   ' }),
    ]);
    expect(boards.map((b) => b.company)).toEqual(['Acme Corp', 'Globex', 'Initech']);
  });

  it('links each with the person’s keywords, hidden while the Workday adapter is on', () => {
    const jobs = [job({ jobUrl: NVIDIA, companyName: 'NVIDIA' })];
    expect(employerBridgesFor(jobs, { keywords: 'software engineer' })).toEqual([
      {
        site: 'Workday',
        company: 'NVIDIA',
        host: 'nvidia.wd5.myworkdayjobs.com',
        url: 'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite?q=software%20engineer',
      },
    ]);
    expect(employerBridgesFor(jobs, {}, { adaptersOn: ['greenhouse', 'workday'] })).toEqual([]);
    expect(employerBridgesFor(jobs, {}, { adaptersOn: ['greenhouse'] })).toHaveLength(1);
    expect(employerBridgesFor(jobs, {}, { sourcesOn: ['workday'] })).toEqual([]);
  });

  it('puts a link given first (a held paste), named by its tenant unless a job names it', () => {
    const jobs = [
      job({ jobUrl: 'https://acme.wd5.myworkdayjobs.com/External', companyName: 'Acme' }),
      job({ jobUrl: NVIDIA, companyName: 'NVIDIA' }),
    ];
    const given = 'https://globex.wd1.myworkdayjobs.com/en-US/GlobexJobs';
    expect(employerBridgesFor(jobs, {}, { first: given }).map((l) => l.company)).toEqual([
      'Globex',
      'Acme',
      'NVIDIA',
    ]);
    expect(
      employerBridgesFor(jobs, {}, { first: `${NVIDIA}/apply` }).map((l) => l.company),
    ).toEqual(['NVIDIA', 'Acme']);
    expect(employerBridgesFor([], {}, { first: 'https://example.com/jobs' })).toEqual([]);
  });

  it('adds the latest list’s held companies after the person’s own, five in all (#580)', () => {
    const at = (name: string) => ({
      name,
      url: `https://${name.toLowerCase()}.wd5.myworkdayjobs.com/Jobs`,
    });
    const jobs = [job({ jobUrl: at('acme').url, companyName: 'Acme' })];
    const listed = ['Acme', 'Bco', 'Cco', 'Dco', 'Eco', 'Fco'].map(at);
    const links = employerBridgesFor(jobs, { keywords: 'nurse' }, { listed });
    expect(links.map((l) => [l.company, l.fromList])).toEqual([
      ['Acme', undefined],
      ['Bco', true],
      ['Cco', true],
      ['Dco', true],
      ['Eco', true],
    ]);
    expect(links[1]?.url).toBe('https://bco.wd5.myworkdayjobs.com/Jobs?q=nurse');
    expect(employerBridgesFor(jobs, {}, { listed, adaptersOn: ['workday'] })).toEqual([]);
  });

  it('never links a listed employer twice, whichever of its sites the list names (#580)', () => {
    const acme = (site: string) => `https://acme.wd5.myworkdayjobs.com/${site}`;
    const listed = [{ name: 'Acme', url: acme('University') }];
    const jobs = [job({ jobUrl: acme('External'), companyName: 'Acme' })];
    expect(employerBridgesFor(jobs, {}, { listed }).map((l) => l.url)).toEqual([acme('External')]);
    const two = [...listed, { name: 'Acme Labs', url: acme('Labs') }];
    expect(employerBridgesFor([], {}, { listed: two })).toHaveLength(1);
  });

  it('takes only the newest run that read its list (#580)', () => {
    const held = [{ name: 'Acme', url: 'https://acme.wd5.myworkdayjobs.com/Jobs' }];
    expect(heldEmployersOf([{}, { list: { held } }])).toEqual(held);
    expect(heldEmployersOf([{ list: {} }, { list: { held } }])).toEqual([]);
    expect(heldEmployersOf([])).toEqual([]);
  });

  it('gates Amazon on never_read: shown whatever adapters are on', () => {
    expect(amazon.gate).toBe('never_read');
    const person = { country: 'US', keywords: 'nurse' };
    expect(bridgesFor(person, { adaptersOn: ['workday', 'greenhouse'] })).toEqual(
      bridgesFor(person),
    );
    // A site gated on an adapter shows only while it is off.
    const gated: BridgeSite = { ...amazon, id: 'gated', gate: { adapter: 'lever' } };
    expect(bridgesFor(person, { sites: [gated] })).toHaveLength(1);
    expect(bridgesFor(person, { sites: [gated], adaptersOn: ['lever'] })).toEqual([]);
  });
});

describe('large US employers (#634)', () => {
  const US = { city: 'Austin', region: 'TX', country: 'US' };
  const GB = { city: 'London', country: 'GB' };
  const HOME = { profile: { location: US } };
  const EMPLOYERS = [
    { company: 'Fabrikam', url: 'https://fabrikam.wd5.myworkdayjobs.com/Careers' },
    { company: 'Contoso', url: 'https://wd3.myworkdaysite.com/recruiting/contoso/Jobs' },
  ];

  it('links each employer’s own search for the keywords, or its plain site', () => {
    expect(largeEmployerBridges(EMPLOYERS, { keywords: 'data engineer' })).toEqual([
      {
        site: 'Workday',
        company: 'Fabrikam',
        host: 'fabrikam.wd5.myworkdayjobs.com',
        url: 'https://fabrikam.wd5.myworkdayjobs.com/Careers?q=data%20engineer',
      },
      {
        site: 'Workday',
        company: 'Contoso',
        host: 'wd3.myworkdaysite.com',
        url: 'https://wd3.myworkdaysite.com/recruiting/contoso/Jobs?q=data%20engineer',
      },
    ]);
    expect(largeEmployerBridges(EMPLOYERS, {}).map((link) => link.url)).toEqual(
      EMPLOYERS.map((employer) => employer.url),
    );
  });

  it('never links an employer the person’s own jobs already link, whichever its site', () => {
    const personal = employerBridgesFor(
      [{ jobUrl: 'https://Fabrikam.wd5.myworkdayjobs.com/en-US/Campus/job/x/Dev_R1' }],
      {},
    );
    expect(personal).toHaveLength(1);
    expect(largeEmployerBridges(EMPLOYERS, {}, personal).map((link) => link.company)).toEqual([
      'Contoso',
    ]);
  });

  it('drops a link that is no Workday career site', () => {
    expect(
      largeEmployerBridges([{ company: 'X', url: 'https://boards.greenhouse.io/x' }], {}),
    ).toEqual([]);
  });

  it.each([
    ['a place they search in is in the US', { search: { locations: [GB, US] } }, true],
    [
      'they search only elsewhere, and live in the US',
      { ...HOME, search: { locations: [GB] } },
      false,
    ],
    ['they saved no place and live in the US', HOME, true],
    ['they saved no place and live elsewhere', { profile: { location: GB } }, false],
    ['nothing is saved', {}, false],
    [
      'their only active role is elsewhere, whatever the settings say',
      { search: { locations: [US] }, roles: [{ title: 'a', locations: [GB] }] },
      false,
    ],
    [
      'one active role is in the US',
      { search: { locations: [GB] }, roles: [{ title: 'a' }, { title: 'b', locations: [US] }] },
      true,
    ],
    [
      'only an inactive role is in the US',
      { search: { locations: [GB] }, roles: [{ title: 'b', active: false, locations: [US] }] },
      false,
    ],
  ])('searches in the US when %s', (_why, sources, expected) => {
    expect(searchesIn('US', sources)).toBe(expected);
  });
});

describe('large employers’ own searches, not on Workday (#653)', () => {
  const urls = (filters: { keywords?: string }) =>
    Object.fromEntries(
      largeEmployerBridges(EMPLOYER_SITES, filters).map((link) => [link.company, link.url]),
    );

  // As opened in a browser on 2026-12-21 (#653, #657, #660). A change here needs that check again.
  it('opens each employer’s search as it was checked', () => {
    const cloud = 'hcmUI/CandidateExperience/en/sites';
    const words = 'software%20engineer';
    const us = 'location=United%20States';
    expect(urls({ keywords: 'software engineer' })).toEqual({
      HCLTech: `https://careers.hcltech.com/search/?q=${words}&searchResultView=LIST&facetFilters=%7B%22custCountryRegion%22%3A%5B%22United%20States%22%5D%7D`,
      EY: `https://careers.ey.com/ey/search/?q=${words}&optionsFacetsDD_country=US`,
      Wipro: `https://careers.wipro.com/search/?q=${words}&locationsearch=United%20States`,
      Birlasoft: `https://jobs.birlasoft.com/search/?q=${words}&locationsearch=United%20States`,
      Cisco: `https://careers.cisco.com/global/en/search-results?keywords=${words}`,
      PwC: `https://jobs-us.pwc.com/us/en/search-results?keywords=${words}`,
      'NTT DATA': `https://careers.nttdata.com/global/en/search-results?keywords=${words}`,
      Fiserv: `https://careers.fiserv.com/us/en/search-results?keywords=${words}`,
      Ford: `https://www.careers.ford.com/en/search-jobs?k=${words}&Country=6252001&orgIds=48560`,
      'JPMorgan Chase': `https://jpmc.fa.oraclecloud.com/${cloud}/CX_1001/jobs?keyword=${words}&${us}`,
      Oracle: `https://careers.oracle.com/en/sites/jobsearch/jobs?keyword=${words}&${us}`,
      'Dell Technologies': `https://enterpriseplatform.dell.com/${cloud}/careers/jobs?keyword=${words}&${us}`,
      'Goldman Sachs': `https://hdpc.fa.us2.oraclecloud.com/${cloud}/LateralHiring/jobs?keyword=${words}&${us}`,
      Uber: `https://iaziqy.fa.ocs.oraclecloud.com/${cloud}/UberCareers/jobs?keyword=${words}&${us}`,
      Zensar: `https://fa-etvl-saasfaprod1.fa.ocs.oraclecloud.com/${cloud}/CX_1/jobs?keyword=${words}&lastSelectedFacet=LOCATIONS&selectedLocationsFacet=300000000435151`,
      Capgemini: `https://www.capgemini.com/us-en/careers/join-capgemini/job-search/?search_term=${words}`,
      IBM: `https://www.ibm.com/careers/search?q=${words}&field_keyword_05[0]=United%20States`,
      ByteDance: `https://joinbytedance.com/search?keyword=${words}`,
      Compunnel: `https://www.compunnel.com/job-search/?keyword=${words}`,
      FedEx: `https://careers.fedex.com/jobs?keyword=${words}`,
      Hexaware: `https://jobs.hexaware.com/#en/sites/CX_1/jobs?keyword=${words}&${us}`,
      Kforce: `https://www.kforce.com/find-work/search-jobs/#/?t=${words}&l=%5B%5D`,
      Randstad: 'https://www.randstadusa.com/jobs/q-software-engineer/',
      Virtusa: `https://www.virtusa.com/careers/job-search/global/en/search-results?keywords=${words}`,
      'Eviden (Atos)': `https://jobs.atos.net/search/?q=${words}&locationsearch=US`,
      'Charter Communications': `https://jobs.spectrum.com/search-jobs?k=${words}&l=United%20States&orgIds=4673`,
      'UnitedHealth Group': `https://careers.unitedhealthgroup.com/search-jobs?k=${words}&l=United%20States&orgIds=34088`,
      'Charles Schwab': `https://www.schwabjobs.com/search-jobs?k=${words}&l=United%20States&orgIds=27326`,
      'General Motors': `https://search-careers.gm.com/en/jobs/?search=${words}&country=United%20States%20of%20America`,
      ServiceNow: `https://careers.servicenow.com/jobs/?search=${words}&country=United%20States%20of%20America`,
      'American Express': `https://careers.americanexpress.com/en/sites/CX_1/jobs?keyword=${words}&${us}`,
      ADP: `https://jobs.adp.com/en/jobs/?search=${words}&mylocation=United%20States&lat=38.7945952&lng=-106.5348379`,
      SAP: `https://jobs.sap.com/en/jobs/?search=${words}&location=All%20cities`,
      Humana: `https://careers.humana.com/us/en/search-results?keywords=${words}`,
      Deloitte: `https://apply.deloitte.com/en_US/careers/SearchJobs/${words}`,
      Bloomberg: `https://bloomberg.avature.net/careers/SearchJobs/${words}`,
      Intuit: `https://jobs.intuit.com/search-jobs/${words}`,
      'DISH (EchoStar)': `https://echostar.directapply.one/jobs/search/q-${words}/l-United%20States?keywords=${words}`,
      // #557: opened in a browser on 2026-12-22.
      Atlassian:
        'https://www.atlassian.com/company/careers/all-jobs?search=software%20engineer&team=&location=United%20States',
      'American Airlines':
        'https://jobs.aa.com/search/?q=software+engineer&locationsearch=United+States',
      Starbucks:
        'https://apply.starbucks.com/careers?query=software%20engineer&location=United%20States',
      EPAM: 'https://careers.epam.com/en/jobs/united_states_of_america?query=software%20engineer',
      Perficient:
        'https://fa-etqd-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
      Citizens:
        'https://hcgn.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
      'John Deere':
        'https://careers.deere.com/careers?query=software%20engineer&location=United%20States',
      KPMG: 'https://www.kpmguscareers.com/job-search/?keyword=software%20engineer',
      GlobalLogic:
        'https://www.globallogic.com/career-search-page/?keywords=software%20engineer&location%5B%5D=united-states',
      Akamai:
        'https://jobs.akamai.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
      Ericsson:
        'https://ericsson.eightfold.ai/careers?query=software%20engineer&location=United%20States',
      Netflix:
        'https://explore.jobs.netflix.net/careers?query=software%20engineer&location=United%20States',
      KPIT: 'https://www.kpit.com/job-listing/?search=software&country=United+States',
      Nokia:
        'https://jobs.nokia.com/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
      Collabera: 'https://www.collabera.com/job-search/?keyword=software+engineer',
      "Macy's":
        'https://ebwh.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/jobs?keyword=software%20engineer&location=United%20States',
      Visionet:
        'https://www.visionet.com/job?field_job_category_target_id=12&field_job_country_target_id=10',
      Fortinet:
        'https://edel.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs?keyword=software%20engineer&location=United%20States',
      Photon:
        'https://fa-ertb-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_2001/jobs?keyword=software%20engineer&location=United%20States',
      Verisk:
        'https://fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs?keyword=software%20engineer&location=United%20States',
      Staples:
        'https://fa-exhh-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/StaplesInc/jobs?keyword=software%20engineer&location=United%20States',
      Nutanix:
        'https://careers.nutanix.com/en/jobs/?search=software+engineer&country=United+States',
      NetApp:
        'https://careers.netapp.com/search-jobs/software%20engineer/United%20States/27600/1/2/6252001/39x76/-98x5/50/2',
      'Delta Air Lines': 'https://delta.avature.net/en_US/careers/SearchJobs/software%20engineer',
      'L&T Technology Services':
        'https://jobs.ltts.com/search/?q=software+engineer&optionsFacetsDD_country=US',
      Synopsys:
        'https://synopsys.avature.net/careers/SearchJobs/software%20engineer?2001=21399&listFilterMode=1',
      // These take no search in their address.
      LTIMindtree: 'https://ltm.ripplehire.com/ripplehire/careers',
      LinkedIn: 'https://www.linkedin.com/company/linkedin/jobs/',
      'Tata Consultancy Services': 'https://ibegin.tcsapps.com/candidate/next/en-US/landing',
      'Tech Mahindra': 'https://careers.techmahindra.com/',
      CGI: 'https://cgi.njoyn.com/CORP/xweb/xweb.asp?page=joblisting&CLID=21001',
      UST: 'https://www.ust.com/en/jobsearch',
      'HCL Global Systems': 'https://www.hclglobal.com/openings/',
      Coforge: 'https://careers.coforge.com/coforge/',
      'Infinite Computer Solutions':
        'https://careers.infinite.com/TGNewUI/Search/Home/Home?partnerid=26656&siteid=5008',
      'Mastech Digital': 'https://jobs.mastech.com/',
      'HTC Global Services': 'https://www.htcinc.com/careers-job-listing-us/',
      CitiusTech: 'https://www.citiustech.com/careers',
      Apexon: 'https://careers.smartrecruiters.com/Apexon1',
      'ERP Analysts': 'https://careers.smartrecruiters.com/ERPAnalysts1',
      'Denken Solutions': 'https://denkensolutions.com/careers/corporate-usa/',
      Infomatics: 'https://infomaticscorp.com/jobs/',
    });
  });

  it.each([
    ['Senior .NET Developer', ''],
    ['C++ engineer', ''],
    ['r&d/../x', ''],
    ['', ''],
    ['Full-Stack Developer 2', 'q-full-stack-developer-2/'],
  ])('puts %j in a path only when it is plain words', (keywords, end) => {
    expect(urls({ keywords }).Randstad).toBe(`https://www.randstadusa.com/jobs/${end}`);
  });

  it.each([
    ['C++ engineer', '/C%2B%2B%20engineer'],
    ['r&d/x?y=$&', '/r%26d%2Fx%3Fy%3D%24%26'],
    ['..', ''],
    ['', ''],
  ])('keeps %j inside its own part of a path', (keywords, end) => {
    expect(urls({ keywords }).Intuit).toBe(`https://jobs.intuit.com/search-jobs${end}`);
  });

  it('opens the plain search, still in the US where the site takes it, with no target role', () => {
    const plain = urls({});
    expect(plain.Cisco).toBe('https://careers.cisco.com/global/en/search-results');
    expect(plain.Wipro).toBe('https://careers.wipro.com/search/?locationsearch=United%20States');
  });

  it('names the employer, not Workday, and keeps the keywords inside their parameter', () => {
    const cisco = EMPLOYER_SITES.filter((e) => e.company === 'Cisco');
    expect(largeEmployerBridges(cisco, { keywords: 'r&d=1 #x' })).toEqual([
      {
        site: 'Cisco',
        company: 'Cisco',
        host: 'careers.cisco.com',
        url: 'https://careers.cisco.com/global/en/search-results?keywords=r%26d%3D1%20%23x',
      },
    ]);
  });

  it('lists each once, on https, and none that is linked elsewhere', () => {
    const elsewhere = [
      ...WORKDAY_EMPLOYERS.map((e) => e.company),
      ...BRIDGE_SITES.map((site) => site.name),
    ];
    const names = EMPLOYER_SITES.map((e) => e.company);
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((name) => elsewhere.includes(name))).toEqual([]);
    for (const { url, search, weight } of EMPLOYER_SITES) {
      expect(url).toMatch(/^https:\/\/[^/]+\//);
      // A search is added after a `?`, so its page has none of its own.
      if (search.keywords || search.with || search.path || search.inPath)
        expect(url).not.toContain('?');
      expect(workdayBoardOf(url), url).toBeUndefined();
      expect(weight, url).toBeGreaterThan(0);
    }
  });
});

describe('the reviewed Workday employers (#634)', () => {
  it('has each a name, one career site on a Workday host, and a weight, largest first', () => {
    expect(WORKDAY_EMPLOYERS.length).toBeGreaterThan(150);
    const sites = new Set<string>();
    let last = Number.POSITIVE_INFINITY;
    for (const { company, url, weight } of WORKDAY_EMPLOYERS) {
      expect(company.trim(), url).toBe(company);
      expect(company, url).not.toBe('');
      const board = workdayBoardOf(url);
      expect(board, url).toBeDefined();
      // Exactly the site: no search, posting or locale in it.
      expect(board && workdaySearchUrl(board), url).toBe(url);
      expect(url, company).not.toMatch(/campus|nonpublic|confidential|private/i);
      expect(weight, company).toBeGreaterThan(0);
      expect(weight, company).toBeLessThanOrEqual(last);
      last = weight;
      sites.add(url.toLowerCase());
    }
    expect(sites.size).toBe(WORKDAY_EMPLOYERS.length);
    expect(new Set(WORKDAY_EMPLOYERS.map((e) => e.company)).size).toBe(WORKDAY_EMPLOYERS.length);
  });
});
