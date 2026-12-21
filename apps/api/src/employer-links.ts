import { linkTarget } from '@jobdeputy/catalog';
import { createLogger } from '@jobdeputy/shared';
import { gateOpen, type LinkedEmployer, WORKDAY_BRIDGE } from '@jobdeputy/shared/bridges';
import { WORKDAY_EMPLOYERS } from '@jobdeputy/shared/workday-employers';
import { z } from 'zod';

const logger = createLogger('api-employer-links');

/** Employers looked at for one answer: those not to be linked leave it shorter. */
export const EMPLOYER_LINKS_PAGE = 6;

/** `GET /me/employer-links?offset=`: where to go on from (a previous answer's `nextOffset`). */
export const employerLinksQuery = z.strictObject({
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
});

export interface EmployerLinksPage {
  employers: LinkedEmployer[];
  /** Absent: no more. */
  nextOffset?: number;
}

/** A board the employer asked us to leave alone, or the maintainer paused: never linked. */
const HIDDEN: ReadonlySet<string> = new Set(['opted_out', 'paused']);

/**
 * #634: a few large US employers' own Workday career sites to link to, largest first. None while
 * the catalog reads Workday (`gateOpen`), nor one whose board opted out or is paused in the
 * catalog. A board whose status can't be read is left out of this answer, never linked on a guess.
 * No request is made to any of these sites.
 */
export async function employerLinksPage(
  offset: number,
  deps: {
    adaptersOn: () => Promise<readonly string[]>;
    /** The catalog's row of a board. Absent: a stack without the catalog. */
    boardStatus?: ((boardKey: string) => Promise<{ status: string } | undefined>) | undefined;
    employers?: readonly LinkedEmployer[];
  },
): Promise<EmployerLinksPage> {
  const all = deps.employers ?? WORKDAY_EMPLOYERS;
  if (offset >= all.length || !gateOpen(WORKDAY_BRIDGE.gate, await deps.adaptersOn())) {
    return { employers: [] };
  }
  const { boardStatus } = deps;
  const shown = async ({ url }: LinkedEmployer): Promise<boolean> => {
    const target = linkTarget(new URL(url));
    if (target === undefined || target === 'never_read') return false;
    if (!boardStatus) return true;
    try {
      const board = await boardStatus(target.boardKey);
      return board === undefined || !HIDDEN.has(board.status);
    } catch (error) {
      logger.warn('Board status unread; employer not linked', {
        boardKey: target.boardKey,
        error: error as Error,
      });
      return false;
    }
  };
  const end = offset + EMPLOYER_LINKS_PAGE;
  const page = all.slice(offset, end);
  const keep = await Promise.all(page.map(shown));
  return {
    employers: page.filter((_, at) => keep[at]).map(({ company, url }) => ({ company, url })),
    ...(end < all.length ? { nextOffset: end } : {}),
  };
}
