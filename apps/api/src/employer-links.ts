import { createLogger } from '@jobdeputy/shared';
import { gateOpen, type LinkedEmployer, WORKDAY_BRIDGE } from '@jobdeputy/shared/bridges';
import {
  employersFor,
  LINK_COUNTRIES,
  type LinkCountry,
} from '@jobdeputy/shared/employer-countries';
import { ABROAD_SITES, EMPLOYER_SITES } from '@jobdeputy/shared/employer-sites';
import { WORKDAY_EMPLOYERS } from '@jobdeputy/shared/workday-employers';
import { z } from 'zod';
import { type BoardStatus, boardShown } from './board-shown.js';

const logger = createLogger('api-employer-links');

/** Employers looked at for one answer: those not to be linked leave it shorter. */
export const EMPLOYER_LINKS_PAGE = 6;

/**
 * `GET /me/employer-links?offset=&country=`: where to go on from (a previous answer's
 * `nextOffset`), and the country the person searches in (#558, #559; the US when not given).
 */
export const employerLinksQuery = z.strictObject({
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  country: z.enum(LINK_COUNTRIES).default('US'),
});

export interface EmployerLinksPage {
  employers: LinkedEmployer[];
  /** Absent: no more. */
  nextOffset?: number;
}

/**
 * #653: every employer to link to, whichever kind of site it has; #558: per country, the largest
 * there first, each at its address for that country (`ABROAD_SITES`: those linked only outside
 * the US).
 */
const ALL = [...WORKDAY_EMPLOYERS, ...EMPLOYER_SITES];
const EMPLOYERS: Readonly<Record<LinkCountry, readonly LinkedEmployer[]>> = {
  US: employersFor('US', ALL),
  GB: employersFor('GB', ALL, ABROAD_SITES),
  IN: employersFor('IN', ALL, ABROAD_SITES),
};

/**
 * #634, #653: a few large employers' own career sites to link to, largest first, for a person who
 * searches in `country` (#558: the US or GB; #559: IN). None on
 * Workday while the catalog reads Workday (`gateOpen`), nor one whose board opted out or is paused
 * in the catalog. A board whose status can't be read is left out of this answer, never linked on a guess.
 * No request is made to any of these sites.
 */
export async function employerLinksPage(
  offset: number,
  deps: {
    /** #558: the country the person searches in. Absent: the US. */
    country?: LinkCountry;
    adaptersOn: () => Promise<readonly string[]>;
    /** The catalog's row of a board. Absent: a stack without the catalog. */
    boardStatus?: BoardStatus | undefined;
    employers?: readonly LinkedEmployer[];
  },
): Promise<EmployerLinksPage> {
  const listed = deps.employers ?? EMPLOYERS[deps.country ?? 'US'];
  const workday = gateOpen(WORKDAY_BRIDGE.gate, await deps.adaptersOn());
  // Left out before the pages are cut, so no page comes back empty for them.
  const all = workday ? listed : listed.filter((employer) => employer.search);
  if (offset >= all.length) return { employers: [] };
  const { boardStatus } = deps;
  // A Workday link must be a board.
  const shown = ({ url, search }: LinkedEmployer): Promise<boolean> =>
    boardShown(url, !search, boardStatus, logger);
  const end = offset + EMPLOYER_LINKS_PAGE;
  const page = all.slice(offset, end);
  const keep = await Promise.all(page.map(shown));
  return {
    employers: page
      .filter((_, at) => keep[at])
      .map(({ company, url, search }) => ({ company, url, ...(search ? { search } : {}) })),
    ...(end < all.length ? { nextOffset: end } : {}),
  };
}
