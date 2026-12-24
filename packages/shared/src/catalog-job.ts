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

/**
 * #399: the job's employer's record in open government data on work visas: the USCIS H-1B
 * Employer Data Hub for a job in the US, else the UK register of licensed sponsors for one in
 * GB. Only a match is stored (an employer with no record has none: unknown, never "won't").
 * What the job's own text says is `facets.sponsorship`, and it wins where jobs are read.
 */
export interface EmployerSponsor {
  source: 'uscis_h1b' | 'uk_sponsor_register';
  /** The source's own spelling of the employer matched, so a person sees which one it was. */
  matchedName: string;
  /** US: approved H-1B petitions (initial and continuing) in the fiscal year. */
  approvals?: number;
  /** US: the fiscal year of the file. */
  fiscalYear?: number;
  /** The day the file was published (UK) or downloaded (US), YYYY-MM-DD. */
  asOf: string;
  /**
   * US, #1026: the approvals of the fiscal years before `fiscalYear` whose files are loaded, the
   * oldest first; 0 for a year with no record under the employer's names.
   */
  earlier?: { fiscalYear: number; approvals: number }[];
}

/**
 * #399: what a person's job says about visa sponsorship, combined where it is read from the two
 * stored apart (each written by whatever read it): the job's own text first (`offered` /
 * `not_offered`, from its description), then its employer's record (`EmployerSponsor`). Nothing
 * known is no value: unknown, never "won't".
 */
export type JobSponsorship =
  | { value: 'sponsors' | 'wont_sponsor'; from: 'job_text' }
  | ({ value: 'sponsors'; from: EmployerSponsor['source'] } & Omit<
      EmployerSponsor,
      'source' | 'earlier'
    >);

/** The text's word on sponsorship (`readItFacts`), or none. */
export type TextSponsorship = 'offered' | 'not_offered' | undefined;

/** #399: the text's word, else the employer's record, else nothing (`undefined`). */
export function jobSponsorship(
  text: TextSponsorship,
  employer: EmployerSponsor | undefined,
): JobSponsorship | undefined {
  if (text === 'offered') return { value: 'sponsors', from: 'job_text' };
  if (text === 'not_offered') return { value: 'wont_sponsor', from: 'job_text' };
  if (employer === undefined) return undefined;
  // #1026: the earlier years stay stored: no screen or tool shows them yet.
  const { source, earlier: _earlier, ...record } = employer;
  return { value: 'sponsors', from: source, ...record };
}

/** Where a record is from: the USCIS file for the US, the Home Office register for the UK. */
const RECORD_COUNTRY = { uscis_h1b: 'US', uk_sponsor_register: 'GB' } as const satisfies Record<
  EmployerSponsor['source'],
  string
>;

/**
 * #554: the sponsorship that matters to a person, by the countries they need it in: none without
 * a need; the posting's own word, whose country is the job's, to anyone who needs it somewhere;
 * an employer's record only where they need it in the record's country. What Matches shows, and
 * what it orders by.
 */
export function sponsorshipFor(
  sponsorship: JobSponsorship | undefined,
  needs: ReadonlySet<string>,
): JobSponsorship | undefined {
  if (!sponsorship || needs.size === 0) return undefined;
  if (sponsorship.from === 'job_text') return sponsorship;
  return needs.has(RECORD_COUNTRY[sponsorship.from]) ? sponsorship : undefined;
}

/** #399: the `sponsor` filter's values on a person's jobs; absent hides nothing. */
export const SPONSOR_FILTERS = ['sponsors', 'not_wont'] as const;
export type SponsorFilter = (typeof SPONSOR_FILTERS)[number];

/** #399: whether a job passes the filter: `sponsors` keeps known sponsors only; `not_wont` hides
 * only a job whose text refuses. */
export function passesSponsorFilter(
  sponsorship: JobSponsorship | undefined,
  filter: SponsorFilter | undefined,
): boolean {
  if (filter === 'sponsors') return sponsorship?.value === 'sponsors';
  if (filter === 'not_wont') return sponsorship?.value !== 'wont_sponsor';
  return true;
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
  /** #399: the employer's record on work visas, from the job's `countries` (see the type). */
  sponsor?: EmployerSponsor;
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
