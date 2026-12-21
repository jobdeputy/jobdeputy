import {
  manifestKey,
  type PoolJob,
  poolJob,
  readLines,
  readManifest,
  readShard,
  shardKey,
  shardNames,
} from '@jobdeputy/catalog';
import type { CatalogSnapshotStore } from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';

const logger = createLogger('daily-picks-pool');

/** A container uses the files it read for this long: about one daily run. */
export const POOL_CACHE_MS = 15 * 60_000;
/** The most jobs a container keeps for the next person (the country being read is always kept). */
export const POOL_CACHE_JOBS = 150_000;

/** A country's open jobs in one field, or nothing when none were ever published there. */
export type PoolReader = (country: string, field: string) => Promise<PoolJob[] | undefined>;

/**
 * #551: the published jobs, read once per container and shared by the people it serves (a run
 * must not read them once per person). Any file that cannot be read throws: picks are never made
 * from part of the jobs, as they are saved for the day (`search_jobs` says `partial` instead).
 */
export function poolReader(
  store: Pick<CatalogSnapshotStore, 'get'>,
  now: () => number,
): PoolReader {
  const cache = new Map<string, { at: number; jobs: PoolJob[] }>();
  return async (country, field) => {
    const key = `${country.toLowerCase()}/${field}`;
    const held = cache.get(key);
    if (held && now() - held.at < POOL_CACHE_MS) return held.jobs;
    cache.delete(key);
    const jobs = await readPool(store, country.toLowerCase(), field);
    if (jobs === undefined) return undefined;
    let total = jobs.length;
    for (const entry of cache.values()) total += entry.jobs.length;
    // Oldest read first.
    for (const [other, entry] of cache) {
      if (total <= POOL_CACHE_JOBS) break;
      cache.delete(other);
      total -= entry.jobs.length;
    }
    cache.set(key, { at: now(), jobs });
    return jobs;
  };
}

async function readPool(
  store: Pick<CatalogSnapshotStore, 'get'>,
  country: string,
  field: string,
): Promise<PoolJob[] | undefined> {
  const stored = await store.get(manifestKey(country, field));
  if (stored === undefined) return undefined;
  const jobs: PoolJob[] = [];
  let unreadable = 0;
  for (const [name, family] of Object.entries(readManifest(stored.text).families)) {
    // One file at a time: a file's text is let go before the next is read.
    for (const shard of shardNames(family.shards)) {
      const committed = family.files[shard];
      // Never written: no job of the family falls in it.
      if (committed === undefined) continue;
      const file = shardKey({ country, field, family: name }, shard);
      const text = await store.get(file);
      if (text === undefined)
        throw new Error(`The manifest names a file that is not there: ${file}`);
      for (const line of readLines(readShard(text.text), committed.seq, 0).jobs) {
        // The files' reader checks a line's keys alone: one odd job never costs a person the day.
        try {
          const job = poolJob(line);
          if (job) jobs.push(job);
          else unreadable += 1;
        } catch {
          unreadable += 1;
        }
      }
    }
  }
  if (unreadable > 0) logger.warn('Catalog jobs left out: not readable', { country, unreadable });
  return jobs;
}
