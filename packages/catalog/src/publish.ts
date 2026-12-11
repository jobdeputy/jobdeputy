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
 * - A line whose number is above its shard's committed number is not committed. The next
 *   writer of the file commits it with its own write, so a write whose publisher stopped
 *   before the commit is finished by the next one. It stamps such a line again only when the
 *   family's number has reached the line's since (another shard was committed meanwhile).
 * So a line is never committed with a number a reader could already hold as a marker.
 *
 * A job that leaves a file leaves a mark there with its `rev` for two days, so an older record
 * of the stream that comes again does not put the job back.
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
/**
 * How long a file remembers a job that left it. The stream keeps a record a day, so no record
 * older than the mark can come again after this.
 */
export const GONE_KEPT_MS = 48 * 3_600_000;

// ---------------------------------------------------------------------------------------------
// Where a job is published
// ---------------------------------------------------------------------------------------------

/** One file group: a country's jobs of one family of one field. */
export interface Placement {
  country: string;
  field: string;
  family: string;
}

/** The country code no country has: the only place a test board's job is ever published. */
export const TEST_COUNTRY = 'zz';

const COUNTRY = /^[a-z]{2}$/;
// A field's or a family's name, as a folder of the snapshots (`checkPack` holds a pack to it).
const PATH_PART = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** What a publisher may be told. */
export interface PublishOptions {
  /**
   * Publish the dev test route's boards too, and only under `TEST_COUNTRY`. Only where a test
   * reads the files back and no person does: a personal or PR stack.
   */
  testBoards?: boolean;
}

/** What says where a job is published: all the weekly repair reads of most jobs. */
export type PlacedJob = Pick<
  CatalogJob,
  'boardKey' | 'closedAt' | 'field' | 'family' | 'countries' | 'remoteCountries'
>;

/** Why a job is in no file, or `undefined` for a job that is published. */
export function unpublished(
  job: PlacedJob,
  options: PublishOptions = {},
): 'closed' | 'test' | 'no_country' | 'bad_name' | undefined {
  if (job.closedAt !== undefined) return 'closed';
  // A test board's job is never in a real country's file, whatever places it names.
  if (job.boardKey.startsWith(TEST_BOARD_PREFIX)) {
    if (!options.testBoards || !countriesOf(job).includes(TEST_COUNTRY)) return 'test';
  }
  if (!PATH_PART.test(job.field) || !PATH_PART.test(job.family ?? NO_FAMILY)) return 'bad_name';
  if (countriesOf(job).length === 0) return 'no_country';
  return undefined;
}

const isTestBoard = (job: PlacedJob) => job.boardKey.startsWith(TEST_BOARD_PREFIX);

/** Where the job is and where it is open as a remote job: lowercase, each once, in order. */
function countriesOf(job: PlacedJob): string[] {
  const all = [...(job.countries ?? []), ...(job.remoteCountries ?? [])]
    .filter((country): country is string => typeof country === 'string')
    .map((country) => country.toLowerCase())
    .filter((country) => COUNTRY.test(country));
  return [...new Set(all)].sort();
}

/** The file groups an open job is in: one per country. None for a job that is not published. */
export function placements(job: PlacedJob, options: PublishOptions = {}): Placement[] {
  if (unpublished(job, options) !== undefined) return [];
  const countries = isTestBoard(job) ? [TEST_COUNTRY] : countriesOf(job);
  return countries.map((country) => ({
    country,
    field: job.field,
    family: job.family ?? NO_FAMILY,
  }));
}

export const manifestKey = (country: string, field: string) =>
  `${SNAPSHOT_PREFIX}${country}/${field}/manifest.json`;

/** A shard's name carries the family's shard count, so two layouts never share a file. */
export const shardName = (shards: number, index: number) => `${shards}-${index}`;

/** Every shard of a family with that many. */
export const shardNames = (shards: number) =>
  Array.from({ length: Math.max(1, shards) }, (_, index) => shardName(shards, index));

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
  /**
   * On a duplicate: no reader was ever shown it as a job. `entered`: it came into the file as
   * a duplicate. `pending`: it was hidden before the write that brought it was committed, as
   * far as the publisher that hid it could tell. (One that held an older manifest marks a line
   * readers were shown; that line is then told a second time, which is accepted. Nothing in
   * the files tells the two apart afterwards, so the mark is never taken back.)
   */
  unseen?: 'entered' | 'pending';
}

const strings = (value: unknown) =>
  value === undefined || (Array.isArray(value) && value.every((v) => typeof v === 'string'));

/** A whole number past 2^53 is read as a BigInt, which no file's line can hold. */
function holdsBigInt(value: unknown): boolean {
  if (typeof value === 'bigint') return true;
  if (typeof value !== 'object' || value === null) return false;
  return Object.values(value).some(holdsBigInt);
}

/**
 * What the rules read of a job, checked: an item written by hand may lack any of it, and a
 * line made from such a job could be one no reader of the file accepts.
 */
export function isWholeJob(job: unknown): job is CatalogJob {
  if (typeof job !== 'object' || job === null) return false;
  const j = job as Partial<Record<keyof CatalogJob, unknown>>;
  return (
    typeof j.boardKey === 'string' &&
    typeof j.jobId === 'string' &&
    // As a file's line must have it: a whole number.
    Number.isSafeInteger(j.rev) &&
    typeof j.dupKey === 'string' &&
    typeof j.field === 'string' &&
    (j.family === undefined || typeof j.family === 'string') &&
    typeof j.detail === 'object' &&
    j.detail !== null &&
    strings(j.countries) &&
    strings(j.remoteCountries) &&
    Array.isArray(j.locations) &&
    !holdsBigInt(job)
  );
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

/** Where a job's description is stored (#381 writes it; the publisher removes it). */
export const descriptionKey = (boardKey: string, jobId: string) =>
  `catalog/descriptions/${boardKey}/${jobId}.txt.gz`;

export const ARCHIVE_PREFIX = 'catalog/archive/';

/**
 * Where a batch's expired jobs are archived: by the month and day the first of them was
 * deleted, under the stream's own ID of that record (unique in the whole stream, where a
 * sequence number is only its place in one shard), so a batch that is retried writes the
 * same file again and no other batch does.
 */
export function archiveKey(deletedAt: Date, recordId: string): string {
  const day = deletedAt.toISOString().slice(0, 10);
  if (!/^[0-9a-zA-Z]{1,64}$/.test(recordId)) throw new Error(`Not a stream record ID: ${recordId}`);
  return `${ARCHIVE_PREFIX}${day.slice(0, 7)}/${day.slice(8)}/${recordId}.jsonl.gz`;
}

/** An expired job's summary, for statistics: what a reader's line held, and how it ended. */
export function archiveLine(job: CatalogJob): Record<string, unknown> {
  const { seq: _seq, ...summary } = lineOf(job, 0);
  return {
    ...summary,
    ...(job.closedAt !== undefined ? { closedAt: job.closedAt } : {}),
    ...(job.closedReason !== undefined ? { closedReason: job.closedReason } : {}),
  };
}

/** A job that left the file: an older record of it is not applied. Not a job, for a reader. */
export interface GoneMark {
  gone: string;
  rev: number;
  at: string;
}

/**
 * A published file or manifest that cannot be read as one. No retry mends it: the weekly
 * repair rebuilds it.
 */
export class SnapshotDamagedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotDamagedError';
  }
}

/** A shard as it is stored: its number, its lines, and the jobs that left it of late. */
export interface ShardFile {
  seq: number;
  lines: SnapshotLine[];
  gone: GoneMark[];
}

/** The file's text: a header line, one job a line, then one line for each job that left. */
export function shardText(file: ShardFile): string {
  const header = JSON.stringify({ v: 1, seq: file.seq, jobs: file.lines.length });
  const rows = [header, ...file.lines.map((line) => JSON.stringify(line))];
  for (const mark of file.gone) rows.push(JSON.stringify(mark));
  return `${rows.join('\n')}\n`;
}

/** A row of a file or a manifest as JSON; text that is none is a damaged file. */
function parsed(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new SnapshotDamagedError(`Not a snapshot ${what}: it is not JSON`);
  }
}

/** Throws on a file that is not one of ours: the batch fails, and the weekly repair rebuilds. */
export function readShard(text: string): ShardFile {
  const rows = text.split('\n').filter((row) => row !== '');
  const header = parsed(rows[0] ?? 'null', 'file') as {
    v?: unknown;
    seq?: unknown;
    jobs?: unknown;
  } | null;
  if (header?.v !== 1 || !Number.isSafeInteger(header.seq) || !Number.isSafeInteger(header.jobs)) {
    throw new SnapshotDamagedError('Not a snapshot file: no header');
  }
  const lines: SnapshotLine[] = [];
  const gone: GoneMark[] = [];
  const jobs = header.jobs;
  for (const [index, row] of rows.slice(1).entries()) {
    if (index >= (jobs as number)) {
      const mark = parsed(row, 'file') as GoneMark;
      if (
        typeof mark?.gone !== 'string' ||
        !Number.isSafeInteger(mark.rev) ||
        typeof mark.at !== 'string'
      ) {
        throw new SnapshotDamagedError('Not a snapshot file: a line is not a job that left');
      }
      gone.push(mark);
      continue;
    }
    const line = parsed(row, 'file') as SnapshotLine;
    if (
      typeof line?.jobId !== 'string' ||
      typeof line.boardKey !== 'string' ||
      typeof line.dupKey !== 'string' ||
      !Number.isSafeInteger(line.rev) ||
      !Number.isSafeInteger(line.seq)
    ) {
      throw new SnapshotDamagedError('Not a snapshot file: a line is not a job');
    }
    lines.push(line);
  }
  if (jobs !== lines.length) throw new SnapshotDamagedError('Not a snapshot file: it is cut short');
  return { seq: header.seq as number, lines, gone };
}

export interface ManifestFamily {
  /** The family's sequence number: a reader's marker. */
  seq: number;
  /** How many shards the family has; their names are `shardName(shards, 0…)`. */
  shards: number;
  /**
   * Per shard of this count that was ever written: its committed number, and its jobs
   * without duplicates.
   */
  files: Record<string, { seq: number; jobs: number }>;
  jobs: number;
  updatedAt: string;
  /**
   * When the weekly repair last changed the shard count (`reshardFamily`); absent while it
   * never has. The files of the count before stay for readers that hold the manifest before,
   * and are removed some days after this time.
   */
  shardsAt?: string;
}

export interface Manifest {
  v: 1;
  country: string;
  field: string;
  updatedAt: string;
  families: Record<string, ManifestFamily>;
}

export function readManifest(text: string): Manifest {
  const manifest = parsed(text, 'manifest') as Manifest | null;
  if (manifest?.v !== 1 || typeof manifest.families !== 'object' || manifest.families === null) {
    throw new SnapshotDamagedError('Not a snapshot manifest');
  }
  for (const family of Object.values(manifest.families)) {
    if (
      !Number.isSafeInteger(family?.seq) ||
      !Number.isSafeInteger(family.shards) ||
      family.shards < 1 ||
      typeof family.files !== 'object' ||
      family.files === null
    ) {
      throw new SnapshotDamagedError('Not a snapshot manifest: a family is not readable');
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
  /**
   * Only the weekly repair, from its own read of the table: the file's line is of an earlier
   * life of the item (the line's `rev` is above the job's, or the job is gone: its time to
   * live deleted it, and the posting may have been listed again from `rev` 1). The line is
   * replaced, or taken out, whatever its `rev`, and taking it out leaves no mark: a mark with
   * the earlier life's `rev` would keep the posting out when it is listed again, and no record
   * of that life can still come (the stream keeps a day; a closed job is kept fourteen).
   *
   * `revs`: the `rev` of each line the repair judged. Only such a line is touched: one the
   * stream has written since (another `rev`) is left as it is, and the next run judges again.
   */
  asIs?: { revs: readonly number[] };
  /**
   * Only the weekly repair: shards that hold a line of the job though none of `dupKeys` names
   * them (a line in the wrong shard). The line is taken out there as from any shard the job
   * has left. Names of another shard count are left out.
   */
  lineIn?: readonly string[];
}

export interface GroupChanges {
  placement: Placement;
  changes: FamilyChange[];
  /**
   * Shards to read though no change names them (the weekly repair): a file that was written
   * and never committed is committed then, and one the manifest lists that is not there is
   * written again. Names of another shard count are left out.
   */
  shards?: readonly string[];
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
export function groupChanges(
  records: readonly JobRecord[],
  options: PublishOptions = {},
): GroupChanges[] {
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
      for (const placement of placements(job, options)) {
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
    const stays = new Set(now ? placements(now, options).map(placementId) : []);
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
  const all = shardNames(shards);
  const names = new Set<string>();
  for (const change of changes) {
    for (const dupKey of change.dupKeys) names.add(shardName(shards, shardOf(dupKey, shards)));
    for (const name of change.lineIn ?? []) if (all.includes(name)) names.add(name);
  }
  return [...names].sort();
}

/**
 * Marks duplicates: jobs on different boards with one `dupKey` (the employer, the cleaned
 * title and the city) and the same description. Never two jobs of one board: a board's first
 * such job stands for the other boards' first, its second for their second, and so on. Of the
 * boards, the one whose job was first seen is kept (then the lower ID); the others' lines name
 * its job in `dupOf`. Returns whether a line changed, and the lines that were a duplicate and
 * are a job of their own now, each with the job it named.
 */
function markDuplicates(lines: SnapshotLine[]): {
  changed: boolean;
  shown: { line: SnapshotLine; named: string }[];
} {
  const older = (a: SnapshotLine, b: SnapshotLine) =>
    (a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : 0) ||
    (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0) ||
    (a.boardKey < b.boardKey ? -1 : a.boardKey > b.boardKey ? 1 : 0);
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
    const boards = new Map<string, SnapshotLine[]>();
    for (const line of [...group].sort(older)) {
      const board = boards.get(line.boardKey);
      if (board) board.push(line);
      else boards.set(line.boardKey, [line]);
    }
    if (boards.size < 2) continue;
    // The boards in the order of their first job; each place in a board's list has one keeper.
    const lists = [...boards.values()];
    const longest = Math.max(...lists.map((list) => list.length));
    for (let place = 0; place < longest; place += 1) {
      const here = lists.flatMap((list) => (list[place] ? [list[place] as SnapshotLine] : []));
      const kept = here[0] as SnapshotLine;
      for (const line of here.slice(1)) dupOf.set(line, kept.jobId);
    }
  }
  const shown: { line: SnapshotLine; named: string }[] = [];
  let changed = false;
  for (const line of lines) {
    const now = dupOf.get(line);
    if (line.dupOf === now) continue;
    changed = true;
    if (now === undefined) {
      shown.push({ line, named: line.dupOf as string });
      delete line.dupOf;
    } else line.dupOf = now;
  }
  return { changed, shown };
}

export interface FamilyResult {
  /** The files to write, each on condition that it has not changed since it was read. */
  write: { name: string; file: ShardFile }[];
  /** What the manifest takes once every write held: the family's entry. */
  family: ManifestFamily;
  /** Whether the manifest needs writing at all. */
  commit: boolean;
}

/** A shard while a write of its family is worked out. */
interface Shard {
  lines: Map<string, SnapshotLine>;
  gone: Map<string, GoneMark>;
  /** The lines this batch took out, and the jobs it put in as new lines. */
  left: Map<string, SnapshotLine>;
  entered: Set<string>;
  changed: boolean;
  seq: number;
  /** The number the manifest has committed for the file its lines were read from. */
  committed: number;
  /** Whether the file was there when it was read. */
  there: boolean;
  /** Lines known not to be committed, whatever their number (`splitFamily`). */
  pending?: ReadonlySet<string>;
}

/**
 * Applies a batch's changes to a family's files. `files` holds every shard `shardsTouched`
 * named, as read (absent: no such file yet). Nothing given is changed in place.
 *
 * A change is skipped when the file's line for the job is as new already (a replayed record),
 * or when the job has left the file since. A removal takes a line only when the line is no
 * newer than it.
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

  // Each file's lines by job. A line that is not committed keeps its number while no reader
  // can hold it as a marker: once the family's number has reached it, it is stamped again.
  const state = new Map<string, Shard>();
  for (const [name, file] of files) {
    const lines = new Map<string, SnapshotLine>();
    // A file the manifest lists and that is not there (the weekly repair removed one that
    // could not be read) is written again, empty if nothing is in it: a reader of the
    // manifest finds every file it names.
    let changed = file === undefined && family !== undefined && Object.hasOwn(family.files, name);
    for (const line of file?.lines ?? []) {
      const again = line.seq > committed(name) && line.seq <= (family?.seq ?? 0);
      if (again) changed = true;
      lines.set(line.jobId, again ? { ...line, seq: stamp } : { ...line });
    }
    // A mark holds for two days, whether or not the file was written since: a posting listed
    // again after its closed item expired starts at `rev` 1, and must not be kept out.
    const gone = new Map(
      (file?.gone ?? [])
        .filter((mark) => now.getTime() - Date.parse(mark.at) < GONE_KEPT_MS)
        .map((mark) => [mark.gone, mark]),
    );
    state.set(name, {
      lines,
      gone,
      left: new Map(),
      entered: new Set(),
      changed,
      seq: file?.seq ?? 0,
      committed: committed(name),
      there: file !== undefined,
    });
  }
  const at = (dupKey: string) => {
    const name = shardName(shards, shardOf(dupKey, shards));
    const shard = state.get(name);
    if (shard === undefined) throw new Error(`The shard ${name} was not read`);
    return shard;
  };

  // Each shard on its own, so a write that held in one file and was lost in another is put
  // right by the batch's next attempt. A job whose `dupKey` moves it to another shard leaves
  // the one and enters the other with a new number.
  for (const change of changes) {
    const target = change.job ? at(change.job.dupKey) : undefined;
    const named = (change.lineIn ?? []).flatMap((name) => state.get(name) ?? []);
    const places = new Set([...change.dupKeys.map(at), ...named, ...(target ? [target] : [])]);
    for (const shard of places) {
      const line = shard.lines.get(change.jobId);
      const mark = shard.gone.get(change.jobId);
      // A change as it is touches only the line the repair judged.
      const judged = change.asIs !== undefined && line !== undefined;
      if (judged && !change.asIs?.revs.includes(line.rev)) continue;
      if (shard === target && change.job !== undefined) {
        if (!judged) {
          // As new already, or an older record of a job that has left since.
          if (line !== undefined && line.rev >= change.job.rev) continue;
          if (mark !== undefined && mark.rev >= change.job.rev) continue;
        }
        // `dupOf` stays until the duplicates are marked again below, which sees it change.
        shard.lines.set(change.jobId, {
          ...lineOf(change.job, line?.seq ?? stamp),
          ...(line?.dupOf !== undefined ? { dupOf: line.dupOf } : {}),
          ...(line?.unseen ? { unseen: line.unseen } : {}),
        });
        shard.gone.delete(change.jobId);
        if (line === undefined) shard.entered.add(change.jobId);
        shard.changed = true;
      } else if (change.asIs !== undefined) {
        // The table's own word of another life: the line goes, and no mark is left.
        if (line === undefined) continue;
        shard.left.set(change.jobId, line);
        shard.lines.delete(change.jobId);
        shard.changed = true;
      } else {
        if (line !== undefined && line.rev > change.rev) continue;
        if (line === undefined && mark !== undefined && mark.rev >= change.rev) continue;
        if (line !== undefined) shard.left.set(change.jobId, line);
        shard.lines.delete(change.jobId);
        shard.gone.set(change.jobId, {
          gone: change.jobId,
          rev: Math.max(change.rev, mark?.rev ?? 0),
          at: now.toISOString(),
        });
        shard.changed = true;
      }
    }
  }

  return finishFamily(family, shards, { ...(family?.files ?? {}) }, state, stamp, now);
}

/**
 * The end of every write of a family: duplicates marked, the numbers of lines that are shown
 * for the first time, the files to write and the family's entry. `listed`: the entry's files
 * to start from (their committed numbers).
 */
function finishFamily(
  family: ManifestFamily | undefined,
  shards: number,
  listed: ManifestFamily['files'],
  state: ReadonlyMap<string, Shard>,
  stamp: number,
  now: Date,
): FamilyResult {
  const committed = (name: string) => (Object.hasOwn(listed, name) ? listed[name]?.seq : 0) ?? 0;
  const write: FamilyResult['write'] = [];
  const entry: ManifestFamily = {
    seq: family?.seq ?? 0,
    shards,
    files: { ...listed },
    jobs: 0,
    updatedAt: family?.updatedAt ?? now.toISOString(),
    ...(family?.shardsAt !== undefined ? { shardsAt: family.shardsAt } : {}),
  };
  let commit = false;
  for (const [name, shard] of [...state].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const lines = [...shard.lines.values()].sort((a, b) =>
      a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0,
    );
    const marked = markDuplicates(lines);
    if (marked.changed) shard.changed = true;
    // A line that entered the file as a duplicate was shown to no reader as new; nor was one
    // that is hidden before the write that brought it was committed.
    for (const line of lines) {
      if (line.dupOf === undefined || line.unseen !== undefined) continue;
      if (shard.entered.has(line.jobId)) line.unseen = 'entered';
      else if (line.seq > shard.committed || shard.pending?.has(line.jobId)) {
        line.unseen = 'pending';
      }
    }
    // A duplicate that is a job of its own now.
    // - No reader was shown it, and the job it named has just left as its twin (the same key
    //   and text): it takes that job's place and number, so a reader that was shown the one is
    //   not told the other is new.
    // - No reader was shown it otherwise: it is new.
    // - Readers saw it before it was hidden: it keeps its number, but is never below the
    //   number of the job it named. A reader that read while that job's write was not
    //   committed was told neither, and holds a marker below that number.
    const byId = new Map(lines.map((line) => [line.jobId, line]));
    for (const { line, named } of marked.shown) {
      const place = shard.left.get(named);
      const keeper = place ?? byId.get(named);
      const twin =
        place !== undefined &&
        place.dupOf === undefined &&
        place.dupKey === line.dupKey &&
        place.descriptionHash === line.descriptionHash;
      // (A `pending` mark may be a mistake of a publisher that held an older manifest: such a
      // line was committed with its own number, and is never moved below it.)
      if (line.unseen === 'entered') line.seq = twin ? place.seq : stamp;
      else if (line.unseen === 'pending') line.seq = twin ? Math.max(line.seq, place.seq) : stamp;
      else if (keeper !== undefined) line.seq = Math.max(line.seq, keeper.seq);
      delete line.unseen;
    }
    const seq = shard.changed ? stamp : shard.seq;
    if (shard.changed) {
      const gone = [...shard.gone.values()].sort((a, b) => (a.gone < b.gone ? -1 : 1));
      write.push({ name, file: { seq, lines, gone } });
    }
    // A file that was written and never committed (its writer stopped) is committed here,
    // though this batch changes nothing in it.
    if (seq !== committed(name) && (shard.changed || shard.there)) {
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

/** How full a shard is, of `SHARD_JOBS`, when a family's shard count is set anew. */
export const SHARD_FILL = 2 / 3;

/**
 * How many shards a family of so many jobs should have, given how many it has. The count
 * changes only when its shards hold more than `SHARD_JOBS` jobs on average, or less than a
 * quarter of that; the new count fills them to two thirds, so a family that grows or shrinks
 * a little further does not change again the week after.
 */
export function shardsFor(jobs: number, shards: number): number {
  const average = jobs / Math.max(1, shards);
  if (average <= SHARD_JOBS && (shards <= 1 || average >= SHARD_JOBS / 4)) return shards;
  return Math.max(1, Math.ceil(jobs / (SHARD_JOBS * SHARD_FILL)));
}

/**
 * A family's files under another shard count. `files` holds every shard of the count the
 * manifest has, as read (absent: never written); `headers`, the numbers of files that are
 * already there under the new names (what an earlier attempt, or an earlier time with this
 * count, left: they are written over).
 *
 * - Every line keeps its number, so no reader is told again of a job it was shown. A line
 *   that was not committed is carried as one: it keeps its number, or is stamped again if
 *   the family's number has reached it, as by any write.
 * - Duplicates share a `dupKey` and so a shard, under any count: they stay together.
 * - Of a job in two of the files (between the two writes of a move) that now meet in one,
 *   the line with the higher `rev` is kept.
 * - A mark of a job that left goes into every new shard that has no line of the job as new:
 *   the mark does not say which `dupKey` the job had, and an older record that comes again
 *   may name any.
 * - Every new file is written, an empty one too: a reader finds every file the manifest names.
 */
export function splitFamily(
  family: ManifestFamily,
  files: ReadonlyMap<string, ShardFile | undefined>,
  to: number,
  headers: readonly number[],
  now: Date,
): FamilyResult {
  const stamp =
    Math.max(family.seq, ...[...files.values()].map((file) => file?.seq ?? 0), ...headers) + 1;
  const state = new Map<string, Shard & { pending: Set<string> }>();
  for (const name of shardNames(to)) {
    state.set(name, {
      lines: new Map(),
      gone: new Map(),
      left: new Map(),
      entered: new Set(),
      changed: true,
      seq: 0,
      // Which lines are not committed is known from the files they come from.
      committed: Number.MAX_SAFE_INTEGER,
      there: false,
      pending: new Set(),
    });
  }
  const marks = new Map<string, GoneMark>();
  for (const [name, file] of files) {
    const committed = (Object.hasOwn(family.files, name) ? family.files[name]?.seq : 0) ?? 0;
    for (const line of file?.lines ?? []) {
      const shard = state.get(shardName(to, shardOf(line.dupKey, to)));
      if (shard === undefined) continue;
      const held = shard.lines.get(line.jobId);
      if (held !== undefined && held.rev >= line.rev) continue;
      const open = line.seq > committed;
      shard.lines.set(
        line.jobId,
        open && line.seq <= family.seq ? { ...line, seq: stamp } : { ...line },
      );
      if (open) shard.pending.add(line.jobId);
      else shard.pending.delete(line.jobId);
    }
    for (const mark of file?.gone ?? []) {
      if (now.getTime() - Date.parse(mark.at) >= GONE_KEPT_MS) continue;
      const held = marks.get(mark.gone);
      if (held === undefined || held.rev < mark.rev) marks.set(mark.gone, mark);
    }
  }
  for (const shard of state.values()) {
    for (const mark of marks.values()) {
      const line = shard.lines.get(mark.gone);
      if (line === undefined || line.rev < mark.rev) shard.gone.set(mark.gone, mark);
    }
  }
  const result = finishFamily(family, to, {}, state, stamp, now);
  return { ...result, family: { ...result.family, shardsAt: now.toISOString() } };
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
 * lost conditional write (another publisher was there) starts again from the manifest. What
 * this attempt already wrote stays in the files as lines that are not committed; the next
 * attempt, or whoever else writes the file, commits them as they are, and stamps them again
 * only if the family's number has reached theirs meanwhile.
 *
 * Between two file writes of one attempt a job that moves from one shard to another is in
 * both files or in neither: a reader keeps one line per job, the one with the highest `rev`.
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
  // Before anything is written.
  const named = new Set<string>();
  for (const { placement } of groups) {
    if (placement.country !== country || placement.field !== field) {
      throw new Error(`A change of ${placementId(placement)} is not of ${country}/${field}`);
    }
    if (named.has(placement.family)) {
      throw new Error(`Two groups of changes name ${placementId(placement)}`);
    }
    named.add(placement.family);
  }
  attempts: for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) report.retries += 1;
    const stored = await store.get(key);
    const manifest: Manifest = stored
      ? readManifest(stored.text)
      : { v: 1, country, field, updatedAt: now.toISOString(), families: {} };
    const families = { ...manifest.families };
    let commit = false;
    for (const { placement, changes, shards } of groups) {
      // Its own entry only: `constructor` is a name a family may have.
      const family = Object.hasOwn(manifest.families, placement.family)
        ? manifest.families[placement.family]
        : undefined;
      const all = shardNames(family?.shards ?? 1);
      const also = (shards ?? []).filter((name) => all.includes(name));
      const names = [...new Set([...shardsTouched(family, changes), ...also])].sort();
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

/** Whether an error says a stored object is no file of the snapshots. */
export const isDamaged = (error: unknown): boolean =>
  error instanceof SnapshotDamagedError ||
  // The store's own error for bytes that are not gzip has the same name.
  (error instanceof Error && error.name === 'SnapshotDamagedError');

export interface ReshardReport {
  from: number;
  to: number;
  files: number;
  retries: number;
}

/**
 * Only the weekly repair: gives a family the shard count its size asks for (`shardsFor` of
 * the jobs its manifest counts), if that is another than it has. The new files are written
 * first, under names no manifest has, then the manifest names them, on condition that it has
 * not changed since it was read: whatever a publisher committed meanwhile starts this again,
 * and a publisher that held the manifest before loses its own commit and applies its batch
 * again, to the new files. The files of the count before are left as they are, for a reader
 * that holds the manifest before; the repair removes them days later.
 *
 * Nothing is done, and `undefined` returned, when the count is right, or when a file of the
 * family is missing or cannot be read: the repair mends that first, and the count waits.
 */
export async function reshardFamily(
  store: SnapshotStore,
  placement: Placement,
  now: Date,
  wanted: (jobs: number, shards: number) => number = shardsFor,
): Promise<ReshardReport | undefined> {
  const key = manifestKey(placement.country, placement.field);
  const report = { files: 0, retries: 0 };
  attempts: for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) report.retries += 1;
    const stored = await store.get(key);
    if (stored === undefined) return undefined;
    const manifest = readManifest(stored.text);
    const family = Object.hasOwn(manifest.families, placement.family)
      ? manifest.families[placement.family]
      : undefined;
    if (family === undefined) return undefined;
    const to = wanted(family.jobs, family.shards);
    if (!Number.isSafeInteger(to) || to < 1 || to === family.shards) return undefined;

    const files = new Map<string, ShardFile | undefined>();
    for (const name of shardNames(family.shards)) {
      try {
        const read = await store.get(shardKey(placement, name));
        if (read === undefined && Object.hasOwn(family.files, name)) return undefined;
        files.set(name, read === undefined ? undefined : readShard(read.text));
      } catch (error) {
        if (isDamaged(error)) return undefined;
        throw error;
      }
    }
    // What is under the new names already: written over, each as the object that was read.
    const names = shardNames(to);
    const there: { version?: string; seq: number }[] = [];
    for (const name of names) {
      let read: Stored | undefined;
      try {
        read = await store.get(shardKey(placement, name));
        there.push(
          read === undefined
            ? { seq: 0 }
            : { version: read.version, seq: readShard(read.text).seq },
        );
      } catch (error) {
        if (!isDamaged(error)) throw error;
        const version = read?.version ?? (error as { version?: unknown }).version;
        if (typeof version !== 'string') throw error;
        there.push({ version, seq: 0 });
      }
    }
    const result = splitFamily(
      family,
      files,
      to,
      there.map(({ seq }) => seq),
      now,
    );
    for (const { name, file } of result.write) {
      const version = there[names.indexOf(name)]?.version;
      if (!(await store.put(shardKey(placement, name), shardText(file), version))) {
        continue attempts;
      }
      report.files += 1;
    }
    const next: Manifest = {
      ...manifest,
      updatedAt: now.toISOString(),
      families: { ...manifest.families, [placement.family]: result.family },
    };
    if (await store.put(key, `${JSON.stringify(next)}\n`, stored.version)) {
      return { from: family.shards, to, ...report };
    }
  }
  throw new PublishContendedError(key);
}
