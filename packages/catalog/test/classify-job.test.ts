/**
 * #380: one job read as the visit stores it (`createJobReaders`), and read again as a
 * `reclassify` visit does, from what was stored.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { CLASSIFIER_VERSION } from '../src/classify/classify.js';
import { createJobReaders, MAX_LOCATIONS, type ReadableJob } from '../src/classify/job.js';
import { COUNTRY_PACKS } from '../src/classify/packs/countries.js';
import { FIELD_PACKS } from '../src/classify/packs/index.js';
import type { ExtractedJob } from '../src/job.js';
import { SPONSOR_BOARDS } from '../src/sponsor-boards.js';
import { buildUkMap, buildUscisMap, indexSponsors, type SponsorLookup } from '../src/sponsors.js';
import { diffListed, reclassifiedJob } from '../src/visit.js';
import { GB_PLACES, IN_PLACES, PAY_CASES, US_PLACES } from './classify-country-cases.js';
import { loadLabelledSet } from './labelled-set.js';

const readers = createJobReaders();
const NOW = new Date('2026-12-10T07:00:00Z');
const SOURCE = { boardKey: 'greenhouse:acme', adapter: 'greenhouse', employer: 'Acme' };

const listed = (over: Partial<ExtractedJob> = {}): ExtractedJob => ({
  dedupeKey: 'ats:greenhouse:acme:1',
  jobId: 'job-1',
  companyKey: 'greenhouse:acme',
  ats: 'greenhouse',
  externalId: '1',
  title: 'Senior Software Engineer',
  locations: [{ text: 'Bangalore, India' }],
  jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
  method: 'ats_feed',
  ...over,
});

/** The job as a visit with the reader stores it. */
const stored = (job: ExtractedJob): CatalogJob => {
  const [write] = diffListed([job], new Map(), SOURCE, NOW, { classify: readers.read }).writes;
  if (!write) throw new Error('no write');
  return write.job;
};

describe('reading a listed job (#380)', () => {
  it('reads the title, the places and the pay, the feed’s own values first', () => {
    const reading = readers.read(listed(), 'Acme');
    expect(reading).toMatchObject({
      field: 'it',
      family: 'software',
      level: 'senior',
      classifierVersion: CLASSIFIER_VERSION,
      locations: [
        { text: 'Bangalore, India', city: 'Bengaluru', region: 'Karnataka', country: 'IN' },
      ],
      countries: ['IN'],
      remoteCountries: [],
      asListed: { locations: [{ text: 'Bangalore, India' }] },
    });
    // No pack object, and nothing of a pack beyond the values read with it.
    expect(Object.keys(reading).sort()).toEqual(
      [
        'asListed',
        'classifierVersion',
        'countries',
        'family',
        'field',
        'level',
        'locations',
        'occ',
        'remoteCountries',
      ].sort(),
    );
  });

  it('gives one location a place when the feed wrote several in one', () => {
    const reading = readers.read(
      listed({ locations: [{ text: 'New York, NY; London, UK' }] }),
      'Acme',
    );
    expect(reading.locations.map((place) => place.country)).toEqual(['US', 'GB']);
    expect(reading.countries).toEqual(['GB', 'US']);
  });

  const PAIRS = [
    'London, UK; Manchester, UK',
    'Edinburgh, UK; Bristol, UK',
    'Leeds, UK; Glasgow, UK',
    'New York, NY; Austin, TX',
    'Seattle, WA; Boston, MA',
    'Chicago, IL; Denver, CO',
    'San Francisco, CA; Atlanta, GA',
    'Dallas, TX; Miami, FL',
    'Bangalore, India; Pune, India',
    'Hyderabad, India; Chennai, India',
    'Mumbai, India; Delhi, India',
    'Noida, India; Kolkata, India',
  ];

  it('stores at most as many places as a feed may give, once the packs split them', () => {
    // 12 feed places that the packs split into 24 cities.
    const many = PAIRS.map((text) => ({ text }));
    const reading = readers.read({ title: 'Software Engineer', locations: many }, 'Acme');
    expect(reading.locations).toHaveLength(MAX_LOCATIONS);
    expect(new Set(reading.locations.map((place) => place.text)).size).toBe(MAX_LOCATIONS);
    // Past the cap, the first by their text, whatever the feed's order.
    const reversed = readers.read(
      { title: 'Software Engineer', locations: [...many].reverse() },
      'Acme',
    );
    expect(reversed.locations).toEqual(reading.locations);
    // Where the job is still counts every place.
    expect(reading.countries).toEqual(['GB', 'IN', 'US']);
  });

  it('past the cap, keeps the places a pack placed ahead of text alone', () => {
    // 22 places no pack knows, all before "Washington, D.C." by their text.
    const unknown = Array.from({ length: 22 }, (_, i) => `Aachen ${String(i).padStart(2, '0')}`);
    const locations = [
      { text: unknown.slice(0, 11).join('; ') },
      { text: unknown.slice(11).join('; ') },
      { text: 'Washington, D.C.; Zwickau' },
    ];
    const reading = readers.read({ title: 'Software Engineer', locations }, 'Acme');
    expect(reading.locations).toHaveLength(MAX_LOCATIONS);
    expect(reading.locations[0]).toMatchObject({ text: 'Washington, D.C.', country: 'US' });
    expect(reading.locations.slice(1).map((place) => place.text)).toEqual(
      unknown.slice(0, MAX_LOCATIONS - 1),
    );
    const reversed = readers.read(
      { title: 'Software Engineer', locations: [...locations].reverse() },
      'Acme',
    );
    expect(reversed.locations).toEqual(reading.locations);
  });

  it('stores a place the feed lists twice once', () => {
    const twice = readers.read(
      { title: 'Software Engineer', locations: [{ text: 'London, UK' }, { text: 'London, UK' }] },
      'Acme',
    );
    expect(twice.locations).toHaveLength(1);
  });

  it('keeps India’s CTC as the pay’s basis, read from the list’s own text', () => {
    const reading = readers.read(listed({ description: 'CTC: 12-18 LPA' }), 'Acme');
    expect(reading.salary).toEqual({
      min: 1_200_000,
      max: 1_800_000,
      currency: 'INR',
      period: 'year',
      basis: 'ctc',
    });
    expect(reading.asListed?.text).toBe(true);
  });

  it('lets the feed’s workplace, country and pay win over the place text and the description', () => {
    const reading = readers.read(
      listed({
        locations: [{ text: 'Bangalore', country: 'GB' }],
        workplace: 'onsite',
        salary: { min: 50_000, currency: 'GBP', period: 'year' },
        description: 'Fully remote. CTC 25 LPA.',
      }),
      'Acme',
    );
    expect(reading).toMatchObject({
      workplace: 'onsite',
      salary: { min: 50_000, currency: 'GBP', period: 'year' },
      countries: ['GB'],
    });
  });

  it('keeps no copy of the feed’s values when the packs changed nothing', () => {
    const reading = readers.read(
      listed({
        title: 'Account Executive',
        locations: [{ text: 'London', city: 'London', region: 'England', country: 'GB' }],
      }),
      'Acme',
    );
    expect(reading).not.toHaveProperty('asListed');
  });
});

describe('reading a stored job again (#380)', () => {
  const cases: [string, Partial<ExtractedJob>][] = [
    ['places read from text', {}],
    ['several places in one', { locations: [{ text: 'New York, NY; London, UK' }] }],
    [
      'a remote title',
      { title: 'Software Engineer (Remote)', locations: [{ text: 'United States' }] },
    ],
    [
      'the feed’s own values',
      { locations: [{ text: 'Pune', city: 'Pune', country: 'IN' }], workplace: 'hybrid' },
    ],
    ['pay from the list’s text', { description: 'Hybrid role. CTC: 12-18 LPA' }],
    ['unclassified', { title: 'Barista', locations: [] }],
  ];

  it.each(cases)('finds nothing changed in a job it stored itself: %s', (_, over) => {
    const job = stored(listed(over));
    expect(reclassifiedJob(job, readers.reread(job, 'Acme'), NOW)).toBeUndefined();
  });

  it('reads a job stored before #380 from the feed’s values it kept', () => {
    const [write] = diffListed([listed()], new Map(), SOURCE, NOW).writes;
    const old = write?.job as CatalogJob;
    expect(old).toMatchObject({ field: 'unclassified', locations: [{ text: 'Bangalore, India' }] });
    expect(old).not.toHaveProperty('countries');
    const again = reclassifiedJob(old, readers.reread(old, 'Acme'), NOW);
    expect(again).toMatchObject({
      field: 'it',
      family: 'software',
      countries: ['IN'],
      asListed: { locations: [{ text: 'Bangalore, India' }] },
      rev: old.rev + 1,
      dupKey: old.dupKey,
    });
  });

  it('keeps what the list’s text added: it has no text to read again', () => {
    const job = stored(listed({ description: 'Hybrid role. CTC: 12-18 LPA' }));
    // Its title is read again by a classifier that knows more; its places and pay stay.
    const { family: _f, level: _l, ...rest } = job;
    const older: CatalogJob = { ...rest, field: 'unclassified' };
    const reading = readers.reread(older, 'Acme');
    expect(reading).toMatchObject({
      field: 'it',
      workplace: 'hybrid',
      salary: job.salary,
      locations: job.locations,
      asListed: job.asListed,
    });
  });
});

describe('reclassifiedJob (#380)', () => {
  const job = (): CatalogJob => ({
    ...stored(listed()),
    rev: 4,
    detail: { state: 'fetched' },
    descriptionHash: 'd'.repeat(32),
    facets: { skills: ['go'] },
    repostOf: 'job-0',
    repostSeenAt: '2026-12-09T07:00:00.000Z',
  });

  it('writes nothing for the same result, a new version alone included', () => {
    const same = job();
    expect(reclassifiedJob(same, readers.reread(same, 'Acme'), NOW)).toBeUndefined();
    expect(
      reclassifiedJob(same, { ...readers.reread(same, 'Acme'), classifierVersion: 99 }, NOW),
    ).toBeUndefined();
  });

  it('raises rev, keeps dupKey, the description, its facts and the repost link', () => {
    const old = job();
    const next = reclassifiedJob(
      old,
      { ...readers.reread(old, 'Acme'), family: 'data', level: 'lead', classifierVersion: 2 },
      NOW,
    );
    expect(next).toEqual({
      ...old,
      family: 'data',
      level: 'lead',
      classifierVersion: 2,
      rev: 5,
      changedAt: NOW.toISOString(),
    });
  });

  it('lets a list visit with the text correct what a reclassify visit read without it', () => {
    // A Lever job stored before the packs (version 0, the feed's values only).
    const lever = listed({
      title: 'Software Engineer',
      locations: [{ text: 'Bengaluru, India' }],
      description: 'Hybrid role. CTC: 12-18 LPA',
    });
    const [first] = diffListed([lever], new Map(), SOURCE, NOW).writes;
    const v0 = first?.job as CatalogJob;
    expect(v0.classifierVersion).toBe(0);
    // The reclassify visit has no text: it/software at the deployed version, no pay, no workplace.
    const reclassified = reclassifiedJob(v0, readers.reread(v0, 'Acme'), NOW) as CatalogJob;
    expect(reclassified).toMatchObject({
      field: 'it',
      family: 'software',
      classifierVersion: CLASSIFIER_VERSION,
    });
    expect(reclassified.salary).toBeUndefined();
    // The next list visit has the text: it rewrites the job though the versions are the same.
    const diff = diffListed([lever], new Map([[reclassified.jobId, reclassified]]), SOURCE, NOW, {
      classify: readers.read,
    });
    expect(diff.writes).toEqual([]);
    expect(diff.reclassified[0]).toMatchObject({
      workplace: 'hybrid',
      salary: { basis: 'ctc' },
      rev: reclassified.rev + 1,
    });
  });

  it('asks for the description of a job a new reading moves into a launched field', () => {
    const plain = {
      ...job(),
      field: 'unclassified',
      detail: { state: 'not_needed' },
    } as CatalogJob;
    const { family: _f, level: _l, grade: _g, ...unread } = plain;
    const wants = (field: string) => field === 'it';
    const moved = reclassifiedJob(unread as CatalogJob, readers.reread(plain, 'Acme'), NOW, wants);
    expect(moved?.detail).toEqual({ state: 'wanted' });
    // Never the reverse. #381: the old field's facts go, and a fetched description is read
    // again for the launched field's.
    const fetched = {
      ...(unread as CatalogJob),
      detail: { state: 'fetched' as const },
      facets: { skills: ['go'] },
    };
    const refetched = reclassifiedJob(fetched, readers.reread(plain, 'Acme'), NOW, wants);
    // Its text still served meanwhile (`kept`).
    expect(refetched?.detail).toEqual({ state: 'wanted', kept: true });
    expect(refetched).not.toHaveProperty('facets');
    // A try count goes with it; one given up is not asked again.
    const tried = { ...fetched, detail: { state: 'fetched' as const, tries: 1 } };
    expect(reclassifiedJob(tried, readers.reread(plain, 'Acme'), NOW, wants)?.detail).toEqual({
      state: 'wanted',
      kept: true,
      tries: 1,
    });
    const givenUp = { ...fetched, detail: { state: 'fetched' as const, tries: 3 } };
    expect(reclassifiedJob(givenUp, readers.reread(plain, 'Acme'), NOW, wants)?.detail).toEqual({
      state: 'fetched',
      tries: 3,
    });
    // A kept job moved out of a launched field goes back to fetched with its tries.
    const keptTried = {
      ...fetched,
      detail: { state: 'wanted' as const, kept: true as const, tries: 2 },
    };
    expect(
      reclassifiedJob(keptTried, readers.reread(plain, 'Acme'), NOW, () => false)?.detail,
    ).toEqual({ state: 'fetched', tries: 2 });
    // Into a field not launched: it stays fetched, without the old facts.
    const kept = reclassifiedJob(fetched, readers.reread(plain, 'Acme'), NOW, () => false);
    expect(kept?.detail).toEqual({ state: 'fetched' });
    expect(kept).not.toHaveProperty('facets');
    const wanted = { ...(unread as CatalogJob), detail: { state: 'wanted' as const } };
    expect(
      reclassifiedJob(wanted, readers.reread(plain, 'Acme'), NOW, () => false)?.detail,
    ).toEqual({ state: 'wanted' });
  });

  it('compares a few thousand unchanged jobs of a list with text quickly', {
    timeout: 60_000,
  }, () => {
    const jobs = Array.from({ length: 3000 }, (_, i) =>
      listed({
        jobId: `job-${i}`,
        externalId: String(i),
        jobUrl: `https://boards.greenhouse.io/acme/jobs/${i}`,
        description: 'Hybrid role. CTC: 12-18 LPA',
      }),
    );
    const options = { classify: readers.read };
    const stored = new Map(
      diffListed(jobs, new Map(), SOURCE, NOW, options).writes.map((w) => [w.job.jobId, w.job]),
    );
    const started = performance.now();
    const diff = diffListed(jobs, stored, SOURCE, NOW, options);
    const ms = performance.now() - started;
    expect(diff).toMatchObject({ unchanged: 3000, reclassified: [], unread: 0 });
    // Reading each job (the classifier, which every visit runs anyway) and the compare: measured
    // at about the numbers in the PR; a wide bound, not a benchmark.
    expect(ms).toBeLessThan(30_000);
  });

  it('removes what the new reading no longer gives', () => {
    const old = {
      ...job(),
      grade: 'L5',
      remoteCountries: ['IN'],
      workplace: 'remote',
    } as CatalogJob;
    const { grade: _g, remoteCountries: _r, workplace: _w, ...without } = old;
    const next = reclassifiedJob(old, readers.reread(without as CatalogJob, 'Acme'), NOW);
    expect(next).not.toHaveProperty('grade');
    expect(next).not.toHaveProperty('workplace');
    // The job is no longer remote: its remote countries go too.
    expect(next).not.toHaveProperty('remoteCountries');
    expect(next?.facets).toEqual({ skills: ['go'] });
  });
});

/**
 * `CLASSIFIER_VERSION` is stored with every job, and the reclassify script queues the boards
 * whose jobs were read with another. So it must go up whenever what a job gets changes. This
 * fingerprint of the answers on the labelled set and the country cases catches a change that
 * forgot to: when it fails, raise `CLASSIFIER_VERSION` (packages/catalog/src/classify/classify.ts)
 * and put the new version and fingerprint here, in the same PR.
 */
const FINGERPRINTS: Readonly<Record<number, string>> = {
  1: 'd62113ef2995baec',
  // #482: every part of a field that names several places; known places first past the cap.
  2: 'd32f7e0e2e227100',
  // #379: engineering managers and engineering team leads are IT (the maintainer's ruling).
  3: 'dd585c887e8e3d05',
  // #515: rules for IT titles dev's seed boards left unclassified.
  4: 'd837e263e08aebc9',
  // #379's scope ruling: solutions architects and professional-services engineers are software.
  5: '830ce75115c8c0db',
  // #566: a cloud's solutions architect refuses nearly the same words as software's.
  6: '39b5bf3cd721e1b7',
  // #379: an architect of a named technology (Salesforce, Java, Workday) is software.
  7: '7ed63b5f16d50836',
  // #398: titles India's boards write (a named technology's technical lead, SIEM, analytics lead).
  8: 'c1438283a14f89f9',
  // #799: "Staff" is a level before more roles ("Staff DevOps Engineer"), and so is "Staff+".
  9: 'e86edeb4eecfae87',
  // #892: "Staff" that starts an IT title is a level before any role of the ladder.
  10: '6e43ba1c86f2ab7a',
  // #1004: a nurse on "NOC" shift, and weld, fire, substation and materials managers, are not IT.
  11: '2e92470dc8b2d282',
  // #1005: developers of named technologies, network operations engineers, game programmers.
  12: '989c25b6f98bd183',
  // #1008: "Sr.Staff" is a level; a chip's NoC is not IT.
  13: '4ed28098f56543f5',
  // #1169: "Senior/Staff" is the higher of two levels, not "Senior Staff".
  14: '1286068e5ff3ee1a',
  // #1178: a bank's vice president is a grade; "Staff" after the role is read.
  15: '1286068e5ff3ee1a',
  // #1180: a build engineer is IT only with a word of software.
  16: '29fb3f35f8274507',
  // #1182: managers of suppliers', sourcing and circuit board engineering are not IT.
  17: '7467c11b4841b98d',
  // #1184: names of software jobs that were left out.
  18: '974ad2b1bb837768',
  // #1186: "Staff Engineer, Backend" is read as "Engineer, Backend".
  19: 'a3c47fea4ff1812c',
  // #1188: more names of software jobs that were left out.
  20: '943f6b9dfaa68cfe',
  // #1190: research engineers and scientists whose title names AI work.
  21: '477d4a06f8a0cc6c',
  // #1192: roles of any field whose title names software work.
  22: '2694d6f6f60ffef1',
  // #1194: guards' security operations centres; "Staff" before "back end".
  23: '1623420c4c1748ed',
  // #1196: places the packs could not read: towns beside their state's code, and the country first.
  24: 'd090fc6da33f8c02',
  25: 'd090fc6da33f8c02',
  26: 'd090fc6da33f8c02',
};

/**
 * One spelling of a value, whatever order its keys were written in: a harmless reorder is no
 * change. Patterns by their source, functions by their code, maps and sets by their entries.
 */
function canonical(value: unknown): unknown {
  if (value instanceof RegExp) return `/${value.source}/${value.flags}`;
  if (typeof value === 'function') return `fn:${value.toString()}`;
  if (value instanceof Map) return ['Map', [...value.entries()].map(canonical)];
  if (value instanceof Set) return ['Set', [...value].map(canonical)];
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

describe('the employer’s sponsor record in the reading (#399)', () => {
  const USCIS_HEADER =
    '"Fiscal Year",Employer,"Initial Approval","Initial Denial","Continuing Approval","Continuing Denial",NAICS,"Tax ID",State,City,ZIP';
  const usMap = (approvals: number) =>
    indexSponsors(
      buildUscisMap(
        [USCIS_HEADER, `2025,"ACME INC",${approvals},0,0,0,54,1,NY,NEW YORK,10001`].join('\n'),
        '2026-12-13',
      ),
    );
  const gbMap = indexSponsors(
    buildUkMap(
      'Organisation Name,Town/City,County,Type & Rating,Route\nAcme Limited,London,,Worker (A rating),Skilled Worker',
      '2026-12-11',
    ),
  );
  let lookup: SponsorLookup | undefined = { us: usMap(5), gb: gbMap };
  const sponsored = createJobReaders({ sponsors: () => lookup });
  const inUs = listed({ locations: [{ text: 'New York, NY', city: 'New York', country: 'US' }] });
  const record = (approvals: number) => ({
    source: 'uscis_h1b',
    matchedName: 'ACME INC',
    approvals,
    fiscalYear: 2025,
    asOf: '2026-12-13',
  });
  const plain = () => {
    const [write] = diffListed([inUs], new Map(), SOURCE, NOW, { classify: readers.read }).writes;
    return { ...(write?.job as CatalogJob), rev: 3 };
  };

  it('reads the employer’s record for the job’s countries, listed and stored alike', () => {
    lookup = { us: usMap(5), gb: gbMap };
    expect(sponsored.read(inUs, 'Acme').sponsor).toEqual(record(5));
    expect(sponsored.reread(plain(), 'Acme').sponsor).toEqual(record(5));
    const inGb = listed({ locations: [{ text: 'London', city: 'London', country: 'GB' }] });
    expect(sponsored.read(inGb, 'Acme').sponsor).toEqual({
      source: 'uk_sponsor_register',
      matchedName: 'Acme Limited',
      asOf: '2026-12-11',
    });
    // India: neither source speaks for it.
    expect(sponsored.read(listed(), 'Acme')).not.toHaveProperty('sponsor');
    // No source loaded yet: no answer, and the classification as without one.
    lookup = undefined;
    expect(sponsored.read(inUs, 'Acme')).toEqual({
      ...readers.read(inUs, 'Acme'),
      sponsorUnread: true,
    });
  });

  it('gives a job of a board with no name its reviewed employer’s record (#623)', () => {
    const snowflake = indexSponsors(
      buildUscisMap(
        [USCIS_HEADER, '2025,"SNOWFLAKE INC",5,0,0,0,54,1,CA,SAN MATEO,94402'].join('\n'),
        '2026-12-13',
      ),
      {},
      SPONSOR_BOARDS,
    );
    lookup = { us: snowflake };
    // Ashby's feed: no company on the job, no name on the board.
    const source = { boardKey: 'ashby:snowflake', adapter: 'ashby' };
    const options = { classify: sponsored.read, reread: sponsored.reread };
    const found = { ...record(5), matchedName: 'SNOWFLAKE INC' };
    const [write] = diffListed([inUs], new Map(), source, NOW, options).writes;
    const added = write?.job as CatalogJob;
    expect(added.sponsor).toEqual(found);
    // Stored before the fix: a list visit's rewrite and a reclassify visit each add it, and the
    // job's key (which names the board) stays.
    const { sponsor: _, ...before } = added;
    const again = diffListed([inUs], new Map([[before.jobId, before]]), source, NOW, options);
    expect(again.writes).toEqual([]);
    expect(again.reclassified.map((job) => [job.sponsor, job.dupKey])).toEqual([
      [found, before.dupKey],
    ]);
    const reading = sponsored.reread(before, 'ashby:snowflake');
    expect(reclassifiedJob(before, reading, NOW)?.sponsor).toEqual(found);
  });

  it('keeps a stored record while its source is unread, and gives a new job none', () => {
    lookup = { us: usMap(5) };
    const old = plain();
    const first = reclassifiedJob(old, sponsored.reread(old, 'Acme'), NOW) as CatalogJob;
    expect(first.sponsor).toEqual(record(5));
    // A cold container whose read of the US file failed: nothing to write, nothing lost.
    lookup = { unread: ['us'] };
    expect(reclassifiedJob(first, sponsored.reread(first, 'Acme'), NOW)).toBeUndefined();
    const [write] = diffListed([inUs], new Map(), SOURCE, NOW, { classify: sponsored.read }).writes;
    expect(write?.job).not.toHaveProperty('sponsor');
    expect(write?.job).not.toHaveProperty('sponsorUnread');
  });

  it('keeps a stored record through a list visit while its source is unread, changed or not', () => {
    lookup = { us: usMap(5) };
    const old = reclassifiedJob(plain(), sponsored.reread(plain(), 'Acme'), NOW) as CatalogJob;
    lookup = { unread: ['us'] };
    const same = diffListed([inUs], new Map([[old.jobId, old]]), SOURCE, NOW, {
      classify: sponsored.read,
      reread: sponsored.reread,
    });
    expect(same.writes).toEqual([]);
    expect(same.reclassified).toEqual([]);
    const retitled = { ...inUs, title: `${inUs.title} II` };
    const [changed] = diffListed([retitled], new Map([[old.jobId, old]]), SOURCE, NOW, {
      classify: sponsored.read,
      reread: sponsored.reread,
    }).writes;
    expect(changed?.kind).toBe('changed');
    expect(changed?.job.sponsor).toEqual(record(5));
  });

  it('never puts back an older file’s record over a newer one', () => {
    const usYear = (fiscalYear: number, approvals: number) =>
      indexSponsors({
        source: 'uscis_h1b',
        country: 'US',
        fiscalYear,
        asOf: '2026-12-13',
        employers: { acme: { name: 'ACME INC', approvals } },
      });
    lookup = { us: usYear(2026, 9) };
    const newer = reclassifiedJob(plain(), sponsored.reread(plain(), 'Acme'), NOW) as CatalogJob;
    expect(newer.sponsor).toMatchObject({ fiscalYear: 2026, approvals: 9 });
    // Another container, still on the 2025 file.
    lookup = { us: usYear(2025, 5) };
    expect(reclassifiedJob(newer, sponsored.reread(newer, 'Acme'), NOW)).toBeUndefined();
  });

  it('never takes away a newer file’s record from a container on an older file', () => {
    lookup = {
      us: indexSponsors({
        source: 'uscis_h1b',
        country: 'US',
        fiscalYear: 2026,
        asOf: '2026-12-13',
        employers: { acme: { name: 'ACME INC', approvals: 9 } },
      }),
    };
    const newer = reclassifiedJob(plain(), sponsored.reread(plain(), 'Acme'), NOW) as CatalogJob;
    // The 2025 file has no Acme at all.
    lookup = {
      us: indexSponsors({
        source: 'uscis_h1b',
        country: 'US',
        fiscalYear: 2025,
        asOf: '2026-01-02',
        employers: {},
      }),
    };
    expect(reclassifiedJob(newer, sponsored.reread(newer, 'Acme'), NOW)).toBeUndefined();
    const [changed] = diffListed(
      [{ ...inUs, title: `${inUs.title} II` }],
      new Map([[newer.jobId, newer]]),
      SOURCE,
      NOW,
      { classify: sponsored.read, reread: sponsored.reread },
    ).writes;
    expect(changed?.job.sponsor).toMatchObject({ fiscalYear: 2026 });
  });

  it('matches a one-word employer wherever the job is: USCIS names the filing state', () => {
    lookup = { us: usMap(5) };
    const inCa = listed({
      locations: [{ text: 'San Jose, CA', city: 'San Jose', region: 'CA', country: 'US' }],
    });
    // usMap's Acme filed from NY only; its job in California is still its own.
    expect(sponsored.read(inCa, 'Acme').sponsor).toEqual(record(5));
  });

  it('stores it on a new job, as the other attributes of the reading', () => {
    lookup = { us: usMap(5) };
    const [write] = diffListed([inUs], new Map(), SOURCE, NOW, { classify: sponsored.read }).writes;
    expect(write?.job.sponsor).toEqual(record(5));
  });

  it('rewrites an unchanged listed job whose record alone changed, rev up (a list visit)', () => {
    lookup = { us: usMap(5) };
    const old = plain();
    const diff = diffListed([inUs], new Map([[old.jobId, old]]), SOURCE, NOW, {
      classify: sponsored.read,
      reread: sponsored.reread,
    });
    expect(diff.writes).toEqual([]);
    expect(diff.reclassified).toEqual([
      { ...old, sponsor: record(5), rev: old.rev + 1, changedAt: NOW.toISOString() },
    ]);
    // Read again with the same record: nothing to write.
    const again = diff.reclassified[0] as CatalogJob;
    expect(
      diffListed([inUs], new Map([[again.jobId, again]]), SOURCE, NOW, {
        classify: sponsored.read,
        reread: sponsored.reread,
      }).reclassified,
    ).toEqual([]);
  });

  it('rewrites a stored job whose record changed after a refresh, or is gone (a reclassify visit)', () => {
    lookup = { us: usMap(5) };
    const old = plain();
    const first = reclassifiedJob(old, sponsored.reread(old, 'Acme'), NOW) as CatalogJob;
    expect(first).toEqual({
      ...old,
      sponsor: record(5),
      rev: old.rev + 1,
      changedAt: NOW.toISOString(),
    });
    expect(reclassifiedJob(first, sponsored.reread(first, 'Acme'), NOW)).toBeUndefined();
    // The next fiscal year's file: a new count.
    lookup = { us: usMap(9) };
    const second = reclassifiedJob(first, sponsored.reread(first, 'Acme'), NOW) as CatalogJob;
    expect(second.sponsor).toEqual(record(9));
    expect(second.rev).toBe(first.rev + 1);
    // No longer in the file: the record is taken off.
    lookup = {};
    const third = reclassifiedJob(second, sponsored.reread(second, 'Acme'), NOW) as CatalogJob;
    expect(third).not.toHaveProperty('sponsor');
    expect(third.rev).toBe(second.rev + 1);
  });
});

describe('the classifier version (#380)', () => {
  // The table is parsed on the first read (a few seconds on a slow runner).
  it('goes up with any change to what a title, a place or a pay gets', { timeout: 60_000 }, () => {
    const hash = createHash('sha256');
    const add = (value: unknown) => {
      hash.update(JSON.stringify(canonical(value)));
      hash.update('\n');
    };
    // What the packs and the title table hold, so a change outside the cases below counts too.
    // Hashed here only; never stored or sent.
    add(FIELD_PACKS);
    add(COUNTRY_PACKS);
    hash.update(readFileSync(new URL('../src/classify/titles.generated.json', import.meta.url)));
    const read = (job: ReadableJob) => {
      const { classifierVersion: _, ...reading } = readers.read(job, 'Acme');
      add(reading);
    };
    for (const row of loadLabelledSet()) read({ title: row.title, locations: [] });
    for (const place of [...US_PLACES, ...GB_PLACES, ...IN_PLACES]) {
      read({ title: 'Software Engineer', locations: [{ text: place.text }] });
    }
    // Fields that name several places (#482): each part, the ones no pack knows, and the cap.
    for (const text of [
      'New York, NY; London, UK; Berlin, Germany',
      'Remote - US/Canada',
      'Remote - The Hague / London, UK',
      'Hybrid - Bengaluru, IN / Pune',
      'London, UK; EC1A 1BB; 12 Example Street',
    ]) {
      read({ title: 'Software Engineer', locations: [{ text }] });
    }
    read({
      title: 'Software Engineer',
      locations: [
        { text: Array.from({ length: 15 }, (_, i) => `Aachen ${i}`).join('; ') },
        { text: Array.from({ length: 15 }, (_, i) => `Bremen ${i}`).join('; ') },
        { text: 'Washington, D.C.; Austin, TX; Zwickau' },
      ],
    });
    for (const pay of PAY_CASES) {
      read({
        title: 'Software Engineer',
        locations: pay.countries.map((country) => ({ text: country, country })),
        description: pay.text,
      });
    }
    expect({ version: CLASSIFIER_VERSION, fingerprint: hash.digest('hex').slice(0, 16) }).toEqual({
      version: CLASSIFIER_VERSION,
      fingerprint: FINGERPRINTS[CLASSIFIER_VERSION],
    });
  });
});
