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
 *   left (the repair removes them days later).
 *
 * A publisher that finds no manifest takes a family for one of one shard, and takes up its
 * `1-0`. So a `1-0` that is not the family's file says so, with the mark `old` in its header
 * (`ShardFile.old`): the only file of a one-shard family before its count changes, and the
 * file a change to one shard writes until that change is committed. A change that ends
 * without committing takes the first mark off again; one that commits a change to one shard
 * takes the second off. Only a run that dies in between, or one that keeps losing the write
 * that takes the mark off (said in its result, `marked`), leaves a mark on a file that is
 * the family's, until the next weekly run takes it off. Such a file is not taken up without a
 * manifest: if the manifest is lost in that time too, the family starts anew from the
 * publisher's batch, and its other jobs are out of the snapshot until the weekly repair puts
 * them back. No closed job is published as open, which is what the mark is for.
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

/** Why a family's count was not changed. */
export type ReshardLeft =
  /** It is the count the family's size asks for. */
  | 'right'
  /** Another change of the family holds its lock. */
  | 'busy'
  /** No manifest or no such family, or a file of it is missing or cannot be read. */
  | 'unreadable'
  /** The change kept losing its writes to publishers. */
  | 'contended'
  /** It lost a write with the run's time nearly up. */
  | 'time'
  /** The rule gave a count that is none: not a whole number of at least 1. */
  | 'invalid';

/**
 * What a change did: the files it wrote and how often it started again, either way.
 * `marked`: the only file of the family, which has one shard, still says `old` (the mark
 * could not be taken off, or the family's lock was another run's): said, because such a
 * file is not taken up if the manifest is lost. The next call tries again.
 */
export type ReshardResult = { files: number; retries: number; marked: boolean } & (
  | { done: true; from: number; to: number }
  | { done: false; why: ReshardLeft }
);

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
 * Whatever it did, it ends by putting the mark `old` right (`settleMark`): the only file of a
 * family that has one shard now is the family's, and does not say otherwise. So a change
 * that gave up leaves no mark, and a mark left by a run that died is taken off by the next
 * call, which the repair makes for a one-shard family whose file is marked.
 */
export async function reshardFamily(
  store: ReshardStore,
  placement: Placement,
  now: Date,
  wanted: (lines: number, shards: number) => number = shardsFor,
  outOfTime?: () => boolean,
): Promise<ReshardResult> {
  const lock = reshardLockKey(placement);
  const held = await takeLock(store, lock, now);
  if (held === undefined) {
    // Not this call's to settle. Whether a mark is there is still said.
    const marked = await isMarked(store, placement).catch(() => false);
    return { done: false, why: 'busy', files: 0, retries: 0, marked };
  }
  const report: Work = { files: 0, retries: 0, mine: false };
  try {
    const result = await changeCount(store, placement, now, wanted, outOfTime, report);
    // The change is what it is by now: a mark that cannot be put right is said, not thrown.
    // If it cannot even be looked at, a mark may be there only if the family has one shard
    // as far as this call knows.
    const marked = await settleMark(store, placement, report).then(
      (settled) => !settled,
      () => report.shards === 1,
    );
    return { ...result, files: report.files, retries: report.retries, marked };
  } catch (error) {
    // As far as it can be: the error that stopped the change is the one to say.
    await settleMark(store, placement, report).catch(() => false);
    throw error;
  } finally {
    // A lock that cannot be removed runs out by itself.
    await store.removeIf(lock, held).catch(() => false);
  }
}

/** Whether the family has one shard by the manifest and its file says `old`. */
async function isMarked(store: SnapshotStore, placement: Placement): Promise<boolean> {
  const stored = await store.get(manifestKey(placement.country, placement.field));
  if (stored === undefined) return false;
  const manifest = readManifest(stored.text);
  const family = Object.hasOwn(manifest.families, placement.family)
    ? manifest.families[placement.family]
    : undefined;
  if (family?.shards !== 1) return false;
  const read = await store.get(shardKey(placement, shardName(1, 0)));
  return read !== undefined && readShard(read.text).old === true;
}

/**
 * Under the family's lock, so no change of its count is at work: takes the mark `old` off a
 * `1-0` that is the family's own file, and says whether none is left on such a file.
 *
 * The file is the family's own when the manifest says the family has one shard (a change
 * from one shard that did not commit, or a change to one shard that just has). It is also
 * when the manifest is gone or no longer names the family, and this call read a manifest
 * that named the file as the family's only one and did not commit (`report.mine`): it was
 * the family's file then, and nothing has made it another's. Otherwise `1-0` is a file of a count before, or what a change to
 * one shard wrote and did not commit, and stays marked.
 */
async function settleMark(
  store: SnapshotStore,
  placement: Placement,
  report: Work,
): Promise<boolean> {
  const name = shardName(1, 0);
  for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    const stored = await store.get(manifestKey(placement.country, placement.field));
    const manifest = stored === undefined ? undefined : readManifest(stored.text);
    const family =
      manifest !== undefined && Object.hasOwn(manifest.families, placement.family)
        ? manifest.families[placement.family]
        : undefined;
    if (family === undefined ? !report.mine : family.shards !== 1) return true;
    let read: Stored | undefined;
    let file: ShardFile;
    try {
      read = await store.get(shardKey(placement, name));
      if (read === undefined) return true;
      file = readShard(read.text);
    } catch (error) {
      if (isDamaged(error)) return true;
      throw error;
    }
    if (file.old !== true) return true;
    const { old: _old, ...plain } = file;
    // As the object that was read: a publisher that wrote it meanwhile kept the mark, and
    // the next try takes it off its file.
    if (await store.put(shardKey(placement, name), shardText(plain), read.version)) {
      report.files += 1;
      return true;
    }
  }
  return false;
}

/** What a call has done and seen so far. */
type Work = {
  files: number;
  retries: number;
  /**
   * The manifest this call read named `1-0` as the family's only file, that file says `old`
   * (by this call, or by one before it that did not commit), and this call has not
   * committed.
   */
  mine: boolean;
  /** The family's count as this call last read it, or made it. */
  shards?: number;
};

type Changed = { done: true; from: number; to: number } | { done: false; why: ReshardLeft };

async function changeCount(
  store: SnapshotStore,
  placement: Placement,
  now: Date,
  wanted: (lines: number, shards: number) => number,
  outOfTime: (() => boolean) | undefined,
  report: Work,
): Promise<Changed> {
  const key = manifestKey(placement.country, placement.field);
  const left = (why: ReshardLeft): Changed => ({ done: false, why });
  attempts: for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      // An attempt reads and writes every file of the family: not one more with the run's
      // time nearly up, or the run would end without its report.
      if (outOfTime?.()) return left('time');
      report.retries += 1;
    }
    const stored = await store.get(key);
    if (stored === undefined) return left('unreadable');
    const manifest = readManifest(stored.text);
    const family = Object.hasOwn(manifest.families, placement.family)
      ? manifest.families[placement.family]
      : undefined;
    if (family === undefined) return left('unreadable');
    report.shards = family.shards;

    const files = new Map<string, ShardFile | undefined>();
    const versions = new Map<string, string>();
    let lines = 0;
    for (const name of shardNames(family.shards)) {
      try {
        const read = await store.get(shardKey(placement, name));
        if (read === undefined && Object.hasOwn(family.files, name)) return left('unreadable');
        const file = read === undefined ? undefined : readShard(read.text);
        files.set(name, file);
        if (read !== undefined) versions.set(name, read.version);
        lines += file?.lines.length ?? 0;
      } catch (error) {
        if (isDamaged(error)) return left('unreadable');
        throw error;
      }
    }
    const to = wanted(lines, family.shards);
    if (!Number.isSafeInteger(to) || to < 1) return left('invalid');
    if (to === family.shards) return left('right');

    // The only file of a one-shard family is the one a publisher that finds no manifest
    // takes up as the family's. From here on it may be a file of a count the family has
    // left, so it says so first (`ShardFile.old`), as the object that was read: a publisher
    // that wrote it meanwhile makes the change start again. (If the change does not commit,
    // `settleMark` takes the mark off again.)
    const only = family.shards === 1 ? files.get(shardName(1, 0)) : undefined;
    if (only !== undefined) {
      if (only.old !== true) {
        const name = shardName(1, 0);
        const marked = shardText({ ...only, old: true });
        if (!(await store.put(shardKey(placement, name), marked, versions.get(name)))) {
          continue;
        }
        report.files += 1;
      }
      // Marked now, or found marked (a write of this call whose answer was lost, or a
      // change before that did not commit): the manifest says it is the family's own file,
      // so the mark is this call's to take off if it does not commit.
      report.mine = true;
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
      // The file of a change to one shard is written marked: until the manifest names it,
      // it is not the family's, and a publisher that finds no manifest must not take it up
      // (`settleMark` takes the mark off once the change is committed).
      const text = shardText(to === 1 ? { ...file, old: true } : file);
      if (!(await store.put(shardKey(placement, name), text, version))) {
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
      // Committed: the file this call marked is one of a count the family has left.
      report.mine = false;
      report.shards = to;
      return { done: true, from: family.shards, to };
    }
  }
  return left('contended');
}
