import { unlisted } from '@jobdeputy/catalog/leave-out';
import type { PreferencesRepository } from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';

const logger = createLogger('api-listed-jobs');

/** Why a job of the person's is not listed for them now; empty: it is (`unlisted`). */
export type Unlisted = ReturnType<typeof unlisted>;

/**
 * #1036: the person's leave-out settings, read now and used on the jobs a search already kept, so
 * a changed setting counts at the next read. Matches, the companies list and the jobs a résumé is
 * tailored for all ask this, so they can't differ. Settings that can't be read leave nothing out:
 * a list with too much in it beats one that looks empty.
 */
export function unlistedNow(deps: {
  preferences: Pick<PreferencesRepository, 'getSearch'>;
  now: () => Date;
}): (userId: string) => Promise<Unlisted> {
  return async (userId) => {
    const search = await deps.preferences.getSearch(userId).catch((error) => {
      logger.warn('Search settings not read: no job left out by them', { error: error as Error });
      return undefined;
    });
    return unlisted(search, deps.now().getTime());
  };
}
