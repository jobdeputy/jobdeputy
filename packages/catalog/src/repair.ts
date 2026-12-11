/**
 * #382 (docs/flows/catalog.md, "Publishing", Repair): the weekly repair of the snapshots. No
 * AWS: the table and the files are read and written through what the caller passes in.
 *
 * The publisher builds the files from the table's stream, and the stream keeps a record a
 * day: a batch it gave up, or a job written before the publisher existed, is in no file. The
 * repair compares every file with the table and puts right what differs:
 *
 * 1. One pass over the whole table, keeping of each open job only where it is published, its
 *    `rev` and its `dupKey`.
 * 2. Per country, field and family: every shard file is read and compared with the pass, job
 *    by job. A job is a candidate when the file has no line for it, a line of another `rev`,
 *    a line in the wrong shard, or a line the pass saw no job for.
 * 3. The pass is minutes old by then, so each candidate is read again from the table (a
 *    strongly consistent read): what that read says is applied, by the publisher's own rules
 *    (`applyToFamily`: conditional writes, `rev`, the sequence numbers). A job the stream has
 *    brought meanwhile is left alone.
 *
 * A difference is real when the table's change is more than an hour old: the publisher had
 * the time and did not bring it. A younger one is a wave still on its way; it is put right
 * all the same, and not counted.
 *
 * Also: a file that was written and never committed is committed, and a file that cannot be
 * read is removed and built again from the table (its jobs are then new to every reader,
 * once more). A manifest that cannot be read is not mended here: the numbers readers hold as
 * markers are in it, so it is reported and left as it is.
 */
import type { CatalogJob } from '@jobdeputy/shared';
import {
  type FamilyChange,
  GONE_KEPT_MS,
  isWholeJob,
  type Manifest,
  type ManifestFamily,
  manifestKey,
  type Placement,
  type PublishOptions,
  placements,
  publishGroups,
  readManifest,
  readShard,
  type ShardFile,
  SNAPSHOT_PREFIX,
  SnapshotDamagedError,
  type SnapshotStore,
  shardKey,
  shardName,
  shardNames,
  shardOf,
} from './publish.js';

/** A change of the table the publisher has had this long is one it should have brought. */
export const REPAIR_GRACE_MS = 3_600_000;
/**
 * The most jobs one run reads again one by one. A run that needs more stops there and says
 * so; the next run goes on (what it put right is not a candidate again).
 */
export const REPAIR_READS = 100_000;
/** How many real differences a report names. */
export const REPAIR_EXAMPLES = 20;

/** What the pass over the table reads of each job. */
export const SCANNED_ATTRIBUTES = [
  'boardKey',
  'jobId',
  'rev',
  'dupKey',
  'closedAt',
  'field',
  'family',
  'countries',
  'remoteCountries',
] as const;

export type ScannedJob = Pick<CatalogJob, (typeof SCANNED_ATTRIBUTES)[number]>;

const strings = (value: unknown) =>
  value === undefined || (Array.isArray(value) && value.every((v) => typeof v === 'string'));

/** An item written by hand may lack what the pass reads. */
function isScanned(item: unknown): item is ScannedJob {
  if (typeof item !== 'object' || item === null) return false;
  const j = item as Partial<Record<keyof ScannedJob, unknown>>;
  return (
    typeof j.boardKey === 'string' &&
    typeof j.jobId === 'string' &&
    Number.isSafeInteger(j.rev) &&
    typeof j.dupKey === 'string' &&
    typeof j.field === 'string' &&
    (j.family === undefined || typeof j.family === 'string') &&
    (j.closedAt === undefined || typeof j.closedAt === 'string') &&
    strings(j.countries) &&
    strings(j.remoteCountries)
  );
}

/** A job as the pass saw it in one family's files. */
export interface SeenJob {
  boardKey: string;
  rev: number;
  dupKey: string;
}

/** The pass over the table: per country and field, per family, the open jobs by ID. */
export class TableView {
  /** `<country>/<field>` → family → job ID. */
  readonly groups = new Map<string, Map<string, Map<string, SeenJob>>>();
  /** Items read, and of them: open jobs, and open jobs in at least one file. */
  scanned = 0;
  open = 0;
  published = 0;
  /** Items that are no job the rules can read. */
  unreadable = 0;
  // One string per board, not one per job.
  private readonly boards = new Map<string, string>();

  constructor(private readonly options: PublishOptions = {}) {}

  add(item: unknown): void {
    this.scanned += 1;
    if (!isScanned(item)) {
      this.unreadable += 1;
      return;
    }
    if (item.closedAt === undefined) this.open += 1;
    const places = placements(item, this.options);
    if (places.length === 0) return;
    this.published += 1;
    const boardKey = this.boards.get(item.boardKey) ?? item.boardKey;
    this.boards.set(boardKey, boardKey);
    const seen: SeenJob = { boardKey, rev: item.rev, dupKey: item.dupKey };
    for (const place of places) {
      const id = `${place.country}/${place.field}`;
      const families = this.groups.get(id) ?? new Map<string, Map<string, SeenJob>>();
      const jobs = families.get(place.family) ?? new Map<string, SeenJob>();
      jobs.set(item.jobId, seen);
      families.set(place.family, jobs);
      this.groups.set(id, families);
    }
  }
}

/** A job whose line may be wrong: read again from the table before anything is done. */
export interface Candidate {
  jobId: string;
  boardKey: string;
  /** The family's lines for the job, at most one a shard. */
  lines: { shard: string; rev: number; dupKey: string }[];
}

/**
 * A shard file whose line is in a shard its `dupKey` does not name: no rule of the publisher
 * finds such a line again, so the file is built again like one that cannot be read.
 */
export function misplacedLine(name: string, file: ShardFile, shards: number): string | undefined {
  return file.lines.find((line) => shardName(shards, shardOf(line.dupKey, shards)) !== name)?.jobId;
}

/**
 * Compares a family's files (every shard, as read; absent: no such file) with the pass over
 * the table. Returns the jobs to read again, and the shards that were written and never
 * committed.
 */
export function familyCandidates(
  family: ManifestFamily | undefined,
  files: ReadonlyMap<string, ShardFile | undefined>,
  seen: ReadonlyMap<string, SeenJob>,
  now: Date,
): { candidates: Candidate[]; uncommitted: string[] } {
  const shards = family?.shards ?? 1;
  const lines = new Map<string, Candidate['lines']>();
  const boards = new Map<string, string>();
  const marks = new Map<string, Map<string, number>>();
  const uncommitted: string[] = [];
  for (const [name, file] of files) {
    if (file === undefined) continue;
    if (file.seq !== (family?.files[name]?.seq ?? 0)) uncommitted.push(name);
    for (const line of file.lines) {
      const of = lines.get(line.jobId) ?? [];
      of.push({ shard: name, rev: line.rev, dupKey: line.dupKey });
      lines.set(line.jobId, of);
      boards.set(line.jobId, line.boardKey);
    }
    // A mark counts for two days, as the publisher counts it.
    marks.set(
      name,
      new Map(
        file.gone
          .filter((mark) => now.getTime() - Date.parse(mark.at) < GONE_KEPT_MS)
          .map((mark) => [mark.gone, mark.rev]),
      ),
    );
  }

  const candidates: Candidate[] = [];
  for (const [jobId, job] of seen) {
    const target = shardName(shards, shardOf(job.dupKey, shards));
    const of = lines.get(jobId) ?? [];
    const here = of.length === 1 && of[0]?.shard === target ? of[0] : undefined;
    // As the pass saw it. (A line above the pass is read again too: nearly always a change
    // the stream brought during the pass, but it may be a line of the item's earlier life.)
    if (here !== undefined && here.rev === job.rev) continue;
    // In no file, and it left this one at that `rev` or later: it has changed since the pass.
    if (of.length === 0 && (marks.get(target)?.get(jobId) ?? 0) >= job.rev) continue;
    candidates.push({ jobId, boardKey: job.boardKey, lines: of });
  }
  for (const [jobId, of] of lines) {
    if (seen.has(jobId)) continue;
    candidates.push({ jobId, boardKey: boards.get(jobId) as string, lines: of });
  }
  return { candidates, uncommitted: uncommitted.sort() };
}

/** What was wrong with a job's line. */
export type DifferenceKind =
  /** The job is open in this family and its file had no line. */
  | 'missing'
  /** The line was older than the job. */
  | 'behind'
  /** The line was in a shard the job's `dupKey` no longer names. */
  | 'misplaced'
  /** The file had a line, and the job is closed, in other files now, or gone. */
  | 'left'
  /** The line was of an earlier life of the item (a higher `rev` than the table's). */
  | 'other_life';

export interface Difference {
  jobId: string;
  kind: DifferenceKind;
  /** The table's change is over an hour old (or the job is gone): the publisher missed it. */
  real: boolean;
}

/**
 * What to do with each candidate, from the read of the table made just now (`fresh`: the job
 * by ID; a job that is not there is absent from it). A candidate the stream has put right
 * since the files were read is nothing.
 */
export function repairChanges(
  placement: Placement,
  shards: number,
  candidates: readonly Candidate[],
  fresh: ReadonlyMap<string, CatalogJob>,
  now: Date,
  options: PublishOptions = {},
): { changes: FamilyChange[]; differences: Difference[] } {
  const changes: FamilyChange[] = [];
  const differences: Difference[] = [];
  for (const candidate of candidates) {
    const { jobId, lines } = candidate;
    const job = fresh.get(jobId);
    const newest = Math.max(0, ...lines.map((line) => line.rev));
    // A `rev` only goes up while the item lives: a line above it is of an earlier life.
    const otherLife = lines.length > 0 && (job === undefined || job.rev < newest);
    const changed = job === undefined ? Number.NaN : Date.parse(job.changedAt);
    const real = !(now.getTime() - changed <= REPAIR_GRACE_MS);
    const here =
      job !== undefined &&
      placements(job, options).some(
        (place) =>
          place.country === placement.country &&
          place.field === placement.field &&
          place.family === placement.family,
      );
    const dupKeys = (first: string[]) => [...new Set([...first, ...lines.map((l) => l.dupKey)])];
    if (here) {
      const target = shardName(shards, shardOf(job.dupKey, shards));
      const line = lines.find((l) => l.shard === target);
      const elsewhere = lines.some((l) => l.shard !== target);
      if (line !== undefined && line.rev === job.rev && !elsewhere) continue;
      const kind: DifferenceKind = otherLife
        ? 'other_life'
        : line === undefined
          ? 'missing'
          : line.rev < job.rev
            ? 'behind'
            : 'misplaced';
      changes.push({
        jobId,
        rev: job.rev,
        job,
        dupKeys: dupKeys([job.dupKey]),
        ...(otherLife ? { asIs: true as const } : {}),
      });
      differences.push({ jobId, kind, real: real || otherLife });
      continue;
    }
    // Not in this family (closed, in other files, or gone), and no line: nothing to take out.
    if (lines.length === 0) continue;
    changes.push({
      jobId,
      rev: Math.max(job?.rev ?? 0, newest),
      dupKeys: dupKeys([]),
      ...(otherLife ? { asIs: true as const } : {}),
    });
    differences.push({ jobId, kind: otherLife && job !== undefined ? 'other_life' : 'left', real });
  }
  return { changes, differences };
}

// ---------------------------------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------------------------------

/** The snapshots' storage, with what only the repair does. */
export interface RepairStore extends SnapshotStore {
  remove(key: string): Promise<void>;
  /** Every key under the prefix. */
  list(prefix: string): Promise<string[]>;
}

export interface RepairDeps {
  store: RepairStore;
  jobs: {
    /** Every item of the table, a page at a time, with at least `SCANNED_ATTRIBUTES`. */
    scan(): AsyncIterable<readonly unknown[]>;
    /** The jobs as they are now (strongly consistent reads); one that is not there is left out. */
    getJobs(keys: readonly { boardKey: string; jobId: string }[]): Promise<unknown[]>;
  };
  now: () => Date;
  /** A personal or PR stack: the dev test route's boards are published, as the publisher has it. */
  testBoards?: boolean;
  /** Asked before each family: the run stops when its time is nearly up. */
  outOfTime?: () => boolean;
  /** Instead of `REPAIR_READS`. */
  maxReads?: number;
}

export interface RepairReport {
  /** The pass over the table. */
  scanned: number;
  open: number;
  published: number;
  unreadable: number;
  /** What was compared. */
  manifests: number;
  families: number;
  files: number;
  /** Jobs read again one by one. */
  reads: number;
  /** Jobs whose line was put right, by what was wrong, and how many of them were real. */
  mended: Record<DifferenceKind, number>;
  real: number;
  /** The first real differences, as `<kind> <job ID>`. */
  examples: string[];
  /** Files that could not be read: removed and built again. */
  rebuilt: string[];
  /** Files that were written and never committed, committed now. */
  committed: number;
  /** Shard files written, and conditional writes lost to the publisher. */
  written: number;
  retries: number;
  /** Why the run stopped before every family was compared. */
  partial?: 'time' | 'reads';
  /** Countries and fields that could not be repaired, each with its reason. */
  failed: string[];
}

const isDamaged = (error: unknown) =>
  error instanceof SnapshotDamagedError ||
  // The store's own error for bytes that are not gzip has the same name.
  (error instanceof Error && error.name === 'SnapshotDamagedError');

const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined =>
  record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined;

/**
 * One run of the repair. A country and field that fails does not stop the others; what
 * failed is in the report, and the caller decides what a failure is.
 */
export async function repairSnapshots(deps: RepairDeps): Promise<RepairReport> {
  const options: PublishOptions = { testBoards: deps.testBoards === true };
  const report: RepairReport = {
    scanned: 0,
    open: 0,
    published: 0,
    unreadable: 0,
    manifests: 0,
    families: 0,
    files: 0,
    reads: 0,
    mended: { missing: 0, behind: 0, misplaced: 0, left: 0, other_life: 0 },
    real: 0,
    examples: [],
    rebuilt: [],
    committed: 0,
    written: 0,
    retries: 0,
    failed: [],
  };
  const maxReads = deps.maxReads ?? REPAIR_READS;

  const view = new TableView(options);
  for await (const page of deps.jobs.scan()) for (const item of page) view.add(item);
  report.scanned = view.scanned;
  report.open = view.open;
  report.published = view.published;
  report.unreadable = view.unreadable;

  // Every country and field that has jobs or a manifest: one whose jobs all closed while the
  // publisher was not looking has only the manifest.
  const ids = new Set(view.groups.keys());
  for (const key of await deps.store.list(SNAPSHOT_PREFIX)) {
    const parts = key.slice(SNAPSHOT_PREFIX.length).split('/');
    if (parts.length === 3 && parts[2] === 'manifest.json') ids.add(`${parts[0]}/${parts[1]}`);
  }

  run: for (const id of [...ids].sort()) {
    const [country, field] = id.split('/') as [string, string];
    report.manifests += 1;
    try {
      const stored = await deps.store.get(manifestKey(country, field));
      const manifest: Manifest | undefined = stored ? readManifest(stored.text) : undefined;
      const seen = view.groups.get(id) ?? new Map<string, Map<string, SeenJob>>();
      const families = new Set([...Object.keys(manifest?.families ?? {}), ...seen.keys()]);
      for (const family of [...families].sort()) {
        if (deps.outOfTime?.()) {
          report.partial = 'time';
          break run;
        }
        if (report.reads >= maxReads) {
          report.partial = 'reads';
          break run;
        }
        report.families += 1;
        const placement: Placement = { country, field, family };
        const entry = own(manifest?.families, family);
        const shards = entry?.shards ?? 1;

        const files = new Map<string, ShardFile | undefined>();
        const removed: string[] = [];
        for (const name of shardNames(shards)) {
          const key = shardKey(placement, name);
          try {
            const text = (await deps.store.get(key))?.text;
            const file = text === undefined ? undefined : readShard(text);
            if (file !== undefined && misplacedLine(name, file, shards) !== undefined) {
              throw new SnapshotDamagedError(`Not a snapshot file: a line of ${key} is misplaced`);
            }
            files.set(name, file);
            if (file !== undefined) report.files += 1;
          } catch (error) {
            if (!isDamaged(error)) throw error;
            // Built again below, from the table: every job of it is a candidate. The file is
            // read by the write below even if no job is left for it, so it is there again
            // (empty) for the manifest that lists it.
            await deps.store.remove(key);
            report.rebuilt.push(key);
            removed.push(name);
            files.set(name, undefined);
          }
        }

        const jobs = seen.get(family) ?? new Map<string, SeenJob>();
        const compared = familyCandidates(entry, files, jobs, deps.now());
        const candidates = compared.candidates.slice(0, Math.max(0, maxReads - report.reads));
        if (candidates.length < compared.candidates.length) report.partial = 'reads';
        const also = [...compared.uncommitted, ...removed];
        if (candidates.length === 0 && also.length === 0) continue;

        const fresh = new Map<string, CatalogJob>();
        const unreadable = new Set<string>();
        if (candidates.length > 0) {
          report.reads += candidates.length;
          const read = await deps.jobs.getJobs(
            candidates.map(({ boardKey, jobId }) => ({ boardKey, jobId })),
          );
          for (const job of read) {
            if (isWholeJob(job)) fresh.set(job.jobId, job);
            else if (typeof (job as { jobId?: unknown } | null)?.jobId === 'string') {
              unreadable.add((job as { jobId: string }).jobId);
            }
          }
        }
        // A job that is there and cannot be read is left as its file has it, as the
        // publisher leaves it out.
        report.unreadable += unreadable.size;
        const { changes, differences } = repairChanges(
          placement,
          shards,
          candidates.filter((candidate) => !unreadable.has(candidate.jobId)),
          fresh,
          deps.now(),
          options,
        );
        if (changes.length === 0 && also.length === 0) continue;
        const done = await publishGroups(
          deps.store,
          country,
          field,
          [{ placement, changes, shards: also }],
          deps.now(),
        );
        report.written += done.files;
        report.retries += done.retries;
        report.committed += compared.uncommitted.length;
        for (const difference of differences) {
          report.mended[difference.kind] += 1;
          if (!difference.real) continue;
          report.real += 1;
          if (report.examples.length < REPAIR_EXAMPLES) {
            report.examples.push(`${difference.kind} ${difference.jobId}`);
          }
        }
        if (report.partial !== undefined) break run;
      }
    } catch (error) {
      report.failed.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return report;
}
