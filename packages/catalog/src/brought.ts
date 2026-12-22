import type { CatalogJob } from '@jobdeputy/shared';
import { boardKey } from './boards.js';
import { NEVER_READ } from './never-read.js';
import { ADAPTER_SITES } from './owned-hosts.js';
import { catalogJobId, linkTarget } from './resolve.js';

/**
 * #385 (decision 0034 §9, docs/flows/catalog.md "Jobs people bring themselves"): a job a person
 * brought (its pasted text, or #386 one their assistant handed over) looked for in the catalog,
 * by employer, title and place, with no AI and no request to any site; and, when it matches
 * nothing, the site it came from as `MISSING#<host>` counts it. Pure: the worker reads the tables.
 */

/** A board to look in, and how it was chosen. */
export interface BroughtBoard {
  boardKey: string;
  /** The catalog's ID of the posting the person's link names. */
  jobId?: string;
  /**
   * Chosen by the employer's name, not by the link: used only when the board's own name is the
   * employer's (a slug alone could be another company's).
   */
  byName: boolean;
}

/** Platforms whose boards are keyed by a slug that is often the employer's name. */
const NAMED_PLATFORMS = ['greenhouse', 'lever', 'ashby', 'workable'] as const;

/**
 * The posting an employer's own page names: the platform's embed puts the posting's ID in the
 * page's address (`acme.com/careers?gh_jid=4001002`), which names no board.
 */
const EMBEDDED_POSTINGS = [
  { ats: 'greenhouse', param: 'gh_jid', id: /^\d{1,20}$/ },
  {
    ats: 'ashby',
    param: 'ashby_jid',
    id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  },
] as const;

function embeddedPosting(
  link: string | undefined,
): { ats: 'greenhouse' | 'ashby'; job: string } | undefined {
  if (link === undefined || !URL.canParse(link)) return undefined;
  const params = new URL(link).searchParams;
  for (const { ats, param, id } of EMBEDDED_POSTINGS) {
    const job = params.get(param)?.toLowerCase();
    if (job !== undefined && id.test(job)) return { ats, job };
  }
  return undefined;
}

/** Lowercase letters (with their marks) and digits of any script, single spaces. */
export function cleanedName(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+#]+/gu, ' ')
    .trim();
}

/**
 * The boards to look in: the one the person's link names, else the boards on the slug
 * platforms keyed by the employer's name, joined and dashed (`acmerobotics`, `acme-robotics`).
 * An employer's own page that names its posting (`embeddedPosting`) is looked for on that
 * platform alone, by the posting: never another job by its title.
 */
export function broughtBoards(link: string | undefined, companyName: string): BroughtBoard[] {
  if (link !== undefined) {
    let target: ReturnType<typeof linkTarget>;
    try {
      target = linkTarget(new URL(link));
    } catch {
      target = undefined;
    }
    if (target !== undefined && target !== 'never_read') {
      return [
        {
          boardKey: target.boardKey,
          ...(target.jobId !== undefined ? { jobId: target.jobId } : {}),
          byName: false,
        },
      ];
    }
  }
  // Accents dropped as slugs drop them; a name with any other letter guesses no slug.
  const words = cleanedName(companyName.normalize('NFKD').replace(/\p{M}/gu, '')).split(' ');
  if (words.some((w) => !/^[a-z0-9]+$/.test(w))) return [];
  // "Acme, Inc." is usually the board `acme`: tried too, its name checked as always.
  const plain = withoutSuffix(words);
  const slugs = [
    ...new Set([words.join(''), words.join('-'), plain.join(''), plain.join('-')]),
  ].filter((slug) => slug !== '');
  const posting = embeddedPosting(link);
  if (posting !== undefined) {
    return slugs.map((slug) => {
      const ref = { ats: posting.ats, slug, job: posting.job };
      const key = boardKey(ref);
      const jobId = catalogJobId(key, ref);
      return { boardKey: key, ...(jobId !== undefined ? { jobId } : {}), byName: true };
    });
  }
  return NAMED_PLATFORMS.flatMap((ats) =>
    slugs.map((slug) => ({
      boardKey: boardKey(ats === 'lever' ? { ats, slug, eu: false } : { ats, slug }),
      byName: true,
    })),
  );
}

/** Legal suffixes a company's name may carry and its board's name may not. */
const LEGAL_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'llc',
  'ltd',
  'limited',
  'corp',
  'corporation',
  'co',
  'gmbh',
  'plc',
  'pvt',
  'private',
  'sa',
  'ag',
  'bv',
]);

/** The name's words without its trailing legal suffixes ("acme robotics pvt ltd" → acme robotics). */
function withoutSuffix(words: string[]): string[] {
  let end = words.length;
  while (end > 1 && LEGAL_SUFFIXES.has(words[end - 1] as string)) end -= 1;
  return words.slice(0, end);
}

/**
 * Whether a board chosen by name is the employer's: its own name, else its jobs' employer, the
 * same as theirs once legal suffixes are set aside ("Acme, Inc." is "Acme").
 */
export function isEmployersBoard(
  companyName: string,
  board: { name?: string | undefined },
  jobs: Pick<CatalogJob, 'companyName'>[],
): boolean {
  const plain = (text: string) => withoutSuffix(cleanedName(text).split(' ')).join(' ');
  const name = board.name ?? jobs.find((j) => j.companyName !== undefined)?.companyName;
  return name !== undefined && plain(name) === plain(companyName);
}

/** A place's own name: its city, else what comes before its first comma ("Austin, TX" → austin). */
const placeName = (text: string) => cleanedName(text.split(',')[0] ?? '');

/**
 * Whether a catalog job is at the place the person typed: one of its places' names (its city,
 * else its text up to the first comma) is the name they typed (up to their first comma). A
 * region or country alone ("TX", "US") never makes two places the same, nor does a name inside
 * another ("York" in "New York"). A job that names no place does not rule the place out.
 */
function atPlace(job: Pick<CatalogJob, 'locations'>, place: string): boolean {
  const wanted = placeName(place);
  if (wanted === '' || job.locations.length === 0) return true;
  return job.locations.some((l) => {
    const names = [l.city, l.text].flatMap((p) => (p === undefined ? [] : [placeName(p)]));
    return names.includes(wanted);
  });
}

/**
 * The open catalog job a brought job is: the posting its link names, when open; otherwise the one
 * open job with the same cleaned title, narrowed by the place when one is given. Two or more that
 * fit equally are no match: a wrong match is worse than none.
 */
export function matchBrought(
  brought: { title: string; location?: string | undefined; jobId?: string | undefined },
  jobs: CatalogJob[],
): CatalogJob | undefined {
  const open = jobs.filter((j) => j.closedAt === undefined);
  // The link names its posting: that one while it is open, never another by its title (a wrong
  // match is worse than none).
  if (brought.jobId !== undefined) return open.find((j) => j.jobId === brought.jobId);
  const title = cleanedName(brought.title);
  if (title === '') return undefined;
  const same = open.filter((j) => cleanedName(j.title) === title);
  const here =
    brought.location !== undefined
      ? same.filter((j) => atPlace(j, brought.location as string))
      : same;
  return here.length === 1 ? here[0] : undefined;
}

/**
 * Known hiring platforms we have no adapter for yet (decision 0034 §9): their counts show which to
 * add next. By registrable domain, so an employer's subdomain on one (`acme.bamboohr.com`) is
 * counted as the platform and never stored itself.
 */
export const KNOWN_JOB_SITES = [
  'smartrecruiters.com',
  'icims.com',
  'jobvite.com',
  'bamboohr.com',
  'recruitee.com',
  'teamtailor.com',
  'personio.de',
  'personio.com',
  'breezy.hr',
  'applytojob.com',
  'jazzhr.com',
  'taleo.net',
  'successfactors.com',
  'successfactors.eu',
  'oraclecloud.com',
  'pinpointhq.com',
  'wellfound.com',
  'builtin.com',
  'dice.com',
  'otta.com',
  'welcometothejungle.com',
  'workatastartup.com',
  'simplify.jobs',
  'reed.co.uk',
  'totaljobs.com',
  'cv-library.co.uk',
  'instahyre.com',
  'hirist.tech',
  'cutshort.io',
] as const;

/** Every domain a `MISSING#<host>` item may name; any other site is `MISSING#other`. */
export const MISSING_SITES: readonly string[] = [
  ...ADAPTER_SITES,
  ...NEVER_READ.flatMap((entry) => entry.domains),
  ...KNOWN_JOB_SITES,
];

export const MISSING_OTHER = 'other';

/**
 * The `MISSING#<host>` a brought job's link is counted under: the listed domain the link's host is
 * or is under, else `other`, so a person's own domain never reaches a shared table.
 */
export function missingSite(link: string): string {
  let host: string;
  try {
    host = new URL(link).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return MISSING_OTHER;
  }
  const found = MISSING_SITES.filter((d) => host === d || host.endsWith(`.${d}`)).sort(
    (a, b) => b.length - a.length,
  )[0];
  return found ?? MISSING_OTHER;
}
