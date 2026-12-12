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
 * once more; they are counted apart, not as differences). It is removed only once every job
 * of it is read (the limit on reads does not cut such a family short), only if it is still
 * the object that was read (two runs at once, or the publisher, cannot undo each other), and
 * just before the new file is written; if that write then fails, the manifest names a file
 * that is not there, which the next run writes again. A manifest that cannot be read is not
 * mended here: the numbers readers hold as markers are in it, so it is reported and left as
 * it is.
 *
 * A line of an item's earlier life is put right from one read of the table. A change of that
 * job in the seconds between that read and the write is skipped by the stream (the old line's
 * `rev` is higher), so after the write those jobs are read once more and what the table has
 * since is applied by the plain rules.
 *
 * After a country and field's families are compared, a family whose size asks for another
 * shard count gets it (`reshardFamily` in `reshard.ts`: under the family's lock, the new
 * files first, then the manifest; a count the publisher's writes kept from changing waits
 * for the next run, and is no failure), and shard files the manifest does not name are
 * removed once they are old: files of the count before (kept `ORPHAN_KEPT_MS` after the
 * change, for readers that hold the manifest before), files an attempt wrote and never
 * committed, and files of a family no manifest names. No count is changed and no file removed
 * where the manifest was not there when the run read it, or is not there afterwards: a
 * missing manifest says nothing of which files are a family's.
 *
 * One run reads the table from end to end, one page after another: at the size decision
 * 0034 plans for (about 1.5 million jobs) that will need a parallel pass, or a run that hands
 * over to the next.
 */
import type { CatalogJob } from '@jobdeputy/shared';
import {
  archiveExpiring,
  EXPIRING_THROUGH_KEY,
  expiringDays,
  expiryDay,
  type JobKey,
  readThrough,
} from './expiring.js';
import {
  adoptable,
  type FamilyChange,
  GONE_KEPT_MS,
  type GoneMark,
  isDamaged,
  isWholeJob,
  keptOut,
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
  type Stored,
  shardKey,
  shardName,
  shardNames,
  shardOf,
} from './publish.js';
import {
  checkDescriptions,
  type DescriptionCheck,
  DescriptionOwners,
} from './repair-descriptions.js';
import { type ReshardStore, reshardFamily, shardsFor } from './reshard.js';

/** A change of the table the publisher has had this long is one it should have brought. */
export const REPAIR_GRACE_MS = 3_600_000;
/**
 * The most jobs one run reads again one by one. A run that needs more stops there and says
 * so; the next run goes on (what it put right is not a candidate again).
 */
export const REPAIR_READS = 100_000;
/** How many real differences a report names. */
export const REPAIR_EXAMPLES = 20;
/**
 * A run takes no more lines than this out of one family unasked: at least so many, and over
 * that share of the family's lines. Lines leave through the stream, a few at a time; a family
 * that is to lose half its lines to the repair is far more likely a table that is not the
 * one the files were built from (another table's name, a restored table, a changed key) than
 * the publisher having missed them all. Such a family is left as it is and reported; a run
 * started by hand with `massRemovals` does it.
 */
export const REPAIR_MASS = Object.freeze({ share: 0.5, atLeast: 50 });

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
  // For the archive ahead of expiry (`expiring.ts`).
  'ttl',
  // For the description files (`repair-descriptions.ts`): whether a job serves its text.
  'detail',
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
  /** Closed jobs by the day they expire, of the days asked for (`expiring.ts`). */
  readonly expiring = new Map<string, JobKey[]>();
  // One string per board, not one per job.
  private readonly boards = new Map<string, string>();

  /**
   * `from` (`us/it`): the run compares only what sorts from there on, so the jobs of the
   * countries and fields before it are counted and not kept.
   */
  constructor(
    private readonly options: PublishOptions = {},
    private readonly expiringDays: ReadonlySet<string> = new Set(),
    private readonly from?: string,
    /** When the run checks the description files: every item, whether it serves its text. */
    readonly owners?: DescriptionOwners,
  ) {}

  add(item: unknown): void {
    this.scanned += 1;
    // An item the pass cannot read still owns its description file.
    if (this.owners !== undefined && !isScanned(item)) {
      const { boardKey, jobId } = (item ?? {}) as Record<string, unknown>;
      if (typeof boardKey === 'string' && typeof jobId === 'string') {
        // Owned only: what it serves cannot be told.
        this.owners.add(boardKey, jobId, undefined, false);
      }
    }
    if (!isScanned(item)) {
      this.unreadable += 1;
      return;
    }
    if (item.closedAt === undefined) this.open += 1;
    const boardKey = this.boards.get(item.boardKey) ?? item.boardKey;
    this.boards.set(boardKey, boardKey);
    this.owners?.add(boardKey, item.jobId, item.detail, item.closedAt === undefined);
    const day = expiryDay(item);
    if (day !== undefined && this.expiringDays.has(day)) {
      const keys = this.expiring.get(day) ?? [];
      keys.push({ boardKey, jobId: item.jobId });
      this.expiring.set(day, keys);
    }
    const places = placements(item, this.options);
    if (places.length === 0) return;
    this.published += 1;
    const seen: SeenJob = { boardKey, rev: item.rev, dupKey: item.dupKey };
    for (const place of places) {
      const id = `${place.country}/${place.field}`;
      if (this.from !== undefined && id < this.from) continue;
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
  const marks = new Map<string, Map<string, GoneMark>>();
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
          .map((mark) => [mark.gone, mark]),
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
    if (of.length === 0 && keptOut(marks.get(target)?.get(jobId), job.rev)) continue;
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
  /** The line was in a shard the job's `dupKey` does not name. */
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
    // A line in a shard its own `dupKey` does not name is reached by the shard's name.
    const lineIn = (keys: string[]) => {
      const named = new Set(keys.map((key) => shardName(shards, shardOf(key, shards))));
      const others = [...new Set(lines.map((l) => l.shard))].filter((name) => !named.has(name));
      return others.length > 0 ? { lineIn: others } : {};
    };
    const asIs = otherLife ? { asIs: { revs: [...new Set(lines.map((l) => l.rev))] } } : {};
    if (here) {
      const target = shardName(shards, shardOf(job.dupKey, shards));
      const line = lines.find((l) => l.shard === target);
      const elsewhere = lines.some((l) => l.shard !== target);
      if (line !== undefined && line.rev === job.rev && !elsewhere) continue;
      const kind: DifferenceKind = otherLife
        ? 'other_life'
        : line === undefined
          ? elsewhere
            ? 'misplaced'
            : 'missing'
          : line.rev < job.rev
            ? 'behind'
            : 'misplaced';
      const keys = dupKeys([job.dupKey]);
      changes.push({ jobId, rev: job.rev, job, dupKeys: keys, ...lineIn(keys), ...asIs });
      differences.push({ jobId, kind, real: real || otherLife });
      continue;
    }
    // Not in this family (closed, in other files, or gone), and no line: nothing to take out.
    if (lines.length === 0) continue;
    const keys = dupKeys([]);
    changes.push({
      jobId,
      rev: Math.max(job?.rev ?? 0, newest),
      dupKeys: keys,
      ...lineIn(keys),
      ...asIs,
    });
    differences.push({ jobId, kind: otherLife && job !== undefined ? 'other_life' : 'left', real });
  }
  return { changes, differences };
}

// ---------------------------------------------------------------------------------------------
// A run
// ---------------------------------------------------------------------------------------------

/** The snapshots' storage, with what only the repair does. */
export interface RepairStore extends ReshardStore {
  /**
   * Removes the object if it is still at `version`, and says whether it did. A read that
   * throws for a damaged object carries that object's `version` on the error.
   */
  removeIf(key: string, version: string): Promise<boolean>;
  /** Every object under the prefix. */
  list(prefix: string): Promise<ListedObject[]>;
  /** The same, a page at a time (a long listing stops when the time is up). */
  listPages?(prefix: string): AsyncIterable<ListedObject[]>;
}

/** An object as a listing has it: its `version` is what `removeIf` takes. */
export interface ListedObject {
  key: string;
  version?: string;
  modifiedAt?: Date;
}

/**
 * How long a shard file the manifest does not name is kept: after its last write, and after
 * the change of shard count that left it behind. Far longer than any reader or publisher
 * holds a manifest.
 */
export const ORPHAN_KEPT_MS = 48 * 3_600_000;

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
  /**
   * Asked during the pass and before each family: whether the run's time is nearly up. A
   * pass that does not finish in time is thrown; after it, the run stops and says where.
   */
  outOfTime?: () => boolean;
  /**
   * Start at this country and field (`us/it`), as a run that stopped early names it, and go
   * on to the end: what sorts before it is not compared by this run.
   */
  from?: string;
  /**
   * With `from`: the family of that country and field to go on at, as a run that stopped
   * there names it (`stoppedFamily`). The families before it were compared by that run and
   * are not compared again; nor are their shard counts looked at by this one.
   */
  fromFamily?: string;
  /**
   * With `from` and `fromFamily`: the run before stopped in the shard-count step of that
   * country and field (`stoppedIn`), having compared all of it. Its families are not compared
   * again; the step goes on at `fromFamily`.
   */
  shardsOnly?: boolean;
  /**
   * A later leg of a run that ran out of time (with `from`), after a leg that finished the
   * archive ahead of expiry: it is not done again.
   */
  continued?: boolean;
  /**
   * Check the description files (`repair-descriptions.ts`): once a run, in its first leg, which
   * reads the whole table with its time all ahead of it.
   */
  checkDescriptions?: boolean;
  /**
   * A later leg handed an archive the leg before did not finish: the first day it did not get
   * to. The days before it are done, and not read again.
   */
  archiveFrom?: string;
  /** Instead of `REPAIR_READS`. */
  maxReads?: number;
  /** A run by hand, after a person looked: `REPAIR_MASS` does not hold it back. */
  massRemovals?: boolean;
  /** The same for the description files (`repair-descriptions.ts`), asked for on its own. */
  massDescriptionRemovals?: boolean;
  /** Instead of `shardsFor`: how many shards a family of so many jobs should have. */
  shardsFor?: (jobs: number, shards: number) => number;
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
  /**
   * Files that could not be read, or that the manifest listed and were not there: built
   * again, and the jobs put back in them.
   */
  rebuilt: string[];
  rebuiltJobs: number;
  /** Files removed whose new file could not be written: the next run writes them. */
  unbuilt: string[];
  /** Families whose shard count this run changed, as `us/it/software: 1 to 2`. */
  resharded: string[];
  /**
   * Families whose count should change and did not this run, each with why, as
   * `us/it/software: contended` (the publisher kept writing), `busy` (another run held the
   * family's lock), `time` (the run's time was nearly up), `unreadable` (the manifest, the
   * family's entry or one of its files was missing or damaged when the change read it) or
   * `invalid` (the rule gave no count).
   */
  reshardLeft: string[];
  /**
   * One-shard families whose own file still says `old` after this run, as `us/it/software`
   * (`ReshardResult.marked`): the mark could not be taken off, or another run held the
   * family's lock. Such a file is not taken up if the manifest is lost; the next run tries
   * again.
   */
  markedLeft: string[];
  /** Old shard files the manifest does not name, removed. */
  orphans: number;
  /**
   * Closed jobs archived ahead of their expiry (`expiring.ts`), and the last day done, if
   * this run did any. `archiveLate`: days that came before any run had covered them, today
   * among them (jobs that expired on them and were deleted are not in the archive ahead).
   * `archiveLeft`: days it did not get to, and `archiveNext` the first of them.
   */
  archived: number;
  archivedThrough?: string;
  archiveLate: number;
  /** The archive's marker was read (so `archiveLate` is known, and told by this run). */
  markerRead?: true;
  /** The description files, when this leg checked them (`checkDescriptions`). */
  descriptions?: DescriptionCheck;
  /** Asked to check them, its time was up first: left to next week's run. */
  descriptionsUnchecked?: true;
  archiveLeft: number;
  archiveNext?: string;
  /** Shard files written, and conditional writes lost to the publisher. */
  written: number;
  retries: number;
  /** Why the run stopped before every family was compared, and at which country and field. */
  partial?: 'time' | 'reads';
  stoppedAt?: string;
  /** With `stoppedAt`: the family the run had come to there, which a run that goes on starts at. */
  stoppedFamily?: string;
  /**
   * Where the run began to compare: the first country and field, and family in it, it came
   * to. A run that stops there got no further (a leg of a run is then not followed by
   * another).
   */
  startedAt?: string;
  startedFamily?: string;
  /** The run stopped in the shard-count step of `stoppedAt`, at `stoppedFamily`. */
  stoppedIn?: 'shards';
  /** Countries and fields that could not be repaired (and `archive`), each with its reason. */
  failed: string[];
}

/** A shard file's name in its family's folder: `<shard count>-<index>.jsonl.gz`. */
const SHARD_FILE = /^(\d+-\d+)\.jsonl\.gz$/;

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
    rebuiltJobs: 0,
    unbuilt: [],
    resharded: [],
    reshardLeft: [],
    markedLeft: [],
    orphans: 0,
    archived: 0,
    archiveLate: 0,
    archiveLeft: 0,
    written: 0,
    retries: 0,
    failed: [],
  };
  const maxReads = deps.maxReads ?? REPAIR_READS;

  const failure = (what: string, error: unknown) =>
    report.failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);

  // The days whose closed jobs this run archives ahead of their expiry: the pass collects
  // them. An archive that fails does not stop the repair of the files.
  // A marker that cannot be read is reported, and the run does today's days all the same:
  // the marker only says which earlier days no run covered.
  const began = deps.now();
  let days: string[] = [];
  if (!deps.continued) {
    try {
      const marker = await deps.store.get(EXPIRING_THROUGH_KEY);
      const window = expiringDays(readThrough(marker?.text), began);
      days = window.days.filter((day) => deps.archiveFrom === undefined || day >= deps.archiveFrom);
      report.archiveLate = window.late;
      report.markerRead = true;
    } catch (error) {
      failure('archive', error);
      days = expiringDays(undefined, began).days.filter(
        (day) => deps.archiveFrom === undefined || day >= deps.archiveFrom,
      );
    }
  }

  const owners = deps.checkDescriptions ? new DescriptionOwners() : undefined;
  const view = new TableView(options, new Set(days), deps.from, owners);
  for await (const page of deps.jobs.scan()) {
    for (const item of page) view.add(item);
    if (deps.outOfTime?.()) throw new Error('The pass over the table did not finish in time');
  }
  report.scanned = view.scanned;
  report.open = view.open;
  report.published = view.published;
  report.unreadable = view.unreadable;
  if (days.length > 0) {
    const done = await archiveExpiring(
      {
        store: deps.store,
        getJobs: (keys) => deps.jobs.getJobs(keys),
        now: () => began,
        ...(deps.outOfTime ? { outOfTime: deps.outOfTime } : {}),
      },
      days,
      view.expiring,
    );
    report.archived = done.archived;
    report.unreadable += done.unreadable;
    report.archiveLeft = done.left;
    if (done.through !== undefined) report.archivedThrough = done.through;
    if (done.next !== undefined) report.archiveNext = done.next;
    if (done.failed !== undefined && !report.failed.includes(`archive: ${done.failed}`)) {
      failure('archive', done.failed);
    }
  }

  // The description files, once a run (its first leg): with the run's time nearly up, left to
  // next week's run, and said.
  if (owners !== undefined) {
    if (deps.outOfTime?.()) {
      report.descriptionsUnchecked = true;
    } else {
      try {
        const check = await checkDescriptions(
          {
            store: deps.store,
            jobs: deps.jobs,
            now: deps.now,
            ...(deps.outOfTime ? { outOfTime: deps.outOfTime } : {}),
            ...(deps.massDescriptionRemovals ? { massRemovals: true } : {}),
          },
          owners,
        );
        report.descriptions = check;
        report.reads += check.reads;
        if (check.failed !== undefined) failure('descriptions', check.failed);
      } catch (error) {
        failure('descriptions', error);
      }
    }
  }

  // Every country and field that has jobs or a manifest: one whose jobs all closed while the
  // publisher was not looking has only the manifest.
  const ids = new Set(view.groups.keys());
  const shardFiles = new Map<string, { object: ListedObject; family: string; name: string }[]>();
  for (const object of await deps.store.list(SNAPSHOT_PREFIX)) {
    const parts = object.key.slice(SNAPSHOT_PREFIX.length).split('/');
    const id = `${parts[0]}/${parts[1]}`;
    if (parts.length === 3 && parts[2] === 'manifest.json') ids.add(id);
    const shard = parts.length === 4 ? SHARD_FILE.exec(parts[3] as string) : null;
    if (shard === null) continue;
    const listed = shardFiles.get(id) ?? [];
    listed.push({ object, family: parts[2] as string, name: shard[1] as string });
    shardFiles.set(id, listed);
  }

  // In order; from where an earlier run stopped, if it says so, to the end.
  const sorted = [...ids].sort();
  const from = deps.from;
  const order = from === undefined ? sorted : sorted.filter((id) => id >= from);

  run: for (const id of order) {
    const [country, field] = id.split('/') as [string, string];
    // The first stop is where the run stopped: a family the read limit cut short is gone
    // on at, not the next family the loop reaches before it breaks.
    const stop = (why: 'time' | 'reads', family: string, inShards = false) => {
      if (report.partial !== undefined) return;
      report.partial = why;
      report.stoppedAt = id;
      report.stoppedFamily = family;
      // Stopped in the shard-count step: the next run goes on there, not comparing again.
      if (inShards) report.stoppedIn = 'shards';
    };
    // Where an earlier run stopped inside this country and field: its families from there.
    const resumed = id === deps.from && deps.fromFamily !== undefined;
    const shardsOnly = resumed && deps.shardsOnly === true;
    const reached = (family: string) =>
      !shardsOnly && (!resumed || family >= (deps.fromFamily as string));
    // The families this run compared here: the duplicates of the others are not counted.
    const comparedHere = new Set<string>();
    report.manifests += 1;
    try {
      const stored = await deps.store.get(manifestKey(country, field));
      const manifest: Manifest | undefined = stored ? readManifest(stored.text) : undefined;
      const seen = view.groups.get(id) ?? new Map<string, Map<string, SeenJob>>();
      const families = new Set([...Object.keys(manifest?.families ?? {}), ...seen.keys()]);
      const hidden = new Map<string, number>();
      const marked = new Set<string>();
      for (const family of [...families].sort().filter(reached)) {
        if (report.startedAt === undefined) {
          report.startedAt = id;
          report.startedFamily = family;
        }
        if (deps.outOfTime?.()) {
          stop('time', family);
          break run;
        }
        if (report.reads >= maxReads) {
          stop('reads', family);
          break run;
        }
        report.families += 1;
        comparedHere.add(family);
        const placement: Placement = { country, field, family };
        const entry = own(manifest?.families, family);
        const shards = entry?.shards ?? 1;

        const files = new Map<string, ShardFile | undefined>();
        // Files that cannot be read (each with the version of the object that was read),
        // and files the manifest lists that are not there (a run that removed one and could
        // not write it again): written again below.
        const damaged = new Map<string, string>();
        const absent: string[] = [];
        for (const name of shardNames(shards)) {
          let stored: Stored | undefined;
          try {
            stored = await deps.store.get(shardKey(placement, name));
            const file = stored === undefined ? undefined : readShard(stored.text);
            // A file of a count the family has left is not the family's without a manifest
            // entry (`ShardFile.old`): taken as not there, as the publisher takes it.
            files.set(name, adoptable(entry, file) ? file : undefined);
            if (entry?.shards === 1 && file?.old === true) marked.add(family);
            if (stored !== undefined) report.files += 1;
            else if (own(entry?.files, name) !== undefined) absent.push(name);
          } catch (error) {
            if (!isDamaged(error)) throw error;
            const version = stored?.version ?? (error as { version?: unknown }).version;
            if (typeof version !== 'string') throw error;
            // Taken as not there: every job of it is a candidate. It is removed further
            // down, once its jobs are read, and only if it is still this object.
            damaged.set(name, version);
            files.set(name, undefined);
          }
        }

        // The duplicates in the family's files, for the shard count further down: a file's
        // size goes by its lines, and the manifest counts only the jobs.
        hidden.set(
          family,
          [...files.values()].reduce(
            (sum, file) =>
              sum + (file?.lines.filter((line) => line.dupOf !== undefined).length ?? 0),
            0,
          ),
        );
        const jobs = seen.get(family) ?? new Map<string, SeenJob>();
        const compared = familyCandidates(entry, files, jobs, deps.now());
        // A file that is built again gets every job of it: such a family is not cut short.
        const whole = damaged.size > 0 || absent.length > 0;
        const candidates = whole
          ? compared.candidates
          : compared.candidates.slice(0, Math.max(0, maxReads - report.reads));
        if (candidates.length < compared.candidates.length) stop('reads', family);
        if (
          candidates.length === 0 &&
          compared.uncommitted.length + damaged.size + absent.length === 0
        ) {
          continue;
        }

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
        // Counted: lines to take out whose job is gone or changed over an hour ago (one
        // whose closing or move is still on its way through the stream is not the table's
        // word against the publisher). Of: the family's lines, or, of a family cut short by
        // the limit on reads, the lines that were judged.
        const leaving = changes.filter(
          (change, i) => change.job === undefined && differences[i]?.real === true,
        ).length;
        const lines =
          candidates.length < compared.candidates.length
            ? candidates.filter((candidate) => candidate.lines.length > 0).length
            : [...files.values()].reduce((sum, file) => sum + (file?.lines.length ?? 0), 0);
        if (
          deps.massRemovals !== true &&
          leaving >= REPAIR_MASS.atLeast &&
          leaving > REPAIR_MASS.share * lines
        ) {
          throw new Error(
            `${leaving} of the ${lines} lines of ${family} would be taken out: more than a run removes unasked`,
          );
        }
        // Removed only if it is still the object that was read: another run of the repair
        // may have built the file again since, and the publisher written to it. Such a file
        // is left to the rules every change goes by, and this run counts nothing of it.
        // Not with the run's time nearly up: a file removed and not written is worse than
        // one that waits for the next run.
        if (damaged.size > 0 && deps.outOfTime?.()) {
          stop('time', family);
          break run;
        }
        const removed: string[] = [];
        const gone: string[] = [];
        const changed = new Set<string>();
        for (const [name, version] of damaged) {
          const key = shardKey(placement, name);
          if (await deps.store.removeIf(key, version)) {
            removed.push(name);
            report.unbuilt.push(key);
            continue;
          }
          // Refused: another object by now, or none (also this run's own removal, when its
          // answer was lost and the request sent again). One that is not there is written
          // again like any file that is missing.
          const there = await deps.store.get(key).then(
            (stored) => stored !== undefined,
            (error) => {
              if (isDamaged(error)) return true;
              throw error;
            },
          );
          if (there) changed.add(name);
          else gone.push(name);
        }
        const built = [...removed, ...absent, ...gone];
        const also = [...compared.uncommitted, ...built];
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
        for (const name of built) report.rebuilt.push(shardKey(placement, name));
        report.unbuilt = report.unbuilt.filter(
          (key) => !removed.some((name) => key === shardKey(placement, name)),
        );
        // A change as it is was judged from one read of the table. A later change of that
        // job may have reached the stream before the write above and been skipped there
        // against the earlier life's line (its `rev` is higher). The line is of this life
        // now, so what the table has since is applied by the plain rules.
        const judged = changes.filter((change) => change.asIs !== undefined);
        if (judged.length > 0) {
          const boards = new Map(candidates.map((c) => [c.jobId, c.boardKey]));
          report.reads += judged.length;
          const again = await deps.jobs.getJobs(
            judged.map(({ jobId }) => ({ boardKey: boards.get(jobId) as string, jobId })),
          );
          const later: FamilyChange[] = [];
          for (const job of again.filter(isWholeJob)) {
            const before = fresh.get(job.jobId);
            if (before !== undefined && before.rev === job.rev) continue;
            const here = placements(job, options).some(
              (place) =>
                place.country === country && place.field === field && place.family === family,
            );
            const keys = judged.find((change) => change.jobId === job.jobId)?.dupKeys ?? [];
            later.push({
              jobId: job.jobId,
              rev: job.rev,
              ...(here ? { job } : {}),
              dupKeys: [...new Set([job.dupKey, ...keys])],
            });
          }
          if (later.length > 0) {
            const more = await publishGroups(
              deps.store,
              country,
              field,
              [{ placement, changes: later }],
              deps.now(),
            );
            report.written += more.files;
            report.retries += more.retries;
          }
        }
        // A job put back into a file that was built again was not missed by the publisher.
        const shardOfJob = new Map(
          changes.flatMap((change) =>
            change.job === undefined
              ? []
              : [[change.jobId, shardName(shards, shardOf(change.job.dupKey, shards))] as const],
          ),
        );
        for (const difference of differences) {
          const shard = shardOfJob.get(difference.jobId);
          if (shard !== undefined && changed.has(shard)) continue;
          if (shard !== undefined && built.includes(shard)) {
            report.rebuiltJobs += 1;
            continue;
          }
          report.mended[difference.kind] += 1;
          if (!difference.real) continue;
          report.real += 1;
          if (report.examples.length < REPAIR_EXAMPLES) {
            report.examples.push(`${difference.kind} ${difference.jobId}`);
          }
        }
        if (report.partial !== undefined) break run;
      }

      // The families are as the table has them now. A family whose size (its jobs by the
      // manifest as it is now, and the duplicates its files held when they were compared)
      // asks for another shard count gets it; the change itself counts the lines again.
      //
      // Neither this nor the removal below where the manifest was not there when the country
      // and field was read, or is not there now: a missing manifest says nothing of which
      // files are a family's. (A change of the count writes over what is under the new
      // names; the removal takes what no manifest names.)
      const after = await deps.store.get(manifestKey(country, field));
      if (manifest === undefined || after === undefined) continue;
      const latest = readManifest(after.text);
      const resharded = new Set<string>();
      const wanted = deps.shardsFor ?? shardsFor;
      // Of a country and field gone on at part-way, every family too: the run before
      // compared the first ones and stopped before this step. Those this run did not
      // compare are judged by their manifest counts alone: their duplicates (`hidden`) and
      // an `old` mark on a one-shard file (`marked`) are not seen, so a grow their duplicates
      // need, or a mark a reshard left, waits for a run that compares them (next week's), and
      // none is made smaller (its duplicates might keep its count). A run gone on in this
      // step (`shardsOnly`) begins at the family the one before stopped at.
      const step = Object.keys(latest.families)
        .sort()
        .filter((family) => !shardsOnly || family >= (deps.fromFamily as string));
      for (const family of step) {
        // Where it began: never a family before the one it was handed.
        if (report.startedAt === undefined && (!resumed || family >= (deps.fromFamily as string))) {
          report.startedAt = id;
          report.startedFamily = family;
        }
        const entry = own(latest.families, family);
        if (entry === undefined) continue;
        const size = entry.jobs + (hidden.get(family) ?? 0);
        const want = wanted(size, entry.shards);
        // Also a one-shard family whose file says it is of a count the family has left (a
        // change that died before it could say otherwise): the call puts the mark right.
        const wrong = want !== entry.shards && (comparedHere.has(family) || !(want < entry.shards));
        if (!wrong && !marked.has(family)) continue;
        if (deps.outOfTime?.()) {
          stop('time', family, true);
          break run;
        }
        const result = await reshardFamily(
          deps.store,
          { country, field, family },
          deps.now(),
          wanted,
          deps.outOfTime,
        );
        report.written += result.files;
        report.retries += result.retries;
        if (result.done) {
          resharded.add(family);
          report.resharded.push(`${id}/${family}: ${result.from} to ${result.to}`);
        } else if (wrong && result.why !== 'right') {
          // Said with why (`ReshardLeft`): the publisher was writing throughout, another run
          // holds the family's lock (the family is as it was, and the next run tries again);
          // the run's time is nearly up (the same, and the leg stops here); a file or the
          // manifest could not be read; or the rule gave no count, which is a bug. No failure
          // of the repair in any of them.
          report.reshardLeft.push(`${id}/${family}: ${result.why}`);
          // Cut short by the time: the next leg goes on at this family, in this step, not at
          // the next wrong one (this one would wait a week). Only a change that leg makes
          // again: it judges by the manifest's counts alone, so a shrink, or a grow only the
          // duplicates ask for, waits for next week's run all the same; and not a second time
          // at the family a leg began this step at, which goes on past it instead.
          const again = wanted(entry.jobs, entry.shards) > entry.shards;
          // (The family it began this step at: the one handed, or the first after it when
          // that one is gone.)
          const handedHere =
            shardsOnly && report.startedAt === id && report.startedFamily === family;
          if (result.why === 'time' && again && !handedHere) {
            if (result.marked) report.markedLeft.push(`${id}/${family}`);
            stop('time', family, true);
            break run;
          }
        }
        // The family's own file still says it is none: said, and tried again next run.
        if (result.marked) report.markedLeft.push(`${id}/${family}`);
      }
      // Shard files the manifest does not name, once they are old: nobody reads them by
      // then, and no writer that held an older manifest is still at work. Neither manifest
      // may name the file, the one read at the start nor the one read now: a manifest that
      // was replaced in between (removed, and written anew by a publisher with the one
      // family of its batch) says nothing of the files of the others.
      const old = (at: number) => deps.now().getTime() - at >= ORPHAN_KEPT_MS;
      const named = (families: Manifest['families'], family: string, name: string) => {
        const entry = own(families, family);
        return entry !== undefined && shardNames(entry.shards).includes(name);
      };
      for (const { object, family, name } of shardFiles.get(id) ?? []) {
        if (object.version === undefined || object.modifiedAt === undefined) continue;
        if (!old(object.modifiedAt.getTime()) || resharded.has(family)) continue;
        if (named(manifest.families, family, name)) continue;
        const entry = own(latest.families, family);
        if (entry !== undefined) {
          if (shardNames(entry.shards).includes(name)) continue;
          // Files of the count before stay for a while after the change.
          if (entry.shardsAt !== undefined && !old(Date.parse(entry.shardsAt))) continue;
        }
        // Only as the object that was listed: one written since is not old.
        if (await deps.store.removeIf(object.key, object.version)) report.orphans += 1;
      }
    } catch (error) {
      failure(id, error);
    }
  }
  return report;
}
