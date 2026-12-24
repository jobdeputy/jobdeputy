import { describe, expect, it } from 'vitest';
import { MAX_LIST_ROWS } from '../src/board-list.js';
import { normalizeEmployer } from '../src/employer-name.js';
import { SPONSOR_ALIASES } from '../src/sponsor-aliases.js';
import { SPONSOR_BOARDS } from '../src/sponsor-boards.js';
import {
  boardNameSaid,
  buildUkMap,
  buildUscisMap,
  employerSponsor,
  fromNewerFile,
  indexSponsors,
  isSponsorMap,
  matchBoard,
  matchSponsor,
  SPONSOR_UNREAD,
  type SponsorMap,
  sponsorFacet,
  sponsorFiles,
  withEarlierYears,
} from '../src/sponsors.js';

// The USCIS hub's columns, as its FY2023 export has them.
const USCIS = [
  '"Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP',
  '2023,"GOOGLE LLC",1,0,60,0,54,1234,CA,MOUNTAIN VIEW,94043',
  '2023,"GOOGLE LLC",0,0,2,0,54,1234,,,',
  '2023,"Google LLC",3,0,0,0,54,1234,NY,NEW YORK,10011',
  '2023,"META PLATFORMS INC",1,0,58,0,51,9999,CA,MENLO PARK,94025',
  '2023,"SPACE EXPLORATION TECHNOLOGIES CORP",0,0,1,0,33,5555,CA,HAWTHORNE,90250',
  '2023,"0965688 BC LTD DBA PROCOGIA",0,0,1,0,51,0209,WA,SEATTLE,98101',
  '2023,"WIDGET WORKS INC",0,1,0,0,54,4444,TX,AUSTIN,73301',
  '2023,"ACME ROBOTICS SYSTEMS INC",2,0,0,0,33,7777,MA,BOSTON,02110',
  '2023,"ACME LLC",1,0,0,0,33,7778,OH,DAYTON,45402',
  '2023,"SPOTIFY USA INC",0,0,4,0,51,8888,NY,NEW YORK,10007',
  '2023,"BANK OF AMERICA CORPORATION",1,0,2,0,52,1111,NC,CHARLOTTE,28255',
  '2023,"WISE PLC",0,0,2,0,52,2222,TX,AUSTIN,73301',
  '2023,"RAMP INC",4,0,36,0,52,3333,NY,NEW YORK,10010',
  '2023,"THE RAMP",1,0,2,0,61,3334,OH,AKRON,44308',
  '2023,"THE RAMP",0,0,0,0,61,3334,OH,AKRON,44308',
].join('\r\n');

// The UK register's columns.
const UK = [
  'Organisation Name,Town/City,County,Type & Rating,Route',
  'Anthropic Limited,London,,Worker (A rating),Skilled Worker',
  '"Google (UK) Limited",London,,Worker (A rating),Skilled Worker',
  'Facebook UK,London,,Worker (A rating),Global Business Mobility: Senior or Specialist Worker',
  'The Ramp,Leeds,,Worker (A rating),Skilled Worker',
  'St Mary Church,York,,Worker (A rating),Religious Worker',
].join('\n');

const us = buildUscisMap(USCIS, '2026-12-12');
const uk = buildUkMap(UK, '2026-12-11');
const usIndex = indexSponsors(us, SPONSOR_ALIASES);
const ukIndex = indexSponsors(uk, SPONSOR_ALIASES);

describe('normalizeEmployer (#399)', () => {
  it.each([
    ['Google LLC', 'google'],
    ['GOOGLE LLC', 'google'],
    ['Meta Platforms, Inc.', 'meta platforms'],
    ['Amazon.com Services LLC', 'amazon com services'],
    ['The Trade Desk, Inc.', 'trade desk'],
    ['Société Générale S.A.', 'societe generale'],
    ['Procter & Gamble Co', 'procter and gamble'],
    ['Acme L.L.C.', 'acme'],
    ['Acme Holdings Co Ltd', 'acme holdings'],
    ['Google (UK) Limited', 'google'],
    ['Spotify USA Inc', 'spotify'],
    ['Bank of America Corporation', 'bank of america'],
    ['  ', ''],
  ])('%s → "%s"', (name, key) => expect(normalizeEmployer(name)).toBe(key));

  it('keeps a lone legal word and a lone "the"', () => {
    expect(normalizeEmployer('Limited')).toBe('limited');
    expect(normalizeEmployer('The')).toBe('the');
  });
});

describe('buildUscisMap (#399)', () => {
  it('sums an employer’s rows and spellings, keeps the commonest spelling and its states', () => {
    expect(us.employers.google).toEqual({
      name: 'GOOGLE LLC',
      approvals: 66,
      states: ['CA', 'NY'],
    });
    expect(us.fiscalYear).toBe(2023);
    expect(us).toMatchObject({ source: 'uscis_h1b', country: 'US', asOf: '2026-12-12' });
  });

  it('indexes both names of a "DBA" row, and leaves out an employer with no approval', () => {
    expect(us.employers['0965688 bc']?.approvals).toBe(1);
    expect(us.employers.procogia?.approvals).toBe(1);
    expect(us.employers['widget works']).toBeUndefined();
  });

  it('counts an employer once when both names are one, and reads "D B A" (#1062)', () => {
    const { employers } = buildUscisMap(
      [
        '"Fiscal Year",Employer,"Initial Approval",State',
        '2023,"BACKBASE INC DBA BACKBASE",3,GA',
        '2023,"1661 INC D B A GOAT",5,CA',
      ].join('\n'),
      'x',
    );
    expect(employers.backbase?.approvals).toBe(3);
    expect(employers.goat?.approvals).toBe(5);
    expect(employers['1661']?.approvals).toBe(5);
  });

  it('refuses a file of several fiscal years, or one without its columns', () => {
    expect(() => buildUscisMap(`${USCIS}\n2022,"OLD INC",1,0,0,0,1,1,CA,X,1`, 'x')).toThrow(
      /2 fiscal years/,
    );
    expect(() => buildUscisMap('Employer,State\n"A",CA', 'x')).toThrow(/"Fiscal Year"/);
  });
});

describe('the newer USCIS export, and files read whole (#399)', () => {
  it('reads the newer export’s columns, summing every kind of approval', () => {
    const newer = [
      '"Fiscal Year","Employer (Petitioner) Name","Tax ID","Industry (NAICS) Code","Petitioner City","Petitioner State","Petitioner Zip Code","New Employment Approval","New Employment Denial","Continuation Approval","Continuation Denial","Change with Same Employer Approval","Change with Same Employer Denial","New Concurrent Approval","New Concurrent Denial","Change of Employer Approval","Change of Employer Denial","Amended Approval","Amended Denial"',
      '2025,"ACME INC",1,54,BOSTON,MA,02110,2,9,3,9,1,9,0,9,4,9,1,9',
    ].join('\n');
    expect(buildUscisMap(newer, 'x')).toMatchObject({
      fiscalYear: 2025,
      employers: { acme: { name: 'ACME INC', approvals: 11, states: ['MA'] } },
    });
  });

  it('reads a tab-separated file', () => {
    const tabbed = USCIS.replace(/,/g, '\t').replace(/"/g, '');
    expect(buildUscisMap(tabbed, 'x').employers.google?.approvals).toBe(66);
  });

  it('reads every row of a long file, past the board lists’ row cap', () => {
    // Filler on a route that is not kept (cheap to skip), then one kept row past the cap.
    const rows = Array.from({ length: MAX_LIST_ROWS }, () => 'Filler,,,,Charity Worker');
    const map = buildUkMap(
      [
        'Organisation Name,Town/City,County,Type & Rating,Route',
        ...rows,
        'Last Org Ltd,Leeds,,A,Skilled Worker',
      ].join('\n'),
      'x',
    );
    expect(map.employers['last org']).toEqual({ name: 'Last Org Ltd' });
  });
});

describe('buildUkMap (#399)', () => {
  it('keeps only work routes', () => {
    expect(Object.keys(uk.employers).sort()).toEqual([
      'anthropic',
      'facebook',
      'google',
      'the ramp',
    ]);
    expect(uk.employers.anthropic).toEqual({ name: 'Anthropic Limited' });
    expect(uk).toMatchObject({ source: 'uk_sponsor_register', country: 'GB' });
  });
});

describe('the reviewed alias file (#399)', () => {
  // A source holding both a word-named namesake and a brand with its legal form.
  const words = indexSponsors(
    buildUscisMap(
      [
        '"Fiscal Year",Employer,"Initial Approval","Continuing Approval",State',
        '2023,"CANDID",1,0,TX',
        '2023,"ALLIANCE INC",2,0,OH',
        '2023,"ALLOY",1,0,NY',
        '2023,"STRIPE INC",7,48,CA',
        '2023,"BLOCK INC",3,9,CA',
      ].join('\n'),
      '2026-12-13',
    ),
    SPONSOR_ALIASES,
  );

  it('leaves an ordinary word unmatched, however the board writes it', () => {
    for (const company of ['Candid', 'Alliance', 'Alliance US', 'Alloy, Inc.']) {
      expect(matchSponsor(words, company), company).toBeUndefined();
    }
  });

  it('keeps a well-known brand whose legal name is the word and a legal form', () => {
    expect(matchSponsor(words, 'Stripe')?.record.name).toBe('STRIPE INC');
    expect(matchSponsor(words, 'Block')?.record.name).toBe('BLOCK INC');
  });

  it('leaves a name unknown only in the sources its entry names', () => {
    const aliases = { Archer: { unknownIn: ['GB'] as const } };
    const usArcher = indexSponsors(
      buildUscisMap(
        ['"Fiscal Year",Employer,"Initial Approval",State', '2023,"ARCHER INC",4,CA'].join('\n'),
        'x',
      ),
      aliases,
    );
    const ukArcher = indexSponsors(
      buildUkMap(
        [
          'Organisation Name,Town/City,County,Type & Rating,Route',
          'Archer Limited,London,,A,Skilled Worker',
        ].join('\n'),
        'x',
      ),
      aliases,
    );
    expect(matchSponsor(usArcher, 'Archer')?.record.name).toBe('ARCHER INC');
    expect(matchSponsor(ukArcher, 'Archer')).toBeUndefined();
  });

  it('never takes "The X" for an entry about "X"', () => {
    const map = buildUscisMap(
      ['"Fiscal Year",Employer,"Initial Approval",State', '2023,"THE ALLIANCE INC",2,OH'].join(
        '\n',
      ),
      'x',
    );
    const index = indexSponsors(map, SPONSOR_ALIASES);
    expect(matchSponsor(index, 'The Alliance')?.record.name).toBe('THE ALLIANCE INC');
    expect(matchSponsor(index, 'Alliance')).toBeUndefined();
  });

  it('gives no match when an entry’s legal names are not in the source, not the namesake', () => {
    const map = buildUscisMap(
      ['"Fiscal Year",Employer,"Initial Approval",State', '2023,"A52 LLC DBA ELASTIC",1,CA'].join(
        '\n',
      ),
      'x',
    );
    expect(matchSponsor(indexSponsors(map, SPONSOR_ALIASES), 'Elastic')).toBeUndefined();
  });

  it('applies a longer name’s entry to the name with a leading "The"', () => {
    const map = buildUscisMap(
      ['"Fiscal Year",Employer,"Initial Approval",State', '2023,"ACME LABS INC",3,CA'].join('\n'),
      'x',
    );
    const index = indexSponsors(map, { 'Acme Labs': null });
    expect(matchSponsor(index, 'The Acme Labs')).toBeUndefined();
    expect(matchSponsor(index, 'Acme Labs')).toBeUndefined();
    expect(matchSponsor(indexSponsors(map), 'The Acme Labs')?.record.name).toBe('ACME LABS INC');
  });

  it('applies a longer entry written with "The" to the name without it', () => {
    const map = buildUscisMap(
      ['"Fiscal Year",Employer,"Initial Approval",State', '2023,"THE TRADE DESK INC",3,CA'].join(
        '\n',
      ),
      'x',
    );
    const index = indexSponsors(map, { 'The Trade Desk': null });
    expect(matchSponsor(index, 'Trade Desk')).toBeUndefined();
    expect(matchSponsor(index, 'The Trade Desk')).toBeUndefined();
  });

  it('keeps Capacity, the DBA of its own legal name', () => {
    const map = buildUscisMap(
      [
        '"Fiscal Year",Employer,"Initial Approval",State',
        '2023,"AI SOFTWARE LLC DBA CAPACITY",1,MO',
      ].join('\n'),
      'x',
    );
    // The DBA's trading name is its own key.
    expect(matchSponsor(indexSponsors(map, SPONSOR_ALIASES), 'Capacity')?.record.name).toBe(
      'CAPACITY',
    );
  });

  it('takes Uber in the UK as Uber London', () => {
    const map = buildUkMap(
      [
        'Organisation Name,Town/City,County,Type & Rating,Route',
        'Uber London Limited,London,,A,Skilled Worker',
        'Uber Interiors Ltd,Leeds,,A,Skilled Worker',
      ].join('\n'),
      'x',
    );
    expect(matchSponsor(indexSponsors(map, SPONSOR_ALIASES), 'Uber')?.record.name).toBe(
      'Uber London Limited',
    );
  });

  it('takes Elastic as Elasticsearch, never another "DBA Elastic"', () => {
    const map = buildUscisMap(
      [
        '"Fiscal Year",Employer,"Initial Approval",State',
        '2023,"A52 LLC DBA ELASTIC",1,CA',
        '2023,"ELASTICSEARCH INC",7,CA',
      ].join('\n'),
      'x',
    );
    expect(matchSponsor(indexSponsors(map, SPONSOR_ALIASES), 'Elastic')?.record.name).toBe(
      'ELASTICSEARCH INC',
    );
  });

  it('names each brand once after cleaning, so no entry hides another', () => {
    const keys = Object.keys(SPONSOR_ALIASES).map((brand) => normalizeEmployer(brand, true));
    expect(keys.filter((key) => !key)).toEqual([]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('matchSponsor (#399)', () => {
  const name = (index: typeof usIndex, company: string, state?: string) => {
    const found = matchSponsor(index, company, state === undefined ? undefined : [state]);
    return found && `${found.how} ${found.record.name}`;
  };

  it('keeps "The Ramp" and "Ramp Inc" apart, each with its own count', () => {
    expect(us.employers.ramp).toMatchObject({ name: 'RAMP INC', approvals: 40 });
    expect(us.employers['the ramp']).toMatchObject({ name: 'THE RAMP', approvals: 3 });
    expect(name(usIndex, 'Ramp')).toBe('exact RAMP INC');
    expect(name(usIndex, 'The Ramp')).toBe('exact THE RAMP');
    expect(name(usIndex, 'The Trade Desk')).toBeUndefined();
  });

  it('matches the same cleaned name', () => {
    expect(name(usIndex, 'Google')).toBe('exact GOOGLE LLC');
    expect(name(usIndex, 'Spotify')).toBe('exact SPOTIFY USA INC');
    expect(name(ukIndex, 'Google')).toBe('exact Google (UK) Limited');
    expect(name(usIndex, 'Bank of America')).toBe('exact BANK OF AMERICA CORPORATION');
  });

  it('matches a brand through a reviewed alias, in each source', () => {
    expect(name(usIndex, 'Meta')).toBe('alias META PLATFORMS INC');
    expect(name(ukIndex, 'Meta')).toBe('alias Facebook UK');
    expect(name(usIndex, 'SpaceX')).toBe('alias SPACE EXPLORATION TECHNOLOGIES CORP');
  });

  it('leaves a brand marked undecided unknown, even with a same-named employer', () => {
    expect(us.employers.wise).toBeDefined();
    expect(name(usIndex, 'Wise')).toBeUndefined();
  });

  it('matches one word only to that word and a legal form, in the board’s state', () => {
    // "The Ramp" is not Ramp.
    expect(name(ukIndex, 'Ramp')).toBeUndefined();
    expect(name(usIndex, 'Acme')).toBe('exact ACME LLC');
    expect(name(usIndex, 'Acme', 'OH')).toBe('exact ACME LLC');
    expect(name(usIndex, 'Acme', 'CA')).toBeUndefined();
    expect(name(usIndex, 'Google', 'TX')).toBeUndefined();
    // A state is not asked of a name of two words or more.
    expect(name(usIndex, 'Bank of America', 'TX')).toBe('exact BANK OF AMERICA CORPORATION');
  });

  it('matches the start of exactly one employer’s name, of two words or more', () => {
    expect(name(usIndex, 'Acme Robotics')).toBe('prefix ACME ROBOTICS SYSTEMS INC');
    // One word is never a prefix: "Space" is not SpaceX's legal name.
    expect(name(usIndex, 'Space')).toBeUndefined();
    expect(name(usIndex, 'Meta Platforms Holdings')).toBeUndefined();
  });

  it('matches a brand to its "& Co" legal name', () => {
    expect(normalizeEmployer('GOLDMAN SACHS & CO LLC')).toBe('goldman sachs');
    expect(normalizeEmployer('JPMorgan Chase & Co.')).toBe('jpmorgan chase');
    // A name that is only "X and Co" keeps its words.
    expect(normalizeEmployer('Smith and Co')).toBe('smith and');
  });

  it('splits a long run of spaces at once, and a trading name across odd spacing', () => {
    const map = buildUkMap(
      [
        'Organisation Name,Town/City,County,Type & Rating,Route',
        `"Acme${'\t'.repeat(50_000)}x",London,,Worker (A rating),Skilled Worker`,
        '"Bolt  Ltd \t T/A   Zap",Leeds,,Worker (A rating),Skilled Worker',
      ].join('\n'),
      '2026-12-11',
    );
    expect(Object.keys(map.employers).sort()).toEqual(['acme x', 'bolt', 'zap']);
  });

  it('splits a UK "trading as" name into both names', () => {
    const map = buildUkMap(
      [
        'Organisation Name,Town/City,County,Type & Rating,Route',
        '"Acme Holdings Ltd T/A Widgets",London,,Worker (A rating),Skilled Worker',
        '"Bolt Group Limited trading as Zap",Leeds,,Worker (A rating),Skilled Worker',
      ].join('\n'),
      '2026-12-11',
    );
    expect(Object.keys(map.employers).sort()).toEqual([
      'acme holdings',
      'bolt group',
      'widgets',
      'zap',
    ]);
  });

  it('never matches a name that is a built-in property of an object', () => {
    for (const company of ['Constructor', 'toString', 'Value Of', 'hasOwnProperty', '__proto__']) {
      expect(name(usIndex, company), company).toBeUndefined();
    }
  });

  it('never matches an empty or unrelated name', () => {
    expect(name(usIndex, '')).toBeUndefined();
    expect(name(usIndex, 'Inc.')).toBeUndefined();
    expect(name(usIndex, 'Global Solutions')).toBeUndefined();
  });

  it('gives the source’s dates with the match', () => {
    expect(matchSponsor(usIndex, 'Google')).toMatchObject({
      source: 'uscis_h1b',
      fiscalYear: 2023,
      asOf: '2026-12-12',
    });
    expect(matchSponsor(ukIndex, 'Anthropic')).not.toHaveProperty('fiscalYear');
  });
});

describe('the files a reading consulted (#399)', () => {
  const stored = {
    source: 'uscis_h1b' as const,
    matchedName: 'ACME INC',
    fiscalYear: 2026,
    asOf: '2026-12-13',
  };

  it('says a stored record came from a newer file than the one consulted', () => {
    expect(fromNewerFile(stored, { uscis_h1b: { fiscalYear: 2025, asOf: '2026-12-20' } })).toBe(
      true,
    );
    expect(fromNewerFile(stored, { uscis_h1b: { fiscalYear: 2026, asOf: '2026-12-01' } })).toBe(
      true,
    );
    expect(fromNewerFile(stored, { uscis_h1b: { fiscalYear: 2026, asOf: '2026-12-13' } })).toBe(
      false,
    );
    expect(fromNewerFile(stored, { uscis_h1b: { fiscalYear: 2027, asOf: '2026-12-01' } })).toBe(
      false,
    );
    // Another source, or none consulted: no say.
    expect(fromNewerFile(stored, { uk_sponsor_register: { asOf: '2020-01-01' } })).toBe(false);
    expect(fromNewerFile(stored, undefined)).toBe(false);
  });

  it('lists the loaded files for the job’s countries only', () => {
    const lookup = { us: usIndex, gb: ukIndex };
    expect(sponsorFiles(lookup, ['US'])).toEqual({
      uscis_h1b: { fiscalYear: 2023, asOf: '2026-12-12' },
    });
    expect(sponsorFiles(lookup, ['GB', 'US'])).toHaveProperty('uk_sponsor_register', {
      asOf: '2026-12-11',
    });
    expect(sponsorFiles(lookup, ['IN'])).toEqual({});
    expect(sponsorFiles(undefined, ['US'])).toEqual({});
  });

  it('refuses a stored file whose states are not a list of codes', () => {
    const bad = { ...us, employers: { acme: { name: 'ACME', states: 'CA' } } };
    expect(isSponsorMap(bad, 'uscis_h1b')).toBe(false);
    expect(isSponsorMap(us, 'uscis_h1b')).toBe(true);
  });
});

describe('sponsorFacet (#399)', () => {
  const google = matchSponsor(usIndex, 'Google');

  it('takes the job’s own text first, a refusal over any record', () => {
    expect(sponsorFacet('not_offered', google)).toEqual({
      value: 'wont_sponsor',
      source: 'job_text',
    });
    expect(sponsorFacet('offered', undefined)).toEqual({ value: 'sponsors', source: 'job_text' });
  });

  it('says sponsors from a record, with its source, name, count and year', () => {
    expect(sponsorFacet(undefined, google)).toEqual({
      value: 'sponsors',
      source: 'uscis_h1b',
      matchedName: 'GOOGLE LLC',
      approvals: 66,
      fiscalYear: 2023,
      asOf: '2026-12-12',
    });
  });

  it('is unknown with neither: no record is never "won’t sponsor"', () => {
    expect(sponsorFacet(undefined, undefined)).toEqual({ value: 'unknown' });
  });

  it('builds the same map from the same file', () => {
    const again: SponsorMap = buildUscisMap(USCIS, '2026-12-12');
    expect(JSON.stringify(again)).toBe(JSON.stringify(us));
  });
});

describe('employerSponsor (#399)', () => {
  const lookup = { us: usIndex, gb: ukIndex };

  it('takes the US source for a job in the US, as the job stores it', () => {
    expect(employerSponsor(lookup, 'Google', ['US'])).toEqual({
      source: 'uscis_h1b',
      matchedName: 'GOOGLE LLC',
      approvals: 66,
      fiscalYear: 2023,
      asOf: '2026-12-12',
    });
  });

  it('takes the UK source for a job in GB', () => {
    expect(employerSponsor(lookup, 'Anthropic', ['GB'])).toEqual({
      source: 'uk_sponsor_register',
      matchedName: 'Anthropic Limited',
      asOf: '2026-12-11',
    });
  });

  it('takes the US source first for a job in both, then the UK one when the US has no match', () => {
    expect(employerSponsor(lookup, 'Google', ['GB', 'US'])).toMatchObject({ source: 'uscis_h1b' });
    expect(employerSponsor(lookup, 'Anthropic', ['GB', 'US'])).toMatchObject({
      source: 'uk_sponsor_register',
    });
  });

  it('gives no answer while the source that would answer is unread, and none for other countries', () => {
    expect(employerSponsor(undefined, 'Google', ['US'])).toBe(SPONSOR_UNREAD);
    expect(employerSponsor({ ...lookup, unread: ['us'] }, 'Google', ['US'])).toBe(SPONSOR_UNREAD);
    expect(employerSponsor({ ...lookup, unread: ['us'] }, 'Anthropic', ['GB'])).toMatchObject({
      source: 'uk_sponsor_register',
    });
    expect(employerSponsor(undefined, 'Google', ['IN'])).toBeUndefined();
  });

  it('gives none for a job in neither country, or with no match', () => {
    expect(employerSponsor(lookup, 'Google', ['IN'])).toBeUndefined();
    expect(employerSponsor(lookup, 'Google', [])).toBeUndefined();
    expect(employerSponsor(lookup, 'Nobody Known Here', ['US', 'GB'])).toBeUndefined();
    expect(employerSponsor({ gb: ukIndex }, 'Google', ['US'])).toBeUndefined();
  });
});

describe('the years before the newest (#1026)', () => {
  const HEAD = 'Fiscal Year,Employer,Initial Approval,Continuing Approval,State';
  const year = (fiscalYear: number, ...rows: string[]) =>
    buildUscisMap([HEAD, ...rows.map((row) => `${fiscalYear},${row},CA`)].join('\n'), '2026-12-24');
  const map = withEarlierYears(
    year(2026, 'RAMP INC,5,1', 'BETA LABS INC,3,0', 'NEW LEGAL INC,7,0', 'THE TRADE DESK,2,0'),
    // In any order.
    [
      year(2025, 'RAMP INC,4,0', 'OLD LEGAL LLC,9,0', 'TRADE DESK INC,1,0', 'STOPPED INC,8,0'),
      year(2024, 'THE RAMP,6,0', 'BETA LABS WEST INC,2,0'),
    ],
  );
  const index = indexSponsors(
    map,
    { Branded: ['New Legal Inc', 'Old Legal LLC'] },
    { 'ashby:branded': { US: ['New Legal Inc', 'Old Legal LLC'] } },
  );
  const years = (...counts: number[]) => [
    { fiscalYear: 2024, approvals: counts[0] },
    { fiscalYear: 2025, approvals: counts[1] },
  ];

  it('gives each earlier year’s count, the oldest first, 0 where it has no record', () => {
    // "The Ramp" is another employer, in an earlier year too.
    expect(matchSponsor(index, 'Ramp')?.earlier).toEqual(years(0, 4));
    expect(matchSponsor(index, 'Trade Desk')?.earlier).toEqual(years(0, 1));
  });

  it('finds a reviewed employer under the name it filed by that year', () => {
    expect(matchSponsor(index, 'Branded')?.earlier).toEqual(years(0, 9));
    expect(matchBoard(index, 'ashby:branded', 'ashby:branded')?.earlier).toEqual(years(0, 9));
  });

  it('follows a match by the start of a name with that employer’s own name only', () => {
    // 2024's "Beta Labs West" may be someone else.
    expect(matchSponsor(index, 'Beta Labs')?.earlier).toEqual(years(0, 0));
  });

  it('takes the name with the most approvals each year, never a minor one listed first', () => {
    const one = indexSponsors(
      withEarlierYears(
        year(2026, 'THE TRADE DESK,500,0', 'NAVAN INC,90,0', 'TRIPACTIONS INC,4,0'),
        [
          year(
            2025,
            'TRADE DESK INC,1,0',
            'THE TRADE DESK,480,0',
            'TRIPACTIONS INC,60,0',
            'NAVAN INC,3,0',
          ),
        ],
      ),
      { Navan: ['TripActions Inc', 'Navan Inc'] },
    );
    const was = (approvals: number) => [{ fiscalYear: 2025, approvals }];
    expect(matchSponsor(one, 'Trade Desk')).toMatchObject({ earlier: was(480) });
    expect(matchSponsor(one, 'Navan')).toMatchObject({
      record: { name: 'NAVAN INC', approvals: 90 },
      earlier: was(60),
    });
  });

  it('finds a name matched by its start under the name as said in an earlier year', () => {
    const one = indexSponsors(
      withEarlierYears(year(2026, 'ACME ROBOTICS SYSTEMS INC,5,0'), [
        year(2025, 'ACME ROBOTICS INC,40,0'),
        year(2024, 'OTHER INC,1,0'),
      ]),
    );
    expect(matchSponsor(one, 'Acme Robotics')).toMatchObject({
      how: 'prefix',
      earlier: years(0, 40),
    });
  });

  it('gives no employer another’s count: a year with both names shows they are two', () => {
    const one = indexSponsors(
      withEarlierYears(
        year(
          2026,
          'ACME ROBOTICS SYSTEMS INC,5,0',
          'THE ALLIANCE GROUP LLC,5,0',
          'ALLIANCE GROUP INC,500,0',
        ),
        [
          year(2025, 'ACME ROBOTICS INC,40,0', 'ALLIANCE GROUP INC,480,0'),
          year(2024, 'ACME ROBOTICS SYSTEMS INC,4,0', 'ACME ROBOTICS INC,30,0'),
        ],
      ),
    );
    expect(matchSponsor(one, 'Acme Robotics')?.earlier).toEqual(years(4, 0));
    // The spelling as said, whatever another has.
    expect(matchSponsor(one, 'The Alliance Group')).toMatchObject({
      record: { name: 'THE ALLIANCE GROUP LLC', approvals: 5 },
      earlier: years(0, 0),
    });
  });

  it('counts a file with more earlier years as the newer of one day', () => {
    const withYears = employerSponsor({ us: index }, 'Ramp', ['US']);
    if (withYears === undefined || withYears === SPONSOR_UNREAD) throw new Error('no record');
    const alone = indexSponsors(year(2026, 'RAMP INC,5,1'));
    // A container still on the file without them takes nothing off the job, and not the reverse.
    expect(fromNewerFile(withYears, sponsorFiles({ us: alone }, ['US']))).toBe(true);
    expect(fromNewerFile(withYears, sponsorFiles({ us: index }, ['US']))).toBe(false);
    const { earlier: _, ...without } = withYears;
    expect(fromNewerFile(without, sponsorFiles({ us: index }, ['US']))).toBe(false);
  });

  it('matches no employer the newest year does not have', () => {
    expect(matchSponsor(index, 'Stopped')).toBeUndefined();
  });

  it('stores them on the job, and says nothing of them for one year alone', () => {
    expect(employerSponsor({ us: index }, 'Ramp', ['US'])).toMatchObject({
      approvals: 6,
      fiscalYear: 2026,
      earlier: years(0, 4),
    });
    const alone = indexSponsors(withEarlierYears(year(2026, 'RAMP INC,5,1'), []));
    expect(employerSponsor({ us: alone }, 'Ramp', ['US'])).not.toHaveProperty('earlier');
  });

  it('refuses years with a gap, twice, not before the newest, or over five in all', () => {
    const newest = year(2026, 'RAMP INC,5,1');
    const others = (...all: number[]) => all.map((one) => year(one, 'RAMP INC,1,0'));
    expect(() => withEarlierYears(newest, others(2024))).toThrow('2026 needs 2025');
    expect(() => withEarlierYears(newest, others(2025, 2025))).toThrow('needs 2024, 2025');
    expect(() => withEarlierYears(newest, others(2026))).toThrow('needs 2025');
    expect(() => withEarlierYears(newest, others(2021, 2022, 2023, 2024, 2025))).toThrow(
      'At most 4',
    );
    expect(withEarlierYears(newest, others(2022, 2023, 2024, 2025)).earlier).toHaveLength(4);
  });

  it('is read back as stored, and refused when an earlier year is not one', () => {
    expect(isSponsorMap(JSON.parse(JSON.stringify(map)), 'uscis_h1b')).toBe(true);
    for (const earlier of [
      {},
      [null],
      [{ fiscalYear: 2025 }],
      [{ fiscalYear: '2025', approvals: {} }],
      [{ fiscalYear: 2025, approvals: { ramp: '4' } }],
    ]) {
      expect(isSponsorMap({ ...map, earlier }, 'uscis_h1b')).toBe(false);
    }
  });
});

describe('isSponsorMap (#399)', () => {
  it('takes a source’s own map, as built', () => {
    expect(isSponsorMap(JSON.parse(JSON.stringify(us)), 'uscis_h1b')).toBe(true);
    expect(isSponsorMap(JSON.parse(JSON.stringify(uk)), 'uk_sponsor_register')).toBe(true);
  });

  it('refuses another source’s map, a wrong country, and what is not a map', () => {
    expect(isSponsorMap(us, 'uk_sponsor_register')).toBe(false);
    expect(isSponsorMap({ ...us, country: 'GB' }, 'uscis_h1b')).toBe(false);
    expect(isSponsorMap({ ...us, asOf: 'yesterday' }, 'uscis_h1b')).toBe(false);
    expect(isSponsorMap({ ...us, employers: { google: { approvals: 3 } } }, 'uscis_h1b')).toBe(
      false,
    );
    expect(isSponsorMap(null, 'uscis_h1b')).toBe(false);
    expect(isSponsorMap([], 'uscis_h1b')).toBe(false);
  });
});

describe('boards whose name does not say the employer (#623)', () => {
  const csv = (...employers: string[]) =>
    [
      '"Fiscal Year",Employer,"Initial Approval","Continuing Approval",State',
      ...employers.map((name) => `2023,"${name}",1,2,CA`),
    ].join('\n');
  const usBoards = indexSponsors(
    buildUscisMap(
      csv(
        'SNOWFLAKE INC',
        'PALANTIR TECHNOLOGIES INC',
        'ZIP CO US INC',
        'RUBRIK INC',
        'TWITCH INTERACTIVE INC',
        'KONG INC',
        'THE RAMP',
      ),
      '2026-12-13',
    ),
    SPONSOR_ALIASES,
    SPONSOR_BOARDS,
  );
  const ukBoards = indexSponsors(
    buildUkMap(
      [
        'Organisation Name,Town/City,County,Type & Rating,Route',
        'Kong,Leeds,,Worker (A rating),Skilled Worker',
        'Rubrik UK Limited,London,,Worker (A rating),Skilled Worker',
        'Snowflake,York,,Worker (A rating),Skilled Worker',
      ].join('\n'),
      '2026-12-13',
    ),
    SPONSOR_ALIASES,
    SPONSOR_BOARDS,
  );
  const lookup = { us: usBoards, gb: ukBoards };
  // An unnamed board's employer is its key, as `jobEmployer` gives it.
  const unnamed = (boardKey: string, countries = ['US']) =>
    employerSponsor(lookup, boardKey, countries, boardKey);

  it('finds the employer of a reviewed board that has no name', () => {
    expect(unnamed('ashby:snowflake')).toMatchObject({
      source: 'uscis_h1b',
      matchedName: 'SNOWFLAKE INC',
      approvals: 3,
    });
    expect(unnamed('lever:palantir')).toMatchObject({ matchedName: 'PALANTIR TECHNOLOGIES INC' });
  });

  it('never takes a board’s address for its name', () => {
    expect(unnamed('ashby:zip')).toBeUndefined();
    expect(unnamed('ashby:rubrik')).toBeUndefined();
  });

  it('speaks for its own board only, and only in the countries it names', () => {
    expect(employerSponsor(lookup, 'Twitch', ['US'], 'greenhouse:twitch')).toMatchObject({
      matchedName: 'TWITCH INTERACTIVE INC',
    });
    expect(employerSponsor(lookup, 'Twitch', ['US'], 'greenhouse:other')).toBeUndefined();
    expect(unnamed('ashby:kong')).toMatchObject({ matchedName: 'KONG INC' });
    expect(unnamed('ashby:kong', ['GB'])).toBeUndefined();
    expect(unnamed('ashby:snowflake', ['GB'])).toBeUndefined();
  });

  it('gives no match when no reviewed name is in the source, not the board’s namesake', () => {
    // `greenhouse:axon` is Axon Enterprise, which this source does not hold.
    const namesake = indexSponsors(
      buildUscisMap(csv('AXON INC'), '2026-12-13'),
      SPONSOR_ALIASES,
      SPONSOR_BOARDS,
    );
    expect(matchSponsor(namesake, 'Axon')).toBeDefined();
    expect(employerSponsor({ us: namesake }, 'Axon', ['US'], 'greenhouse:axon')).toBeUndefined();
  });

  it('reads a board’s name without the words about its page', () => {
    for (const name of [
      'Rubrik Job Board',
      'Rubrik Careers page',
      'Rubrik - Career Site',
      'Careers at Rubrik',
    ]) {
      expect(matchSponsor(usBoards, name)?.record.name, name).toBe('RUBRIK INC');
    }
    expect(matchSponsor(ukBoards, 'Rubrik Job Board')?.record.name).toBe('Rubrik UK Limited');
    // The one-word and "The" rules hold for what is left.
    expect(matchSponsor(usBoards, 'Ramp Job Board')).toBeUndefined();
  });

  it('keeps words that may be the employer’s own', () => {
    for (const name of [
      'Job Board',
      'Careers page',
      'Rubrik Careers',
      'Rubrik Jobs',
      'Skateboard',
    ]) {
      expect(boardNameSaid(name)).toBe(name);
    }
  });

  it('finds an employer by the name of either year’s file (#1065)', () => {
    const year = (...employers: string[]) =>
      indexSponsors(
        buildUscisMap(csv(...employers), '2026-12-24'),
        SPONSOR_ALIASES,
        SPONSOR_BOARDS,
      );
    const older = year('TRIPACTIONS INC', 'ZIPLINE INTL INC');
    const newer = year(
      'NAVAN INC',
      'ZIPLINE INTERNATIONAL INC',
      'OPENAI OPCO LLC',
      'ELISE A I TECHNOLOGIES CORP D B A ELISEAI',
    );
    const found = (index: typeof older, key: string) => matchBoard(index, key, key)?.record.name;
    expect(found(older, 'greenhouse:tripactions')).toBe('TRIPACTIONS INC');
    expect(found(newer, 'greenhouse:tripactions')).toBe('NAVAN INC');
    expect(found(older, 'greenhouse:flyzipline')).toBe('ZIPLINE INTL INC');
    expect(found(newer, 'greenhouse:flyzipline')).toBe('ZIPLINE INTERNATIONAL INC');
    expect(found(newer, 'ashby:openai')).toBe('OPENAI OPCO LLC');
    expect(found(older, 'ashby:openai')).toBeUndefined();
    expect(found(newer, 'ashby:eliseai')).toBe('ELISEAI');
  });

  it('holds board keys as stored, each with a name', () => {
    for (const [key, byCountry] of Object.entries(SPONSOR_BOARDS)) {
      expect(key).toMatch(/^[a-z]+:[a-z0-9._-]+$/);
      const names = Object.values(byCountry);
      expect(names.length, key).toBeGreaterThan(0);
      for (const list of names)
        expect(list.map((n) => normalizeEmployer(n)).join(), key).not.toBe('');
    }
  });
});
