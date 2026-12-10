/**
 * #382 (docs/flows/catalog.md, "Publishing"): the rules of the snapshots readers use. No AWS:
 * the files are read and written through the store the caller passes in.
 *
 * One file per country, field and job family (split into shards), each line an open job's
 * summary, and one manifest per country and field. A batch of changes from the table's stream
 * is applied to the files it touches; the weekly repair applies the whole table the same way.
 *
 * The sequence numbers, which answer "new since your last fetch":
 * - A shard file has a header with its own number, raised on every write.
 * - The manifest keeps, per shard, the number of the last write it committed, and per family
 *   one sequence number. A reader's marker is the family's number.
 * - A writer stamps new lines with one more than the larger of the family's number and the
 *   headers of the files it read. It writes each file on condition that the file has not
 *   changed, then the manifest on condition that the manifest has not changed: the commit.
 * - A line whose number is above its shard's committed number is not committed. Whoever reads
 *   such a line to write the file stamps it again, so a write whose publisher stopped before
 *   the commit is finished by the next one.
 * So a line is never committed with a number a reader could already hold as a marker.
 */
import type { CatalogJob } from '@jobdeputy/shared';
import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';

export const SNAPSHOT_PREFIX = 'catalog/snapshots/v1/';
/** A family is split so that a shard holds about this many jobs (the weekly repair decides). */
export const SHARD_JOBS = 50_000;
/** The family of a job that has none (an unclassified one). */
export const NO_FAMILY = 'none';
/** A writer that keeps losing its conditional writes gives up, and its batch is tried again. */
export const PUBLISH_ATTEMPTS = 8;

// ---------------------------------------------------------------------------------------------
// Where a job is published
// ---------------------------------------------------------------------------------------------

/** One file group: a country's jobs of one family of one field. */
export interface Placement {
  country: string;
  field: string;
  family: string;
}

const COUNTRY = /^[a-z]{2}$/;
const PATH_PART = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Why a job is in no file, or `undefined` for a job that is published. */
export function unpublished(
  job: CatalogJob,
): 'closed' | 'test' | 'no_country' | 'bad_name' | undefined {
  if (job.closedAt !== undefined) return 'closed';
  if (job.boardKey.startsWith(TEST_BOARD_PREFIX)) return 'test';
  if (!PATH_PART.test(job.field) || !PATH_PART.test(job.family ?? NO_FAMILY)) return 'bad_name';
  if (countriesOf(job).length === 0) return 'no_country';
  return undefined;
}

/** Where the job is and where it is open as a remote job: lowercase, each once, in order. */
function countriesOf(job: CatalogJob): string[] {
  const all = [...(job.countries ?? []), ...(job.remoteCountries ?? [])]
    .filter((country): country is string => typeof country === 'string')
    .map((country) => country.toLowerCase())
    .filter((country) => COUNTRY.test(country));
  return [...new Set(all)].sort();
}

/** The file groups an open job is in: one per country. None for a job that is not published. */
export function placements(job: CatalogJob): Placement[] {
  if (unpublished(job) !== undefined) return [];
  return countriesOf(job).map((country) => ({
    country,
    field: job.field,
    family: job.family ?? NO_FAMILY,
  }));
}

export const manifestKey = (country: string, field: string) =>
  `${SNAPSHOT_PREFIX}${country}/${field}/manifest.json`;

/** A shard's name carries the family's shard count, so two layouts never share a file. */
export const shardName = (shards: number, index: number) => `${shards}-${index}`;

export const shardKey = (placement: Placement, name: string) =>
  `${SNAPSHOT_PREFIX}${placement.country}/${placement.field}/${placement.family}/${name}.jsonl.gz`;

/** A job's shard: by its `dupKey`, so that duplicates always meet in one file. FNV-1a. */
export function shardOf(dupKey: string, shards: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < dupKey.length; i += 1) {
    hash ^= dupKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % Math.max(1, shards);
}

// ---------------------------------------------------------------------------------------------
// A line, a file, the manifest
// ---------------------------------------------------------------------------------------------

/** An open job's summary, as a reader gets it. */
export interface SnapshotLine {
  boardKey: string;
  jobId: string;
  title: string;
  jobUrl: string;
  applyUrl?: string;
  companyName?: string;
  workplace?: CatalogJob['workplace'];
  employmentType?: string;
  salary?: CatalogJob['salary'];
  postedAt?: string;
  locations: CatalogJob['locations'];
  countries?: string[];
  remoteCountries?: string[];
  field: string;
  family?: string;
  occ: CatalogJob['occ'];
  level?: CatalogJob['level'];
  grade?: string;
  facets?: Record<string, unknown>;
  classifierVersion: number;
  firstSeenAt: string;
  changedAt: string;
  rev: number;
  repostOf?: string;
  dupKey: string;
  descriptionHash?: string;
  /** Whether the job's text is stored (`catalog/descriptions/`). */
  hasDescription: boolean;
  source: CatalogJob['source'];
  /** The family's sequence number when the job entered this family's files. */
  seq: number;
  /** The job this one duplicates (another board of the same employer); readers skip the line. */
  dupOf?: string;
}

function lineOf(job: CatalogJob, seq: number): SnapshotLine {
  return {
    boardKey: job.boardKey,
    jobId: job.jobId,
    title: job.title,
    jobUrl: job.jobUrl,
    ...(job.applyUrl !== undefined ? { applyUrl: job.applyUrl } : {}),
    ...(job.companyName !== undefined ? { companyName: job.companyName } : {}),
    ...(job.workplace !== undefined ? { workplace: job.workplace } : {}),
    ...(job.employmentType !== undefined ? { employmentType: job.employmentType } : {}),
    ...(job.salary !== undefined ? { salary: job.salary } : {}),
    ...(job.postedAt !== undefined ? { postedAt: job.postedAt } : {}),
    locations: job.locations,
    ...(job.countries !== undefined ? { countries: job.countries } : {}),
    ...(job.remoteCountries !== undefined ? { remoteCountries: job.remoteCountries } : {}),
    field: job.field,
    ...(job.family !== undefined ? { family: job.family } : {}),
    occ: job.occ,
    ...(job.level !== undefined ? { level: job.level } : {}),
    ...(job.grade !== undefined ? { grade: job.grade } : {}),
    ...(job.facets !== undefined ? { facets: job.facets } : {}),
    classifierVersion: job.classifierVersion,
    firstSeenAt: job.firstSeenAt,
    changedAt: job.changedAt,
    rev: job.rev,
    ...(job.repostOf !== undefined ? { repostOf: job.repostOf } : {}),
    dupKey: job.dupKey,
    ...(job.descriptionHash !== undefined ? { descriptionHash: job.descriptionHash } : {}),
    hasDescription: job.detail.state === 'fetched',
    source: job.source,
    seq,
  };
}

/** A shard as it is stored: its number, then its lines. */
export interface ShardFile {
  seq: number;
  lines: SnapshotLine[];
}

/** The file's text: a header line, then one job a line. */
export function shardText(file: ShardFile): string {
  const header = JSON.stringify({ v: 1, seq: file.seq, jobs: file.lines.length });
  return `${[header, ...file.lines.map((line) => JSON.stringify(line))].join('\n')}\n`;
}

/** Throws on a file that is not one of ours: the batch fails, and the weekly repair rebuilds. */
export function readShard(text: string): ShardFile {
  const rows = text.split('\n').filter((row) => row !== '');
  const header = JSON.parse(rows[0] ?? 'null') as { v?: unknown; seq?: unknown } | null;
  if (header?.v !== 1 || !Number.isSafeInteger(header.seq)) {
    throw new Error('Not a snapshot file: no header');
  }
  const lines = rows.slice(1).map((row) => {
    const line = JSON.parse(row) as SnapshotLine;
    if (
      typeof line?.jobId !== 'string' ||
      typeof line.boardKey !== 'string' ||
      typeof line.dupKey !== 'string' ||
      !Number.isSafeInteger(line.rev) ||
      !Number.isSafeInteger(line.seq)
    ) {
      throw new Error('Not a snapshot file: a line is not a job');
    }
    return line;
  });
  return { seq: header.seq as number, lines };
}

export interface ManifestFamily {
  /** The family's sequence number: a reader's marker. */
  seq: number;
  /** How many shards the family has; their names are `shardName(shards, 0…)`. */
  shards: number;
  /** Per shard that was ever written: its committed number, and its jobs without duplicates. */
  files: Record<string, { seq: number; jobs: number }>;
  jobs: number;
  updatedAt: string;
}

export interface Manifest {
  v: 1;
  country: string;
  field: string;
  updatedAt: string;
  families: Record<string, ManifestFamily>;
}

export function readManifest(text: string): Manifest {
  const manifest = JSON.parse(text) as Manifest | null;
  if (manifest?.v !== 1 || typeof manifest.families !== 'object' || manifest.families === null) {
    throw new Error('Not a snapshot manifest');
  }
  for (const family of Object.values(manifest.families)) {
    if (
      !Number.isSafeInteger(family?.seq) ||
      !Number.isSafeInteger(family.shards) ||
      family.shards < 1 ||
      typeof family.files !== 'object' ||
      family.files === null
    ) {
      throw new Error('Not a snapshot manifest: a family is not readable');
    }
  }
  return manifest;
}

/**
 * The contract for a reader: which of a shard's lines are jobs, and which are new since the
 * reader's marker (the family's `seq` when it last read the manifest; 0 for a first read).
 * `committed` is the shard's number in the manifest the reader has just read. A line above
 * it is a job, but not new yet: it will be committed with a higher number.
 */
export function readLines(
  file: ShardFile,
  committed: number,
  marker: number,
): { jobs: SnapshotLine[]; fresh: SnapshotLine[] } {
  const jobs = file.lines.filter((line) => line.dupOf === undefined);
  return { jobs, fresh: jobs.filter((line) => line.seq > marker && line.seq <= committed) };
}

// ---------------------------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------------------------

/** What a batch says of one job in one family's files. */
export interface FamilyChange {
  jobId: string;
  /** The job's `rev` after the change (of a deleted job: its last). */
  rev: number;
  /** The job as it now is, when it belongs in this family's files; absent when it does not. */
  job?: CatalogJob;
  /** Every `dupKey` the job had in this family in the batch: where its line may be. */
  dupKeys: string[];
}

export interface GroupChanges {
  placement: Placement;
  changes: FamilyChange[];
}

/** A change of the table, as its stream gives it: the job before and after. */
export interface JobRecord {
  old?: CatalogJob;
  new?: CatalogJob;
}

const placementId = (p: Placement) => `${p.country}/${p.field}/${p.family}`;

/**
 * A batch's records, in the stream's order, as changes per file group. Only a job's last
 * record counts: every group one of its records names gets that last state, or its removal.
 */
export function groupChanges(records: readonly JobRecord[]): GroupChanges[] {
  interface Touched {
    placement: Placement;
    dupKeys: Set<string>;
  }
  const jobs = new Map<string, { last: JobRecord; touched: Map<string, Touched> }>();
  for (const record of records) {
    const image = record.new ?? record.old;
    if (image === undefined) continue;
    const id = `${image.boardKey}\n${image.jobId}`;
    const entry = jobs.get(id) ?? { last: record, touched: new Map<string, Touched>() };
    entry.last = record;
    for (const job of [record.old, record.new]) {
      if (job === undefined) continue;
      for (const placement of placements(job)) {
        const key = placementId(placement);
        const touched = entry.touched.get(key) ?? { placement, dupKeys: new Set<string>() };
        touched.dupKeys.add(job.dupKey);
        entry.touched.set(key, touched);
      }
    }
    jobs.set(id, entry);
  }
  const groups = new Map<string, GroupChanges>();
  for (const { last, touched } of jobs.values()) {
    const now = last.new;
    const image = (now ?? last.old) as CatalogJob;
    const stays = new Set(now ? placements(now).map(placementId) : []);
    for (const [key, { placement, dupKeys }] of touched) {
      const group = groups.get(key) ?? { placement, changes: [] };
      group.changes.push({
        jobId: image.jobId,
        rev: image.rev,
        ...(now !== undefined && stays.has(key) ? { job: now } : {}),
        dupKeys: [...dupKeys],
      });
      groups.set(key, group);
    }
  }
  return [...groups.values()];
}

/** The shards a family's changes may touch, by name. */
export function shardsTouched(
  family: ManifestFamily | undefined,
  changes: readonly FamilyChange[],
): string[] {
  const shards = family?.shards ?? 1;
  const names = new Set<string>();
  for (const change of changes) {
    for (const dupKey of change.dupKeys) names.add(shardName(shards, shardOf(dupKey, shards)));
  }
  return [...names].sort();
}

/**
 * Marks duplicates: two jobs on different boards with one `dupKey` (the employer, the cleaned
 * title and the city) and the same description. Never two jobs of one board. The one first
 * seen stays (then the lower ID); the others name it in `dupOf`. Returns whether a line changed.
 */
function markDuplicates(lines: SnapshotLine[]): boolean {
  const groups = new Map<string, SnapshotLine[]>();
  for (const line of lines) {
    if (line.descriptionHash === undefined) continue;
    const key = `${line.dupKey}\n${line.descriptionHash}`;
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  const dupOf = new Map<SnapshotLine, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const order = [...group].sort(
      (a, b) =>
        (a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : 0) ||
        (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0) ||
        (a.boardKey < b.boardKey ? -1 : 1),
    );
    // One line stays per board; a later board's line names the first board's.
    const kept = order[0] as SnapshotLine;
    for (const line of order.slice(1)) {
      if (line.boardKey !== kept.boardKey) dupOf.set(line, kept.jobId);
    }
  }
  let changed = false;
  for (const line of lines) {
    const now = dupOf.get(line);
    if (line.dupOf !== now) {
      changed = true;
      if (now === undefined) delete line.dupOf;
      else line.dupOf = now;
    }
  }
  return changed;
}

export interface FamilyResult {
  /** The files to write, each on condition that it has not changed since it was read. */
  write: { name: string; file: ShardFile }[];
  /** What the manifest takes once every write held: the family's entry. */
  family: ManifestFamily;
  /** Whether the manifest needs writing at all. */
  commit: boolean;
}

/**
 * Applies a batch's changes to a family's files. `files` holds every shard `shardsTouched`
 * named, as read (absent: no such file yet). Nothing given is changed in place.
 *
 * A change is skipped when the file's line for the job is as new already (a replayed record).
 * A removal takes a line only when the line is no newer than it.
 */
export function applyToFamily(
  family: ManifestFamily | undefined,
  files: ReadonlyMap<string, ShardFile | undefined>,
  changes: readonly FamilyChange[],
  now: Date,
): FamilyResult {
  const shards = family?.shards ?? 1;
  const headers = [...files.values()].map((file) => file?.seq ?? 0);
  const stamp = Math.max(family?.seq ?? 0, ...headers) + 1;
  const committed = (name: string) => family?.files[name]?.seq ?? 0;

  // Each file's lines by job; a line that is not committed is stamped again.
  const state = new Map<
    string,
    { lines: Map<string, SnapshotLine>; changed: boolean; seq: number }
  >();
  for (const [name, file] of files) {
    const lines = new Map<string, SnapshotLine>();
    let changed = false;
    for (const line of file?.lines ?? []) {
      const pending = line.seq > committed(name);
      if (pending) changed = true;
      lines.set(line.jobId, pending ? { ...line, seq: stamp } : { ...line });
    }
    state.set(name, { lines, changed, seq: file?.seq ?? 0 });
  }
  const at = (dupKey: string) => {
    const name = shardName(shards, shardOf(dupKey, shards));
    const shard = state.get(name);
    if (shard === undefined) throw new Error(`The shard ${name} was not read`);
    return shard;
  };

  for (const change of changes) {
    const places = [...new Set([...change.dupKeys, ...(change.job ? [change.job.dupKey] : [])])]
      .map(at)
      .filter((shard, index, all) => all.indexOf(shard) === index);
    const held = places.flatMap((shard) => {
      const line = shard.lines.get(change.jobId);
      return line ? [{ shard, line }] : [];
    });
    const newest = held.reduce<SnapshotLine | undefined>(
      (best, { line }) => (best === undefined || line.rev > best.rev ? line : best),
      undefined,
    );
    if (change.job !== undefined) {
      if (newest !== undefined && newest.rev >= change.job.rev) continue;
      for (const { shard } of held) shard.lines.delete(change.jobId);
      const target = at(change.job.dupKey);
      target.lines.set(change.jobId, lineOf(change.job, newest?.seq ?? stamp));
      for (const { shard } of held) shard.changed = true;
      target.changed = true;
    } else {
      for (const { shard, line } of held) {
        if (line.rev > change.rev) continue;
        shard.lines.delete(change.jobId);
        shard.changed = true;
      }
    }
  }

  const write: FamilyResult['write'] = [];
  const entry: ManifestFamily = {
    seq: family?.seq ?? 0,
    shards,
    files: { ...(family?.files ?? {}) },
    jobs: 0,
    updatedAt: family?.updatedAt ?? now.toISOString(),
  };
  let commit = false;
  for (const [name, shard] of [...state].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const lines = [...shard.lines.values()].sort((a, b) =>
      a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0,
    );
    if (markDuplicates(lines)) shard.changed = true;
    const seq = shard.changed ? stamp : shard.seq;
    if (shard.changed) write.push({ name, file: { seq, lines } });
    // A file that was written and never committed (its writer stopped) is committed here,
    // though this batch changes nothing in it.
    if (seq !== committed(name) && (shard.changed || files.get(name) !== undefined)) {
      entry.files[name] = { seq, jobs: lines.filter((line) => line.dupOf === undefined).length };
      entry.seq = Math.max(entry.seq, seq);
      commit = true;
    }
  }
  if (commit) entry.updatedAt = now.toISOString();
  entry.jobs = Object.entries(entry.files)
    .filter(([name]) => name.startsWith(`${shards}-`))
    .reduce((sum, [, file]) => sum + file.jobs, 0);
  return { write, family: entry, commit };
}

// ---------------------------------------------------------------------------------------------
// Writing: files first, then the manifest
// ---------------------------------------------------------------------------------------------

/** What a stored object was read as: its text and the version to write it back against. */
export interface Stored {
  text: string;
  version: string;
}

/**
 * The snapshots' storage. `put` writes only when the object is still at `version` (`undefined`:
 * only when there is none), and says whether it did.
 */
export interface SnapshotStore {
  get(key: string): Promise<Stored | undefined>;
  put(key: string, text: string, version: string | undefined): Promise<boolean>;
}

/** Thrown when a writer lost its conditional writes `PUBLISH_ATTEMPTS` times in a row. */
export class PublishContendedError extends Error {
  constructor(key: string) {
    super(`The snapshots of ${key} kept changing under the write`);
    this.name = 'PublishContendedError';
  }
}

export interface PublishReport {
  /** Shard files written, over all attempts. */
  files: number;
  /** Attempts that lost a conditional write and started again. */
  retries: number;
}

/**
 * Applies changes to one country and field: every family's files, then the one manifest. A
 * lost conditional write (another publisher was there) starts again from the manifest; what
 * this attempt already wrote stays in the files as lines that are not committed, and the next
 * attempt, or whoever else writes the file, stamps them again.
 */
export async function publishGroups(
  store: SnapshotStore,
  country: string,
  field: string,
  groups: readonly GroupChanges[],
  now: Date,
): Promise<PublishReport> {
  const report: PublishReport = { files: 0, retries: 0 };
  const key = manifestKey(country, field);
  attempts: for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) report.retries += 1;
    const stored = await store.get(key);
    const manifest: Manifest = stored
      ? readManifest(stored.text)
      : { v: 1, country, field, updatedAt: now.toISOString(), families: {} };
    const families = { ...manifest.families };
    let commit = false;
    for (const { placement, changes } of groups) {
      const family = manifest.families[placement.family];
      const names = shardsTouched(family, changes);
      const read = await Promise.all(names.map((name) => store.get(shardKey(placement, name))));
      const files = new Map(
        names.map((name, i) => [name, read[i] ? readShard((read[i] as Stored).text) : undefined]),
      );
      const result = applyToFamily(family, files, changes, now);
      for (const { name, file } of result.write) {
        const version = read[names.indexOf(name)]?.version;
        const held = await store.put(shardKey(placement, name), shardText(file), version);
        if (!held) continue attempts;
        report.files += 1;
      }
      if (result.commit) {
        families[placement.family] = result.family;
        commit = true;
      }
    }
    if (!commit) return report;
    const next: Manifest = { ...manifest, updatedAt: now.toISOString(), families };
    if (await store.put(key, `${JSON.stringify(next)}\n`, stored?.version)) return report;
  }
  throw new PublishContendedError(key);
}
