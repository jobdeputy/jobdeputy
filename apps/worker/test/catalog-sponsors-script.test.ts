import { describe, expect, it } from 'vitest';
import type { CheckRecord } from '../src/catalog-import.js';
import {
  boardEmployer,
  buildSponsorMaps,
  describeMap,
  formatCoverage,
  olderThanStored,
  parseSponsorsArgs,
  SponsorsRefused,
  sponsorCoverage,
  tooFewPetitions,
} from '../src/catalog-sponsors-script.js';

const TODAY = new Date('2026-12-13T10:00:00Z');
const US_CSV = [
  '"Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP',
  '2025,"STRIPE INC",2,0,3,0,54,1,CA,SF,94107',
  '2025,"META PLATFORMS INC",1,0,1,0,54,2,CA,MENLO PARK,94025',
  '2025,"ACME ROBOTICS SYSTEMS INC",1,0,0,0,33,3,MA,BOSTON,02110',
].join('\n');
const UK_CSV = [
  'Organisation Name,Town/City,County,Type & Rating,Route',
  'Stripe Payments UK Ltd,London,,Worker (A rating),Skilled Worker',
  'Acme Robotics Limited,Leeds,,Worker (A rating),Skilled Worker',
].join('\n');

describe('catalog-sponsors arguments (#399)', () => {
  const base = ['--stack', 'jobdeputy-dev-iad', '--uscis', 'us.csv', '--uk', 'uk.csv'];

  it('takes the files, today as the date, and a dry run by default', () => {
    expect(parseSponsorsArgs(base, TODAY)).toEqual({
      stack: 'jobdeputy-dev-iad',
      uscis: 'us.csv',
      uk: 'uk.csv',
      asOf: '2026-12-13',
      write: false,
    });
    expect(parseSponsorsArgs([...base, '--as-of', '2026-12-01'], TODAY).asOf).toBe('2026-12-01');
  });

  it('refuses a bad stack, no file, a bad date, or a write of one file only', () => {
    expect(() => parseSponsorsArgs(['--stack', 'other', '--uk', 'uk.csv'], TODAY)).toThrow(
      SponsorsRefused,
    );
    expect(() => parseSponsorsArgs(['--stack', 'jobdeputy-dev-iad'], TODAY)).toThrow(
      SponsorsRefused,
    );
    expect(() => parseSponsorsArgs([...base, '--as-of', '13/12/2026'], TODAY)).toThrow('--as-of');
    // A day ahead is allowed (time zones); later is a slip that would stand over later files.
    expect(() => parseSponsorsArgs([...base, '--as-of', '2062-12-13'], TODAY)).toThrow(
      'not after today',
    );
    expect(() =>
      parseSponsorsArgs(['--stack', 'jobdeputy-dev-iad', '--uk', 'uk.csv', '--write'], TODAY),
    ).toThrow('--write needs both');
    expect(() => parseSponsorsArgs([...base, '--nope'], TODAY)).toThrow(SponsorsRefused);
  });

  it('needs --write-prod to write a prod stack', () => {
    const prod = ['--stack', 'jobdeputy-prod-iad', '--uscis', 'us.csv', '--uk', 'uk.csv'];
    expect(() => parseSponsorsArgs([...prod, '--write'], TODAY)).toThrow('--write-prod');
    expect(parseSponsorsArgs([...prod, '--write', '--write-prod'], TODAY).write).toBe(true);
    // A dry run of prod needs nothing more.
    expect(parseSponsorsArgs(prod, TODAY).write).toBe(false);
  });
});

describe('catalog-sponsors maps and coverage (#399)', () => {
  const maps = buildSponsorMaps({ uscis: US_CSV, uk: UK_CSV }, '2026-12-13');
  const check = (boardKey: string, verdict: 'pass' | 'fail', name?: string): CheckRecord =>
    ({
      boardKey,
      checkedAt: '2026-12-12T10:00:00.000Z',
      requests: 1,
      check: { verdict, ...(name ? { name } : {}) },
    }) as CheckRecord;

  it('describes each map by its count and fiscal year', () => {
    expect(describeMap(maps.us as never)).toBe(
      'uscis_h1b (US): 3 employers, about 8 approved petitions, fiscal year 2025, as of 2026-12-13',
    );
    expect(describeMap(maps.gb as never)).toBe(
      'uk_sponsor_register (GB): 2 employers, as of 2026-12-13',
    );
  });

  it('tells an incomplete US file by its petitions (#1062)', () => {
    expect(tooFewPetitions(maps.us as never)).toContain('holds about 8 approved petitions');
    // The UK register counts none.
    expect(tooFewPetitions(maps.gb as never)).toBeUndefined();
    const whole = US_CSV.replace('"STRIPE INC",2,', '"STRIPE INC","386,318",');
    expect(tooFewPetitions(buildSponsorMaps({ uscis: whole }, '2026-12-13').us as never)).toBe(
      undefined,
    );
    const base = ['--stack', 'jobdeputy-dev-iad', '--uscis', 'us.csv', '--uk', 'uk.csv', '--write'];
    expect(parseSponsorsArgs(base, TODAY)).not.toHaveProperty('partial');
    expect(parseSponsorsArgs([...base, '--partial'], TODAY).partial).toBe(true);
  });

  it('takes the years before beside the newest, each a whole one (#1026)', () => {
    const base = ['--stack', 'jobdeputy-dev-iad', '--uk', 'uk.csv'];
    const earlier = ['--uscis-earlier', '2024.csv', '--uscis-earlier', '2023.csv'];
    expect(
      parseSponsorsArgs([...base, '--uscis', '2025.csv', ...earlier], TODAY).uscisEarlier,
    ).toEqual(['2024.csv', '2023.csv']);
    expect(() => parseSponsorsArgs([...base, ...earlier], TODAY)).toThrow('needs --uscis');

    const before = US_CSV.replaceAll('2025,', '2024,');
    const whole = before.replace('"STRIPE INC",2,', '"STRIPE INC","386,318",');
    expect(
      describeMap(
        buildSponsorMaps({ uscis: US_CSV, uscisEarlier: [whole] }, '2026-12-13').us as never,
      ),
    ).toContain('fiscal year 2025, as of 2026-12-13, with fiscal years 2024 beside it');
    expect(() => buildSponsorMaps({ uscis: US_CSV, uscisEarlier: [before] }, '2026-12-13')).toThrow(
      'fiscal year 2024 holds about 8 approved petitions',
    );
  });

  it('names a board as a visit does: its feed’s name, else its whole key', () => {
    expect(boardEmployer(check('greenhouse:stripe', 'pass', ' Stripe '))).toBe(' Stripe ');
    // A visit names an unnamed board by its key, which matches no employer: coverage too.
    expect(boardEmployer(check('greenhouse:stripe', 'pass'))).toBe('greenhouse:stripe');
  });

  it('counts the passed boards each source matches, by how, and lists one-word exact matches', () => {
    const coverage = sponsorCoverage(
      [
        check('greenhouse:stripe', 'pass', 'Stripe'),
        check('greenhouse:meta', 'pass', 'Meta'),
        check('lever:acme', 'pass', 'Acme Robotics'),
        check('lever:nobody', 'pass', 'Nobody Here'),
        // Failed: not counted.
        check('lever:failed', 'fail', 'Stripe'),
      ],
      maps,
    );
    expect(coverage).toEqual({
      boards: 4,
      us: {
        matched: 3,
        how: { exact: 1, alias: 1, prefix: 1 },
        oneWord: [{ boardKey: 'greenhouse:stripe', employer: 'Stripe', matchedName: 'STRIPE INC' }],
        unnamed: [],
      },
      gb: { matched: 1, how: { exact: 1, alias: 0, prefix: 0 }, oneWord: [], unnamed: [] },
    });
    expect(formatCoverage(coverage)).toContain(
      'US (USCIS H-1B): 3 matched (exact 1, alias 1, prefix 1)',
    );
  });

  it('lists a board with no name whose address is an employer’s, and never matches it (#623)', () => {
    const coverage = sponsorCoverage(
      [
        check('ashby:stripe', 'pass'),
        check('ashby:nobody', 'pass'),
        // Reviewed, though this source does not hold it: not to review again.
        check('ashby:snowflake', 'pass'),
      ],
      maps,
    );
    expect(coverage.us).toMatchObject({
      matched: 0,
      unnamed: [{ boardKey: 'ashby:stripe', sourceName: 'STRIPE INC' }],
    });
    expect(formatCoverage(coverage)).toContain('    ashby:stripe: "STRIPE INC"?');
  });

  it('counts a board checked twice once, by its latest check', () => {
    const later = { ...check('greenhouse:stripe', 'fail'), checkedAt: '2026-12-13T10:00:00.000Z' };
    expect(
      sponsorCoverage([check('greenhouse:stripe', 'pass', 'Stripe'), later], maps).boards,
    ).toBe(0);
  });

  it('refuses a map older than the stored one, and allows the same or a newer one (#399)', () => {
    const base = {
      source: 'uscis_h1b' as const,
      country: 'US' as const,
      fiscalYear: 2026,
      asOf: '2026-12-13',
      employers: {},
    };
    expect(olderThanStored(base, { ...base, asOf: '2026-12-11' })).toMatch(/newer than this one/);
    expect(olderThanStored(base, { ...base, fiscalYear: 2025, asOf: '2027-01-01' })).toMatch(
      /FY2026/,
    );
    expect(olderThanStored(base, base)).toBeUndefined();
    // #1026: that day's file with the years before it may take its place, and not the reverse.
    const withYears = { ...base, earlier: [{ fiscalYear: 2024, approvals: {} }] };
    expect(olderThanStored(base, withYears as never)).toBeUndefined();
    expect(olderThanStored(withYears, base)).toMatch(/or has more years/);
    expect(olderThanStored(base, { ...base, fiscalYear: 2027 })).toBeUndefined();
    // Nothing stored, or something that is no map: no refusal.
    expect(olderThanStored(undefined, base)).toBeUndefined();
    expect(olderThanStored({ oops: 1 }, base)).toBeUndefined();
  });
});
