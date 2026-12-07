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

export interface CatalogJob {
  boardKey: string;
  jobId: string;
  // The posting, as a person's job has it (section 8), without the description.
  title: string;
  jobUrl: string;
  applyUrl?: string;
  companyName?: string;
  externalId?: string;
  workplace?: 'onsite' | 'hybrid' | 'remote';
  employmentType?: string;
  salary?: { min?: number; max?: number; currency: string; period: string };
  postedAt?: string;
  contentHash: string;
  locations: { text: string; city?: string; region?: string; country?: string }[];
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
  detail: { state: 'wanted' | 'fetched' | 'not_needed' };
  source: { adapter: string; credit?: string };
  schemaVersion: 1;
}
