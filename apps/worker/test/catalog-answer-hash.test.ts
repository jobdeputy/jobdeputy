import {
  contentHash,
  diffListed,
  type ExtractedJob,
  type JobReading,
  reclassifiedJob,
} from '@jobdeputy/catalog';
import { createJobReaders } from '@jobdeputy/catalog/classify';
import type { CatalogJob } from '@jobdeputy/db';
import { describe, expect, it } from 'vitest';
import { postingsFromCatalog } from '../src/jobs/catalog-answer.js';

const READERS = createJobReaders();
const SOURCE = { boardKey: 'greenhouse:acme', adapter: 'greenhouse', employer: 'Acme' };
const BOARD = { ats: 'greenhouse', slug: 'acme' } as const;
const NOW = new Date('2026-12-10T00:00:00Z');

/** A job as a crawl reads it from the feed. */
const feed = (id: string, over: Partial<ExtractedJob>): ExtractedJob => ({
  dedupeKey: `ats:greenhouse:acme:${id}`,
  jobId: `job-${id}`,
  companyKey: 'greenhouse:acme',
  ats: 'greenhouse',
  externalId: id,
  title: 'Software Engineer',
  locations: [{ text: 'London, UK' }],
  jobUrl: `https://boards.greenhouse.io/acme/jobs/${id}`,
  method: 'ats_feed',
  ...over,
});

/** The catalog's job after a visit read it with the classifier. */
const stored = (job: ExtractedJob): CatalogJob => {
  const [write] = diffListed([job], new Map(), SOURCE, NOW, { classify: READERS.read }).writes;
  if (!write) throw new Error('no write');
  // As DynamoDB gives it back: a map's keys need not keep their order.
  return JSON.parse(JSON.stringify(write.job)) as CatalogJob;
};

const CASES: [string, Partial<ExtractedJob>, (job: CatalogJob) => boolean][] = [
  [
    'a feed place the packs split in two',
    { locations: [{ text: 'New York, NY; London, UK' }] },
    (job) => job.locations.length === 2,
  ],
  [
    'a workplace read from the title',
    { title: 'Software Engineer (Remote)', locations: [{ text: 'United States' }] },
    (job) => job.workplace === 'remote',
  ],
  [
    'a job type read from the title',
    { title: 'Software Engineering Intern' },
    (job) => job.employmentType !== undefined,
  ],
  [
    'pay read from the list’s text',
    {
      title: 'Software Engineer',
      locations: [{ text: 'Bengaluru, India' }],
      description: 'Hybrid role. CTC: 12-18 LPA',
    },
    (job) => job.salary?.basis === 'ctc',
  ],
];

describe('a person’s posting from the catalog is a crawl’s (#380)', () => {
  it.each(CASES)('hashes %s as a crawl does', (_name, over, read) => {
    const crawl = feed('1', over);
    const job = stored(crawl);
    // The reading did change what is stored: else the case proves nothing.
    expect(read(job)).toBe(true);
    const [posting] = postingsFromCatalog([job], BOARD);
    const { description: _d, ...listed } = crawl;
    expect(posting?.contentHash).toBe(contentHash(listed as ExtractedJob));
    expect(posting?.locations).toEqual(crawl.locations);
    expect(posting?.workplace).toBe(crawl.workplace);
    expect(posting?.employmentType).toBe(crawl.employmentType);
    expect(posting?.salary).toEqual(crawl.salary);
  });

  it('keeps the hash when the job is classified again', () => {
    for (const [, over] of CASES) {
      const job = stored(feed('2', over));
      const before = postingsFromCatalog([job], BOARD)[0]?.contentHash;
      // A reading as a later version might give (another family), read from what was stored.
      const reading: JobReading = {
        ...READERS.reread(job, 'Acme'),
        field: 'it',
        family: 'data',
        classifierVersion: 99,
      };
      const after = reclassifiedJob(job, reading, NOW);
      expect(after).toBeDefined();
      expect(postingsFromCatalog([after as CatalogJob], BOARD)[0]?.contentHash).toBe(before);
    }
  });
});

describe('a person’s posting carries the catalog job’s sponsorship (#399)', () => {
  const record = {
    source: 'uscis_h1b' as const,
    matchedName: 'ACME INC',
    approvals: 4,
    fiscalYear: 2023,
    asOf: '2026-12-11',
  };
  const posting = (over: Partial<CatalogJob>) => {
    const [one] = postingsFromCatalog([{ ...stored(feed('1', {})), ...over }], BOARD);
    if (!one) throw new Error('no posting');
    return one;
  };

  it('carries the employer’s record, and the text’s word where the catalog read one, never clearing it', () => {
    const read = posting({ facets: { sponsorship: 'not_offered' }, sponsor: record });
    expect(read).toMatchObject({
      sponsorshipText: 'not_offered',
      employerSponsor: record,
      employerSponsorRead: true,
    });
    // Never cleared from a catalog answer: its text may be cut, and a whole text's word stays.
    expect(read).not.toHaveProperty('sponsorshipTextRead');
    expect(posting({ facets: { skills: [] } })).not.toHaveProperty('sponsorshipTextRead');
  });

  it('never says the text was read when the catalog did not read it (no facets)', () => {
    const plain = posting({ sponsor: record });
    expect(plain).not.toHaveProperty('sponsorshipText');
    expect(plain).not.toHaveProperty('sponsorshipTextRead');
    expect(plain.employerSponsor).toEqual(record);
  });

  it('says the catalog was looked in, so no record takes away a stored one; never in the hash', () => {
    const plain = posting({});
    expect(plain).not.toHaveProperty('employerSponsor');
    expect(plain.employerSponsorRead).toBe(true);
    expect(posting({ sponsor: record }).contentHash).toBe(plain.contentHash);
  });
});
