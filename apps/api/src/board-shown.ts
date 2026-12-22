import { linkTarget, sitemapHostKey } from '@jobdeputy/catalog';
import type { createLogger } from '@jobdeputy/shared';

/** A board the employer asked us to leave alone, or the maintainer paused: never linked. */
const HIDDEN: ReadonlySet<string> = new Set(['opted_out', 'paused']);

/** The catalog's row of a board. Absent: a stack without the catalog. */
export type BoardStatus = (boardKey: string) => Promise<{ status: string } | undefined>;

/**
 * #634, #580: may an employer's career site be linked? Not when its board (`mustBeBoard`: a link
 * that names none is not shown), or its own host's row, is opted out or paused in the catalog. A
 * status that can't be read hides it for this answer: never linked on a guess. No request to the site.
 */
export async function boardShown(
  link: string,
  mustBeBoard: boolean,
  boardStatus: BoardStatus | undefined,
  logger: Pick<ReturnType<typeof createLogger>, 'warn'>,
): Promise<boolean> {
  const url = new URL(link);
  // An employer's own site may be on no platform the catalog knows: its host's row then says
  // whether the employer opted out.
  const target = linkTarget(url);
  const known = target === undefined || target === 'never_read' ? undefined : target.boardKey;
  if (known === undefined && mustBeBoard) return false;
  const boardKey = known ?? sitemapHostKey(url);
  if (!boardStatus || boardKey === undefined) return true;
  try {
    const board = await boardStatus(boardKey);
    return board === undefined || !HIDDEN.has(board.status);
  } catch (error) {
    logger.warn('Board status unread; employer not linked', { boardKey, error: error as Error });
    return false;
  }
}
