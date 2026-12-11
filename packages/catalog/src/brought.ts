import type { CatalogJob } from '@jobdeputy/shared';
import { boardKey } from './boards.js';
import { NEVER_READ } from './never-read.js';
import { linkTarget } from './resolve.js';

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
  const slugs = [...new Set([words.join(''), words.join('-')])];
  return NAMED_PLATFORMS.flatMap((ats) =>
    slugs.map((slug) => ({
      boardKey: boardKey(ats === 'lever' ? { ats, slug, eu: false } : { ats, slug }),
      byName: true,
    })),
  );
}

/** Whether a board chosen by name is the employer's: its own name, else its jobs' employer. */
export function isEmployersBoard(
  companyName: string,
  board: { name?: string | undefined },
  jobs: Pick<CatalogJob, 'companyName'>[],
): boolean {
  const wanted = cleanedName(companyName);
  const name = board.name ?? jobs.find((j) => j.companyName !== undefined)?.companyName;
  return name !== undefined && cleanedName(name) === wanted;
}

/** Whether a catalog job is at the place the person typed (any of its places, either way). */
function atPlace(job: Pick<CatalogJob, 'locations'>, place: string): boolean {
  const wanted = cleanedName(place);
  if (wanted === '') return true;
  return job.locations.some((l) => {
    const parts = [l.text, l.city, l.region].flatMap((p) =>
      p === undefined ? [] : [cleanedName(p)],
    );
    return parts.some(
      (p) => p !== '' && (p === wanted || p.includes(wanted) || wanted.includes(p)),
    );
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
  if (brought.jobId !== undefined) {
    const named = open.find((j) => j.jobId === brought.jobId);
    if (named) return named;
  }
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

/** The hosts our adapters read, by registrable domain. */
const ADAPTER_SITES = [
  'greenhouse.io',
  'lever.co',
  'ashbyhq.com',
  'workable.com',
  'myworkdayjobs.com',
  'myworkdaysite.com',
  'gem.com',
  'rippling.com',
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
