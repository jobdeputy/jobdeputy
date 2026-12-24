import { describe, expect, it } from 'vitest';
import { readSaved, type SavedWants, searchWith } from '../src/saved-search.js';

/** Synthetic settings and roles only. */
const role = (over: Partial<SavedWants['roles'][number]> = {}): SavedWants['roles'][number] => ({
  roleId: 'R1',
  title: 'Software Engineer',
  altTitles: ['SDE'],
  seniority: [],
  exclude: [],
  priority: 50,
  ...over,
});
const PAY = { amount: 150_000, currency: 'USD', period: 'year' as const };
const saved = (over: Partial<SavedWants['search']> = {}, roles = [role()]): SavedWants => ({
  search: {
    locations: [{ region: 'WA', country: 'US' }],
    workplace: ['remote', 'hybrid'],
    employmentTypes: ['full_time'],
    minSalary: PAY,
    seniority: ['senior'],
    excludeKeywords: ['crypto'],
    sponsorsOnly: true,
    ...over,
  },
  roles,
});
const NONE = saved(
  {
    locations: [],
    workplace: [],
    employmentTypes: [],
    minSalary: undefined,
    seniority: [],
    excludeKeywords: [],
    sponsorsOnly: undefined,
  },
  [],
);

describe('searchWith (#619)', () => {
  it('with nothing saved, or nothing readable, is the call as given', () => {
    const call = { country: 'US', query: 'backend', level: 'senior', remote: true } as const;
    expect(searchWith(call, undefined)).toEqual({ search: call });
    expect(searchWith(call, NONE)).toEqual({ search: call });
    expect(searchWith({}, NONE)).toEqual({});
    expect(searchWith({}, undefined)).toEqual({});
  });

  it('fills in everything saved, and names it', () => {
    const { search, savedFilters } = searchWith({}, saved());
    expect(search).toMatchObject({
      country: 'US',
      sponsor: 'sponsors',
      wanted: {
        roles: [{ title: 'Software Engineer' }],
        search: { locations: [{ region: 'WA' }], minSalary: PAY, seniority: ['senior'] },
      },
    });
    expect(savedFilters).toEqual({
      countries: ['US'],
      roles: [{ title: 'Software Engineer', altTitles: ['SDE'] }],
      places: ['WA, US'],
      workplace: ['remote', 'hybrid'],
      employmentTypes: ['full_time'],
      minPay: PAY,
      levels: ['senior'],
      excludeWords: ['crypto'],
      sponsorsOnly: true,
    });
  });

  describe('the leave-out settings (#1036)', () => {
    const settings = {
      excludeCompanies: ['Example Corp'],
      postedWithin: 'week' as const,
      payStatedOnly: true,
    };
    const only = saved({ ...NONE.search, ...settings }, []);
    const call = { country: 'US' };

    it('are used, and named', () => {
      const { search, savedFilters } = searchWith(call, only);
      expect(search?.wanted?.search).toMatchObject(settings);
      expect(savedFilters).toEqual(settings);
    });

    it('give way to the call’s own, each over its own', () => {
      const given = searchWith({ ...call, postedWithin: 'day', excludeCompanies: [] }, only);
      expect(given.search?.wanted?.search).toMatchObject({
        postedWithin: 'day',
        payStatedOnly: true,
      });
      expect(given.search?.wanted?.search).not.toHaveProperty('excludeCompanies');
      expect(given.savedFilters).toEqual({ payStatedOnly: true });
      const any = searchWith({ ...call, payStatedOnly: false }, only);
      expect(any.search?.wanted?.search).not.toHaveProperty('payStatedOnly');
      // With nothing saved too.
      expect(searchWith({ ...call, ...settings }, undefined)).toEqual({
        search: {
          ...call,
          wanted: { roles: [], skills: [], search: expect.objectContaining(settings) },
        },
      });
    });

    it.each(['excludeCompanies', 'postedWithin', 'payStatedOnly'] as const)(
      'are left out by name: %s',
      (name) => {
        const { search, savedFilters } = searchWith({ ...call, ignoreSaved: [name] }, only);
        const { [name]: _, ...rest } = settings;
        expect(savedFilters).toEqual(rest);
        expect(search?.wanted?.search).not.toHaveProperty(name);
      },
    );

    it('are off with everything else saved', () => {
      expect(searchWith({ ...call, ignoreSaved: ['all'] }, only)).toEqual({ search: call });
    });
  });

  it('the call’s own values win, each over its own saved one', () => {
    const { search, savedFilters } = searchWith(
      {
        country: 'US',
        titles: ['Data Engineer', 'Analytics Engineer'],
        place: ['Austin', 'NY'],
        level: ['mid', 'senior'],
        remote: false,
        minPay: { ...PAY, amount: 100_000 },
        excludeWords: ['intern'],
        sponsor: 'not_wont',
      },
      saved({}, [role({ exclude: ['lead'], seniority: ['lead'] })]),
    );
    expect(savedFilters).toEqual({ employmentTypes: ['full_time'] });
    expect(search).toMatchObject({
      place: ['Austin', 'NY'],
      level: ['mid', 'senior'],
      sponsor: 'not_wont',
      wanted: {
        roles: [
          { title: 'Data Engineer', seniority: [], exclude: [] },
          { title: 'Analytics Engineer' },
        ],
        search: {
          locations: [],
          workplace: [],
          minSalary: { amount: 100_000 },
          seniority: [],
          excludeKeywords: ['intern'],
        },
      },
    });
  });

  it.each([{ query: 'designer' }, { family: 'design' as const }, { titles: [] }])(
    'leaves the saved roles out when the call says what kind of job: %j',
    (kind) => {
      const { search, savedFilters } = searchWith(kind, saved());
      expect(savedFilters?.roles).toBeUndefined();
      expect(search?.wanted?.roles).toEqual([]);
      // No role to read a title's level against: the catalog's own level is used.
      expect(search?.levelIfKnown).toEqual(['senior']);
      expect(savedFilters?.levels).toEqual(['senior']);
    },
  );

  it('a country asked for that no saved place is in is searched whole', () => {
    const { search, savedFilters } = searchWith({ country: 'uk' }, saved());
    expect(search?.country).toBe('GB');
    expect(search?.wanted?.search?.locations).toEqual([]);
    expect(savedFilters?.places).toBeUndefined();
  });

  it('a place with no country is asked for in the saved places’ countries', () => {
    const two = saved({ locations: [{ country: 'US' }, { city: 'Leeds', country: 'GB' }] });
    const { search, savedFilters } = searchWith({ place: 'London' }, two);
    expect(search).toMatchObject({ country: ['US', 'GB'], place: 'London' });
    expect(savedFilters).toMatchObject({ countries: ['US', 'GB'] });
    expect(savedFilters?.places).toBeUndefined();
  });

  it('keeps a role’s own places and levels, and says them on the role', () => {
    const own = role({ locations: [{ country: 'GB' }], seniority: ['lead'], exclude: ['php'] });
    const { search, savedFilters } = searchWith({}, saved({}, [own]));
    expect(search?.country).toBe('GB');
    expect(savedFilters).toMatchObject({
      countries: ['GB'],
      roles: [{ places: ['GB'], levels: ['lead'], excludeWords: ['php'] }],
    });
    expect(savedFilters?.places).toBeUndefined();
    expect(savedFilters?.levels).toBeUndefined();
  });

  it('leaves out only the saved filters named', () => {
    const { savedFilters } = searchWith(
      { country: 'US', ignoreSaved: ['places', 'minPay', 'levels', 'excludeWords'] },
      saved({}, [role({ locations: [{ country: 'GB' }], seniority: ['lead'], exclude: ['php'] })]),
    );
    expect(savedFilters).toEqual({
      roles: [{ title: 'Software Engineer', altTitles: ['SDE'] }],
      workplace: ['remote', 'hybrid'],
      employmentTypes: ['full_time'],
      sponsorsOnly: true,
    });
    expect(searchWith({ country: 'US', ignoreSaved: ['all'] }, saved())).toEqual({
      search: { country: 'US' },
    });
    // The places are where the country came from.
    expect(searchWith({ ignoreSaved: ['places'] }, saved())).toEqual({});
  });

  it('rules out no level a saved role is itself (#1045)', () => {
    const notLevel = ['senior', 'lead', 'principal', 'manager', 'director', 'executive'] as const;
    const ask = (title: string) =>
      searchWith({ notLevel }, saved({}, [role({ title, altTitles: [] })])).search?.notLevel;
    expect(ask('Engineering Manager')).toEqual(['senior', 'lead', 'principal']);
    expect(ask('Data Engineer')).toEqual([...notLevel]);
    // "No managers" is said of them, saved or not.
    expect(
      searchWith(
        { notLevel: ['manager', 'director', 'executive'], notLevelNamed: ['manager'] },
        saved({}, [role({ title: 'Engineering Manager' })]),
      ).search,
    ).toMatchObject({ notLevel: ['manager'] });
    // Not when the line names its own work: the saved roles are not searched then.
    expect(
      searchWith(
        { query: 'data engineer', notLevel },
        saved({}, [role({ title: 'Engineering Manager' })]),
      ).search?.notLevel,
    ).toEqual([...notLevel]);
  });
});

describe('readSaved (#619)', () => {
  const answer = (body: unknown, statusCode = 200) => ({
    statusCode,
    headers: {},
    body: JSON.stringify(body),
  });

  it('gives the active roles only', async () => {
    const wants = await readSaved(async (route) =>
      answer(
        route === 'GET /me/roles'
          ? {
              roles: [
                { ...role(), active: true },
                { ...role({ roleId: 'R2' }), active: false },
              ],
            }
          : { version: 0 },
      ),
    );
    expect(wants).toMatchObject({ search: { locations: [] }, roles: [{ roleId: 'R1' }] });
    expect((wants as SavedWants).roles).toHaveLength(1);
  });

  it('passes on the answer of a read that failed', async () => {
    const read = async (route: string) =>
      route === 'GET /me/roles' ? answer({}, 503) : answer({ version: 0 });
    expect(await readSaved(read)).toMatchObject({ statusCode: 503 });
  });
});
