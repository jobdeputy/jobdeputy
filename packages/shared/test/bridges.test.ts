import { describe, expect, it } from 'vitest';
import {
  amazonFilters,
  BRIDGE_KEYWORDS_MAX,
  BRIDGE_LOCATION_MAX,
  BRIDGE_SITES,
  BRIDGE_SOURCES_ON,
  type BridgeSite,
  bridgeFilters,
  bridgesFor,
  bridgeText,
  managesPeople,
  usStateName,
} from '../src/bridges.js';

const amazon = BRIDGE_SITES.find((site) => site.id === 'amazon') as BridgeSite;
const SEATTLE = { city: 'Seattle', region: 'WA', country: 'US' };

/** The `filters` parameter of an atoz.amazon link, read back. */
function filtersOf(url: string): unknown {
  const raw = new URL(url).searchParams.get('filters');
  return raw === null ? undefined : JSON.parse(raw);
}

describe('the bridge sites (#498)', () => {
  it('holds Amazon first, on atoz.amazon, checked by the maintainer by hand', () => {
    expect(BRIDGE_SITES.map((site) => site.id)).toEqual(['amazon']);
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
    expect(bridgesFor(person, { sourcesOn: ['amazon'] })).toEqual([]);
    expect(bridgesFor(person, { sourcesOn: ['greenhouse'] })).toHaveLength(1);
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
