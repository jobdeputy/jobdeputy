import {
  isFromJobsBoard,
  type Manifest,
  manifestKey,
  type PoolJob,
  poolJob,
  readLines,
  readManifest,
  readShard,
  shardKey,
  shardNames,
} from '@jobdeputy/catalog';
import { createClassifier, FIELD_PACKS, isCountryPlace } from '@jobdeputy/catalog/classify';
import type { CatalogSnapshotStore } from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';

const logger = createLogger('daily-picks-pool');

/** A container uses the files it read for this long: about one daily run. */
export const POOL_CACHE_MS = 15 * 60_000;
/** The most jobs a container keeps for the next person (the files being read are always kept). */
export const POOL_CACHE_JOBS = 150_000;

/**
 * A country's open jobs in one field, or nothing when none were ever published there. #699:
 * `families` names the job families whose files are read; without it, all of the field's.
 */
export type PoolReader = (
  country: string,
  field: string,
  families?: ReadonlySet<string>,
) => Promise<PoolJob[] | undefined>;

/**
 * #551: the published jobs, read once per container and shared by the people it serves (a run
 * must not read them once per person). #699: only the files asked for, each kept by its key, so
 * a container that serves software engineers never holds the other families. Any file that
 * cannot be read throws: picks are never made from part of the jobs, as they are saved for the
 * day (`search_jobs` says `partial` instead).
 */
export function poolReader(
  store: Pick<CatalogSnapshotStore, 'get'>,
  now: () => number,
): PoolReader {
  const manifests = new Map<string, { at: number; manifest: Manifest }>();
  // By the file's key; `seq` is the manifest's committed number the jobs were read at.
  const files = new Map<string, { at: number; seq: number; jobs: PoolJob[] }>();
  const fresh = (at: number) => now() - at < POOL_CACHE_MS;

  const manifestOf = async (country: string, field: string): Promise<Manifest | undefined> => {
    const key = manifestKey(country, field);
    const held = manifests.get(key);
    if (held && fresh(held.at)) return held.manifest;
    manifests.delete(key);
    const stored = await store.get(key);
    if (stored === undefined) return undefined;
    const manifest = readManifest(stored.text);
    manifests.set(key, { at: now(), manifest });
    return manifest;
  };

  return async (country, field, families) => {
    const placeCountry = country.toLowerCase();
    const manifest = await manifestOf(placeCountry, field);
    if (manifest === undefined) return undefined;
    const jobs: PoolJob[] = [];
    const read = new Set<string>();
    for (const [name, family] of Object.entries(manifest.families)) {
      if (families !== undefined && !families.has(name)) continue;
      // One file at a time: a file's text is let go before the next is read.
      for (const shard of shardNames(family.shards)) {
        const committed = family.files[shard];
        // Never written: no job of the family falls in it.
        if (committed === undefined) continue;
        const key = shardKey({ country: placeCountry, field, family: name }, shard);
        read.add(key);
        const held = files.get(key);
        if (held && held.seq === committed.seq && fresh(held.at)) {
          for (const job of held.jobs) jobs.push(job);
          continue;
        }
        files.delete(key);
        const fileJobs = await readFile(store, key, committed.seq, placeCountry);
        files.set(key, { at: now(), seq: committed.seq, jobs: fileJobs });
        for (const job of fileJobs) jobs.push(job);
      }
    }
    // Oldest read first, never a file this call read.
    let total = 0;
    for (const entry of files.values()) total += entry.jobs.length;
    for (const [key, entry] of files) {
      if (total <= POOL_CACHE_JOBS) break;
      if (read.has(key)) continue;
      files.delete(key);
      total -= entry.jobs.length;
    }
    return jobs;
  };
}

async function readFile(
  store: Pick<CatalogSnapshotStore, 'get'>,
  file: string,
  seq: number,
  country: string,
): Promise<PoolJob[]> {
  const text = await store.get(file);
  if (text === undefined) throw new Error(`The manifest names a file that is not there: ${file}`);
  const jobs: PoolJob[] = [];
  let unreadable = 0;
  for (const line of readLines(readShard(text.text), seq, 0).jobs) {
    if (!isFromJobsBoard(line)) continue;
    // The files' reader checks a line's keys alone: one odd job never costs a person the day.
    try {
      const job = poolJob(line);
      if (job) jobs.push(job);
      else unreadable += 1;
    } catch {
      unreadable += 1;
    }
  }
  if (unreadable > 0) logger.warn('Catalog jobs left out: not readable', { country, unreadable });
  return jobs;
}

/**
 * #699: a role title's field and family by the catalog's own classifier, so a role reads the
 * files its jobs were placed in. Made at the first call and kept by the container (the title
 * table takes about 0.3 s to read).
 */
export function roleFamilies(): (title: string) => { field: string; family?: string | undefined } {
  let classify: ReturnType<typeof createClassifier> | undefined;
  return (title) => {
    classify ??= createClassifier({ packs: FIELD_PACKS, isPlace: isCountryPlace });
    const { field, family } = classify({ title });
    return { field, family };
  };
}
