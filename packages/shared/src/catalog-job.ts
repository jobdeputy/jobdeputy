/**
 * #369 (0034, data-model section 20): one posting in the shared catalog, as `catalog-jobs`
 * stores it. The type lives here so the visit's rules (`packages/catalog`) and the repository
 * (`packages/db`) share one definition; neither package depends on the other.
 */

export type JobField = 'it' | 'unclassified';
export type JobLevel =
  | 'intern'
  | 'junior'
  | 'mid'
  | 'senior'
  | 'lead'
  | 'principal'
  | 'manager'
  | 'director'
  | 'executive';

/** A job's place: as the feed gave it, or (#380) as the country packs read it. */
export interface CatalogPlace {
  text: string;
  city?: string;
  region?: string;
  country?: string;
}

/**
 * A job's pay, as written, never converted. #380: `basis: 'ctc'` when the pay was read from
 * India's "CTC" or "LPA" (the cost to the company, not the take-home pay).
 */
export interface CatalogSalary {
  min?: number;
  max?: number;
  currency: string;
  period: string;
  basis?: 'ctc';
}

/**
 * #380: what the feed itself gave of the values the packs read, kept only on a job where the
 * packs changed one of them, so a reclassify run can read the job again exactly as its visit
 * did, without a request to the site. Absent: the job's own `locations`, `workplace`,
 * `employmentType` and `salary` are the feed's. Never published.
 */
export interface CatalogAsListed {
  locations: CatalogPlace[];
  workplace?: 'onsite' | 'hybrid' | 'remote';
  employmentType?: string;
  salary?: CatalogSalary;
  /**
   * The list's own description changed what was read (the workplace, the places a remote job is
   * open to, or the pay). A reclassify run has no text, so it keeps those values as stored.
   */
  text?: true;
}

export interface CatalogJob {
  boardKey: string;
  jobId: string;
  // The posting, as a person's job has it (section 8), without the description. #380: the
  // workplace, job type, pay and places are what the classifier read, the feed's own first.
  title: string;
  jobUrl: string;
  applyUrl?: string;
  companyName?: string;
  externalId?: string;
  workplace?: 'onsite' | 'hybrid' | 'remote';
  employmentType?: string;
  salary?: CatalogSalary;
  postedAt?: string;
  /** #381: the posting's own revision, from a feed that gives one (Greenhouse's `updated_at`). */
  revisedAt?: string;
  contentHash: string;
  locations: CatalogPlace[];
  /** #380: the feed's own values, where the packs changed them (see the type). */
  asListed?: CatalogAsListed;
  /** Where the job is (ISO 3166-1 alpha-2). None known: the job is not published. */
  countries?: string[];
  /** Where a remote job is open. */
  remoteCountries?: string[];
  // Classification (#376 and later).
  field: JobField;
  family?: string;
  occ: { onet?: string; isco?: string; method: string; confidence: number };
  level?: JobLevel;
  grade?: string;
  facets?: Record<string, unknown>;
  classifierVersion: number;
  // Lifecycle.
  firstSeenAt: string;
  changedAt: string;
  rev: number;
  closedAt?: string;
  closedReason?: string;
  /** Epoch seconds, 14 days after `closedAt`; removed when the job reopens. */
  ttl?: number;
  /** The job this one reposts (0018); `firstSeenAt` is then that job's. */
  repostOf?: string;
  /** On a repost: when it was itself first seen, to restore if the two are unlinked. */
  repostSeenAt?: string;
  dupKey: string;
  descriptionHash?: string;
  /**
   * `goneAt` (#381): when its posting answered 404 or 410 though the board still lists it.
   * `triedAt`, `tries` (#381): when a wanted text last failed, so the next visit tries the
   * others first, and how many visits it failed in (at `TEXT_TRIES` it is waited for no more).
   * `kept` (#381): wanted again only to read its facts for a new field, its stored text still
   * the job's and still served. #517: those facts are read from the stored file, never the
   * posting; only a job whose file is missing has its posting read again (then as plain `wanted`).
   * `stale` (#517): with `wanted`, a revision of the posting (`revisedAt`) alone: the text stored
   * before is still the job's and still served, while the new one is waited for. Storing the new
   * text clears it; a posting found gone stops serving it (`goneAt`). Its tries are carried, and
   * a fetch given up leaves it `fetched`, still `stale` (the text served is an earlier one's).
   * `settledAt` (#517): with `fetched`, the visit's time when a person's request was answered
   * by it (its text stored, or none while one stored before stays), so a delivery again of the
   * same visit does not read the posting twice.
   */
  detail: {
    state: 'wanted' | 'fetched' | 'not_needed';
    kept?: true;
    stale?: true;
    goneAt?: string;
    settledAt?: string;
    triedAt?: string;
    tries?: number;
  };
  source: { adapter: string; credit?: string };
  schemaVersion: 1;
}
