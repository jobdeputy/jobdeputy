/**
 * #382: the weekly repair's check of the description files (`catalog/descriptions/`, written
 * by the visit worker's description step, #381). Two things, once a run (its first leg, which
 * reads the whole table with a fresh clock):
 *
 * - **Missing:** a job that serves its text (`servesText`) whose file is not there. Counted and
 *   named in the email only: the repair writes no table, so it does not ask for the text again
 *   (a visit that meets a `kept` job with no file fetches it again by itself, #517).
 * - **Orphans:** a file no item in the table owns (an item the pass could not read owns its
 *   file all the same). The publisher removes a closed job's file once its item is gone; one it
 *   missed (a batch it gave up, a file written after the item was deleted) is removed here,
 *   once it is old (`ORPHAN_KEPT_MS`: a visit writes the file just before its item), only if a
 *   read of the table just before still finds no item (as the publisher does: the pass may be
 *   minutes old) and the file is still the one listed, at most `DESCRIPTIONS_REMOVED_PER_RUN`
 *   a run, and not more than `DESCRIPTION_MASS` holds back unasked.
 *
 * The listing goes a page at a time, and stops when the leg's time is up: a check not listed
 * whole counts nothing and removes nothing.
 */

import type { CatalogJob } from '@jobdeputy/shared';
import { servesText } from './details.js';
import { type ListedObject, ORPHAN_KEPT_MS, type RepairStore } from './repair.js';

export const DESCRIPTION_PREFIX = 'catalog/descriptions/';

/** Orphan files a run removes at most: the rest wait for the next run. */
export const DESCRIPTIONS_REMOVED_PER_RUN = 5_000;
/** Jobs whose file is missing that a run's email names: the rest are counted. */
export const DESCRIPTION_EXAMPLES = 20;
const REMOVALS_AT_ONCE = 20;
/**
 * Orphans that hold back every removal until a person looks (`massDescriptionRemovals`): at
 * least `atLeast`, and more than `share` of the files or more than `DESCRIPTIONS_REMOVED_PER_RUN`.
 * Lower than the family files' `REPAIR_MASS`: an orphan is rare (the publisher removes a
 * deleted job's file), so many at once points at a table read wrong.
 */
export const DESCRIPTION_MASS = { share: 0.1, atLeast: 50 } as const;
/**
 * The check's own time, at most, within its leg: it runs before the leg compares the files,
 * which keep the rest (a leg has 15 minutes).
 */
export const DESCRIPTION_CHECK_MS = 5 * 60_000;
const FILE = /^(.+)\/([^/]+)\.txt\.gz$/;

/**
 * What a run's pass saw of the table, for the description files. An open job that serves its
 * text by its exact key (whether its file was found); every other item, closed jobs included,
 * only as a 28-bit hash of its key, so a table of millions of closed jobs fits: a file whose key's hash is there is kept (a
 * collision only keeps a file), and every removal is read again in the table first.
 */
export class DescriptionOwners {
  /**
   * boardKey → jobId → whether its file was found. Its memory: about 150 bytes a job (its key
   * strings and the map's entry), so 1M open serving jobs take about 150 MB of the leg's 2 GB,
   * beside the pass's own groups; past a few million, give the check its own leg.
   */
  private readonly serving = new Map<string, Map<string, boolean>>();
  /** A bit per hash: a `Set` holds at most 2^24 entries, a table may hold more items. */
  private readonly others = new Uint8Array(HASH_BITS / 8);

  /**
   * An item of the table. `detail` as it was read: one that is not a detail serves nothing. A
   * closed job's missing file is not counted (it is in no reader's file, and soon gone).
   */
  add(boardKey: string, jobId: string, detail: unknown, open: boolean): void {
    if (!open || !serves(detail)) {
      const hash = keyHash(boardKey, jobId);
      this.others[hash >>> 3] = (this.others[hash >>> 3] ?? 0) | (1 << (hash & 7));
      return;
    }
    const jobs = this.serving.get(boardKey) ?? new Map<string, boolean>();
    jobs.set(jobId, false);
    this.serving.set(boardKey, jobs);
  }

  /** A listed file: whether an item (perhaps) owns it; a serving job's is marked found. */
  found(boardKey: string, jobId: string): boolean {
    const jobs = this.serving.get(boardKey);
    if (jobs?.has(jobId)) {
      jobs.set(jobId, true);
      return true;
    }
    const hash = keyHash(boardKey, jobId);
    return ((this.others[hash >>> 3] ?? 0) & (1 << (hash & 7))) !== 0;
  }

  /** Every job that serves its text and whose file was not found, as `[boardKey, jobId]`. */
  *missing(): Generator<[string, string]> {
    for (const [boardKey, jobs] of this.serving) {
      for (const [jobId, found] of jobs) if (!found) yield [boardKey, jobId];
    }
  }
}

const serves = (detail: unknown): boolean =>
  typeof detail === 'object' && detail !== null && servesText(detail as CatalogJob['detail']);

/** Missing files read again in the table before they are counted, at most: past it, counted. */
export const MISSING_CONFIRMED = 1_000;

/** Bits of the hash of an item that serves no text: 2^28 bits, 32 MB. */
const HASH_BITS = 2 ** 28;

/** FNV-1a over `boardKey\njobId`, cut to 28 bits. */
const keyHash = (boardKey: string, jobId: string): number => {
  let hash = 0x811c9dc5;
  const key = `${boardKey}\n${jobId}`;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash & (HASH_BITS - 1);
};

export interface DescriptionCheck {
  /** Description files listed. */
  files: number;
  /** Jobs that serve their text with no file, and the first of them (`<boardKey>/<jobId>`). */
  missing: number;
  examples: string[];
  /**
   * Files no item the pass saw owned, old enough to remove; of them removed, kept (a read of the
   * table found the job: written since the pass), and left (not removed, for the next run).
   */
  orphans: number;
  removed: number;
  kept: number;
  left: number;
  /** The leg's time was up before the listing was whole: nothing counted, nothing removed. */
  unlisted?: true;
  /** Jobs read again in the table (counted in the run's reads). */
  reads: number;
  /** Why the removals did not all happen: too many unasked, or an error. */
  failed?: string;
  /** Files were held back (too many unasked) or their removal failed: `left` is not time's. */
  removalsFailed?: true;
  /**
   * Jobs with no file the table could not be read again for (it failed, or the check's time was
   * up): not counted as missing, nor a failure; next week's run reads them.
   */
  unconfirmed?: number;
}

export interface DescriptionDeps {
  store: Pick<RepairStore, 'list' | 'removeIf' | 'listPages'>;
  /** The table, read again just before a file is removed. */
  jobs: { getJobs(keys: readonly { boardKey: string; jobId: string }[]): Promise<unknown[]> };
  now: () => Date;
  outOfTime?: () => boolean;
  /** A run by hand, after a person looked (`massDescriptionRemovals`): `DESCRIPTION_MASS` does not hold it back. */
  massRemovals?: boolean;
}

interface Orphan {
  key: string;
  version: string;
  boardKey: string;
  jobId: string;
}

export async function checkDescriptions(
  deps: DescriptionDeps,
  owners: DescriptionOwners,
): Promise<DescriptionCheck> {
  const pages: AsyncIterable<ListedObject[]> =
    deps.store.listPages?.(DESCRIPTION_PREFIX) ??
    (async function* () {
      yield await deps.store.list(DESCRIPTION_PREFIX);
    })();
  // Held up to what a run removes; past it only counted (a table read wrong can make every
  // file look like one).
  const started = deps.now().getTime();
  const late = () =>
    deps.outOfTime?.() === true || deps.now().getTime() - started >= DESCRIPTION_CHECK_MS;
  const orphans: Orphan[] = [];
  let orphanCount = 0;
  const now = deps.now().getTime();
  let files = 0;
  let first = true;
  for await (const page of pages) {
    // Asked before each page after the first (one more page is cheap; a whole listing kept).
    if (!first && late()) {
      return {
        files,
        missing: 0,
        examples: [],
        orphans: 0,
        removed: 0,
        kept: 0,
        left: 0,
        unlisted: true,
        reads: 0,
      };
    }
    first = false;
    for (const object of page) {
      const file = FILE.exec(object.key.slice(DESCRIPTION_PREFIX.length));
      if (!object.key.startsWith(DESCRIPTION_PREFIX) || file === null) continue;
      files += 1;
      const [, boardKey, jobId] = file as unknown as [string, string, string];
      if (owners.found(boardKey, jobId)) continue;
      if (
        object.version !== undefined &&
        object.modifiedAt !== undefined &&
        now - object.modifiedAt.getTime() >= ORPHAN_KEPT_MS
      ) {
        orphanCount += 1;
        if (orphans.length < DESCRIPTIONS_REMOVED_PER_RUN) {
          orphans.push({ key: object.key, version: object.version, boardKey, jobId });
        }
      }
    }
  }
  const check: DescriptionCheck = {
    files,
    missing: 0,
    examples: [],
    orphans: orphanCount,
    removed: 0,
    kept: 0,
    left: orphanCount,
    reads: 0,
  };
  const errors: unknown[] = [];
  let failedFiles = 0;
  // Missing: read again (the pass may be minutes old: a job deleted since, whose file the
  // publisher removed, is not missing), the first `MISSING_CONFIRMED`; the rest counted.
  const candidates: { boardKey: string; jobId: string }[] = [];
  for (const [boardKey, jobId] of owners.missing()) {
    if (candidates.length < MISSING_CONFIRMED) candidates.push({ boardKey, jobId });
    else check.missing += 1;
  }
  for (let i = 0; i < candidates.length; i += 100) {
    const batch = candidates.slice(i, i + 100);
    let still: unknown[];
    // Not read again (the table failed, or the time is up): said apart, not counted.
    if (late()) {
      check.unconfirmed = (check.unconfirmed ?? 0) + batch.length;
      continue;
    }
    check.reads += batch.length;
    try {
      still = await deps.jobs.getJobs(batch);
    } catch {
      check.unconfirmed = (check.unconfirmed ?? 0) + batch.length;
      continue;
    }
    for (const item of still) {
      const { boardKey, jobId, closedAt, detail } = item as Record<string, unknown>;
      if (closedAt !== undefined || !serves(detail)) continue;
      check.missing += 1;
      if (check.examples.length < DESCRIPTION_EXAMPLES) {
        check.examples.push(`${String(boardKey)}/${String(jobId)}`);
      }
    }
  }
  // Many files no job owns at once is more likely a table read wrong than jobs gone: a person
  // looks first.
  if (
    !deps.massRemovals &&
    orphanCount >= DESCRIPTION_MASS.atLeast &&
    (orphanCount > DESCRIPTION_MASS.share * files || orphanCount > DESCRIPTIONS_REMOVED_PER_RUN)
  ) {
    check.removalsFailed = true;
    check.failed = `${orphanCount} of the ${files} description files would be removed: more than a run removes unasked (a person who has looked starts a run with massDescriptionRemovals)`;
    return check;
  }
  const toRemove = orphans;
  for (let i = 0; i < toRemove.length; i += REMOVALS_AT_ONCE) {
    if (late()) break;
    const batch = toRemove.slice(i, i + REMOVALS_AT_ONCE);
    // The table now: a job written since the pass (its posting listed again) keeps its file.
    let gone: Orphan[];
    check.reads += batch.length;
    try {
      const now = await deps.jobs.getJobs(
        batch.map(({ boardKey, jobId }) => ({ boardKey, jobId })),
      );
      const there = new Set(
        now.map((item) => {
          const { boardKey, jobId } = item as { boardKey?: unknown; jobId?: unknown };
          return `${String(boardKey)}\n${String(jobId)}`;
        }),
      );
      gone = batch.filter(({ boardKey, jobId }) => !there.has(`${boardKey}\n${jobId}`));
      check.kept += batch.length - gone.length;
    } catch (error) {
      errors.push(error);
      failedFiles += batch.length;
      continue;
    }
    const results = await Promise.allSettled(
      gone.map(({ key, version }) => deps.store.removeIf(key, version)),
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        errors.push(result.reason);
        failedFiles += 1;
      }
      // `false`: written again, with other text, since it was listed: a job stored anew.
      // (The same text written again has the same ETag: a visit that writes it, and then its
      // item, between the read of the table and this removal loses the file, as with the
      // publisher's removal; the next run counts the job as missing.)
      else if (result.value) check.removed += 1;
      else check.kept += 1;
    }
  }
  check.left = orphanCount - check.removed - check.kept;
  const error = errors[0];
  if (failedFiles > 0) check.removalsFailed = true;
  if (error !== undefined) {
    check.failed = `${failedFiles} description file(s) not removed (${errors.length} error(s)): ${error instanceof Error ? error.message : String(error)}`;
  }
  return check;
}
