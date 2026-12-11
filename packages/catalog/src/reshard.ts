/**
 * #382 (docs/flows/catalog.md, "Publishing", the sequence numbers): the change of a family's
 * shard count, by the weekly repair alone.
 *
 * A shard's name carries the family's count (`1-0`, then `2-0` and `2-1`), so the files of
 * two counts never share a name. The change writes the files of the new count first, under
 * names no manifest has, then the manifest names them, on condition that it has not changed
 * since it was read:
 *
 * - whatever a publisher committed meanwhile starts the change again;
 * - a publisher that held the manifest before loses its own commit, and applies its batch
 *   again, to the new files;
 * - a reader that holds the manifest before reads the files of the count before, which are
 *   left (the repair removes them days later). The only file of a one-shard family is
 *   marked `old` before the change: a publisher that finds no manifest takes a family for
 *   one of one shard, and must not take up a file as old as the change for it.
 *
 * One change of a family at a time: a second one, of another run of the repair, could write
 * over the new files after the first had made them the family's own, and with them over what
 * a publisher has committed since. So a change holds the family's lock (`reshardLockKey`, an
 * object written on condition that there is none, or that the one there has run out) and
 * removes it at its end. A lock is good for `RESHARD_LOCK_MS`, longer than a run can live:
 * one that is left behind is of a run that is dead.
 */
import {
  type FamilyResult,
  finishFamily,
  GONE_KEPT_MS,
  type GoneMark,
  isDamaged,
  type Manifest,
  type ManifestFamily,
  manifestKey,
  type Placement,
  PUBLISH_ATTEMPTS,
  PublishContendedError,
  readManifest,
  readShard,
  SHARD_JOBS,
  type Shard,
  type ShardFile,
  SNAPSHOT_PREFIX,
  type SnapshotStore,
  type Stored,
  shardKey,
  shardName,
  shardNames,
  shardOf,
  shardText,
} from './publish.js';

/**
 * How many shards a family of so many lines (jobs and their duplicates: what a file's size
 * goes by) should have, given how many it has. The count changes only when its shards hold
 * more than `SHARD_JOBS` lines on average, or less than a quarter of that; the new count
 * fills them to two thirds, so a family that grows or shrinks a little further does not
 * change again the week after.
 */
export function shardsFor(lines: number, shards: number): number {
  const average = lines / Math.max(1, shards);
  if (average <= SHARD_JOBS && (shards <= 1 || average >= SHARD_JOBS / 4)) return shards;
  // Two thirds full, in whole numbers: 100,000 lines are three shards, not the four a
  // division by 33,333.33 rounds up to.
  return Math.max(1, Math.ceil((lines * 3) / (SHARD_JOBS * 2)));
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
 *   may name any. Of two marks of a job, the one with the higher `rev` is carried (of the
 *   same `rev`: the one that is no move, which keeps more out). A mark of a move (`moved`)
 *   does not keep out the record that moved the job: its publisher may still be on its way
 *   to the other shard, and comes to the new files instead.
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
      const stricter = held?.rev === mark.rev && held.moved === true && mark.moved !== true;
      if (held === undefined || held.rev < mark.rev || stricter) marks.set(mark.gone, mark);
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

/** How long a change of a family's shard count holds its lock: longer than a run lives. */
export const RESHARD_LOCK_MS = 20 * 60_000;

/** The object that says a change of the family's shard count is at work: `{until}`. */
export const reshardLockKey = (placement: Placement) =>
  `${SNAPSHOT_PREFIX}${placement.country}/${placement.field}/${placement.family}/reshard.lock`;

/** The snapshots' storage, and the removal of an object that is still at a version. */
export interface ReshardStore extends SnapshotStore {
  removeIf(key: string, version: string): Promise<boolean>;
}

export interface ReshardReport {
  from: number;
  to: number;
  files: number;
  retries: number;
}

/** A change that gave up: what it had written and how often it had started again. */
export class ReshardContendedError extends PublishContendedError {
  constructor(
    key: string,
    readonly files: number,
    readonly retries: number,
  ) {
    super(key);
  }
}

/** Takes the family's lock, and gives its version; `undefined` when another change holds it. */
async function takeLock(store: ReshardStore, key: string, now: Date): Promise<string | undefined> {
  const held = await store.get(key);
  if (held !== undefined) {
    let until = Number.NaN;
    try {
      until = Date.parse((JSON.parse(held.text) as { until?: unknown } | null)?.until as string);
    } catch {
      // Not a lock anyone can hold: taken over.
    }
    if (until > now.getTime()) return undefined;
  }
  const text = `${JSON.stringify({ until: new Date(now.getTime() + RESHARD_LOCK_MS).toISOString() })}\n`;
  if (!(await store.put(key, text, held?.version))) return undefined;
  const mine = await store.get(key);
  return mine?.text === text ? mine.version : undefined;
}

/**
 * Only the weekly repair: gives a family the shard count its size asks for (`shardsFor` of
 * the lines its files hold), if that is another than it has. See the head of this file for
 * how, and why it is safe beside publishers, readers and another run of the repair.
 *
 * Nothing is done, and `undefined` returned, when the count is right, or when a file of the
 * family is missing or cannot be read: the repair mends that first, and the count waits.
 * `'busy'` when another change of the family holds its lock. A change that keeps losing its
 * writes to publishers, or that lost one with the run's time nearly up (`outOfTime`), throws
 * `ReshardContendedError`; the family has the count it had (the only file of a one-shard
 * family may be left marked `old`, which says nothing while the manifest names it).
 */
export async function reshardFamily(
  store: ReshardStore,
  placement: Placement,
  now: Date,
  wanted: (lines: number, shards: number) => number = shardsFor,
  outOfTime?: () => boolean,
): Promise<ReshardReport | 'busy' | undefined> {
  const lock = reshardLockKey(placement);
  const held = await takeLock(store, lock, now);
  if (held === undefined) return 'busy';
  try {
    return await changeCount(store, placement, now, wanted, outOfTime);
  } finally {
    // A lock that cannot be removed runs out by itself.
    await store.removeIf(lock, held).catch(() => false);
  }
}

async function changeCount(
  store: SnapshotStore,
  placement: Placement,
  now: Date,
  wanted: (lines: number, shards: number) => number,
  outOfTime: (() => boolean) | undefined,
): Promise<ReshardReport | undefined> {
  const key = manifestKey(placement.country, placement.field);
  const report = { files: 0, retries: 0 };
  attempts: for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      // An attempt reads and writes every file of the family: not one more with the run's
      // time nearly up, or the run would end without its report.
      if (outOfTime?.()) break;
      report.retries += 1;
    }
    const stored = await store.get(key);
    if (stored === undefined) return undefined;
    const manifest = readManifest(stored.text);
    const family = Object.hasOwn(manifest.families, placement.family)
      ? manifest.families[placement.family]
      : undefined;
    if (family === undefined) return undefined;

    const files = new Map<string, ShardFile | undefined>();
    const versions = new Map<string, string>();
    let lines = 0;
    for (const name of shardNames(family.shards)) {
      try {
        const read = await store.get(shardKey(placement, name));
        if (read === undefined && Object.hasOwn(family.files, name)) return undefined;
        const file = read === undefined ? undefined : readShard(read.text);
        files.set(name, file);
        if (read !== undefined) versions.set(name, read.version);
        lines += file?.lines.length ?? 0;
      } catch (error) {
        if (isDamaged(error)) return undefined;
        throw error;
      }
    }
    const to = wanted(lines, family.shards);
    if (!Number.isSafeInteger(to) || to < 1 || to === family.shards) return undefined;

    // The only file of a one-shard family is the one a publisher that finds no manifest
    // takes up as the family's. From here on it may be a file of a count the family has
    // left, so it says so first (`ShardFile.old`), as the object that was read: a publisher
    // that wrote it meanwhile makes the change start again.
    const only = family.shards === 1 ? files.get(shardName(1, 0)) : undefined;
    if (only !== undefined && only.old !== true) {
      const name = shardName(1, 0);
      const marked = shardText({ ...only, old: true });
      if (!(await store.put(shardKey(placement, name), marked, versions.get(name)))) {
        continue;
      }
      report.files += 1;
    }

    // What is under the new names already (an earlier change that stopped, or an earlier
    // time with this count): written over, each as the object that was read. No manifest
    // names them, and none can come to while this change holds the family's lock.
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
  throw new ReshardContendedError(key, report.files, report.retries);
}
