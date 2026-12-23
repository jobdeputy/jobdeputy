import { randomUUID } from 'node:crypto';
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { isCatalogLane, TEST_LANE_PREFIX } from '@jobdeputy/shared';
import {
  type BoardResume,
  type BoardStatus,
  type BoardTier,
  type BoardVisit,
  type CatalogBoard,
  isBoardKey,
  isVisitId,
} from './catalog-board-repository.js';
import { isConditionFailure } from './client.js';

/**
 * #372 (docs/flows/catalog.md, "Visits"; data-model section 19): what the visit worker writes in
 * `catalog-boards`. A visit is taken, continued and ended with conditional writes on the board's
 * `visit`, so only the worker that holds a visit changes it. The other two item kinds here are
 * the host's lane (`LANE#<host>`: the gap between requests and the back-off, kept from one visit
 * to the next) and the adapter's hour (`ADAPTER#<id>`: the changed-format guard's counts).
 *
 * The rules (when to back off, when an adapter trips, what a visit's end says of the board) are
 * in `@jobdeputy/catalog` (`visit.ts`); this file only stores what they decide.
 */

/** The visit a message names: every write of the worker holds only while it is still this one. */
export interface OwnVisit {
  visitId: string;
  seq: number;
}

/**
 * The board's result at the end of a visit (`boardResult` in `@jobdeputy/catalog` makes it).
 * An absent value leaves the attribute as it is; `null` removes it.
 */
export interface VisitEndWrite {
  /** A proposal: never written over `opted_out`, `paused` or `removed`. */
  status?: Exclude<BoardStatus, 'new' | 'opted_out' | 'paused'>;
  tier?: BoardTier;
  failures?: number;
  lastError?: string | null;
  nextVisitAt?: string;
  lastVisitAt?: string;
  lastCompleteAt?: string;
  lastChangeAt?: string;
  /** #387: `null` removes the seed of a board added from a list (its first complete read). */
  seededChangeAt?: null;
  /** The list's validator: a list hash (`list:…`) or an ETag. `null` forgets the saved one. */
  validator?: string | null;
  /** Open jobs after the visit (`counts.open`). */
  open?: number;
  failingSince?: string | null;
  failingFrom?: number | null;
  notNows?: number | null;
  /** #380: the board's `classifier_failed` skips in a row; `null` removes the count. */
  classifierSkips?: number | null;
  /** The mass-close guard holds a close back (its job IDs are in S3), or it is settled. */
  pendingClose?: NonNullable<CatalogBoard['pendingClose']> | null;
  /** #381: open jobs still waiting for their description (`counts.detailsWanted`). */
  detailsWanted?: number;
  /** #381: requested job IDs this visit settled, removed from `detailsRequested`. */
  detailsDone?: readonly string[];
  /** #974: the launch whose jobs this visit finished marking as wanting their text; `null` removes one that is over. */
  launchedFor?: string | null;
  /**
   * #381: descriptions are left that this run had no time for. The board's visit is not set
   * back to `idle` but queued again at once, as a `details` visit (a new `visitId`, the next
   * `seq`), so the stream and the Pipe send it to the lane after the one in hand.
   */
  queueDetails?: boolean;
  /** #444: the read's place, kept for the next visit; `null` removes a kept one. */
  resume?: BoardResume | null;
}

/** `ended`; `status_kept` (ended, but a status set meanwhile stays); `lost` (no longer ours). */
export type VisitEnded = 'ended' | 'status_kept' | 'lost';

/** A status only a person or the opt-out script sets: a visit's end never replaces it. */
const KEPT_STATUSES = ['opted_out', 'paused', 'removed'] as const;
/** How often `endVisit` tries its writes again when the status changes under them. */
const END_ROUNDS = 3;

/** A host's lane, as `laneSlot` in `@jobdeputy/catalog` reads it. */
export interface StoredLane {
  lastRequestAt?: string;
  waitUntil?: string;
  /** #372: when a visit's page last timed out at this host, with no visit read since. */
  timedOutAt?: string;
}

/** A lane item outlives its longest back-off: written again by every visit, gone after this. */
export const LANE_TTL_SECONDS = 2 * 24 * 60 * 60;
/** The longest back-off a lane keeps (the rules never ask for more), so the `ttl` outlives it. */
export const LANE_MAX_WAIT_MS = 24 * 60 * 60 * 1000;

/** An adapter's hour, as `adapterTrips` in `@jobdeputy/catalog` reads it. */
export interface StoredAdapterHour {
  /** The UTC hour counted (`2026-12-08T04`). */
  hour: string;
  visits: number;
  /** Visits that failed on the feed's format. */
  formatFailures: number;
  /** The boards those failures were on, counted up to the caller's `keepBoards`. */
  failedBoards: number;
  tripped: boolean;
}

const ADAPTER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function laneKey(host: string): { boardKey: string } {
  if (!isCatalogLane(host)) throw new RangeError(`Not a lane: ${host}`);
  return { boardKey: `LANE#${host}` };
}

function adapterKey(adapter: string): { boardKey: string } {
  if (!ADAPTER_ID.test(adapter)) throw new RangeError(`Not an adapter: ${adapter}`);
  return { boardKey: `ADAPTER#${adapter}` };
}

function checkOwn(boardKey: string, own: OwnVisit): void {
  if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
  if (!isVisitId(own.visitId)) throw new RangeError(`Not a visit ID: ${String(own.visitId)}`);
  if (!Number.isSafeInteger(own.seq) || own.seq < 1) throw new RangeError(`Bad seq: ${own.seq}`);
}

/**
 * One update's expressions. Every attribute goes through a `#name`, so no reserved word
 * (`state`, `status`, `open`, `cursor`, `ttl`, `hour`) can break one.
 */
class Update {
  readonly names: Record<string, string> = {};
  readonly values: Record<string, unknown> = {};
  private readonly sets: string[] = [];
  private readonly removes: string[] = [];
  private readonly adds: string[] = [];
  private readonly deletes: string[] = [];
  private count = 0;

  /** `visit.state` as `#visit.#state`. */
  path(path: string): string {
    return path
      .split('.')
      .map((part) => {
        this.names[`#${part}`] = part;
        return `#${part}`;
      })
      .join('.');
  }

  value(value: unknown): string {
    const name = `:v${this.count++}`;
    this.values[name] = value;
    return name;
  }

  set(path: string, value: unknown): this {
    this.sets.push(`${this.path(path)} = ${this.value(value)}`);
    return this;
  }

  remove(path: string): this {
    this.removes.push(this.path(path));
    return this;
  }

  add(path: string, value: unknown): this {
    this.adds.push(`${this.path(path)} ${this.value(value)}`);
    return this;
  }

  /** Takes these strings out of a string set (DynamoDB removes a set left empty). */
  deleteFrom(path: string, values: readonly string[]): this {
    this.deletes.push(`${this.path(path)} ${this.value(new Set(values))}`);
    return this;
  }

  /** `value` sets, `null` removes, `undefined` leaves the attribute as it is. */
  put(path: string, value: unknown): this {
    if (value === null) return this.remove(path);
    return value === undefined ? this : this.set(path, value);
  }

  /** The board's visit is still `state`, and still the one the worker holds. */
  owns(own: OwnVisit, state: BoardVisit['state']): string {
    return [
      `${this.path('visit.state')} = ${this.value(state)}`,
      `${this.path('visit.visitId')} = ${this.value(own.visitId)}`,
      `${this.path('visit.seq')} = ${this.value(own.seq)}`,
    ].join(' AND ');
  }

  /** The attribute is not there, or sorts before `value`: a write that only moves forward. */
  absentOrBelow(path: string, value: unknown): string {
    const name = this.path(path);
    return `attribute_not_exists(${name}) OR ${name} < ${this.value(value)}`;
  }

  expression(): string {
    return [
      this.sets.length > 0 ? `SET ${this.sets.join(', ')}` : '',
      this.removes.length > 0 ? `REMOVE ${this.removes.join(', ')}` : '',
      this.adds.length > 0 ? `ADD ${this.adds.join(', ')}` : '',
      this.deletes.length > 0 ? `DELETE ${this.deletes.join(', ')}` : '',
    ]
      .filter((part) => part !== '')
      .join(' ');
  }
}

const count = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : 0);

export class CatalogVisitStore {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
    /** A new ID for each write, to know that write again (tests pass their own). */
    private readonly newId: () => string = randomUUID,
  ) {}

  private async update(
    key: { boardKey: string },
    update: Update,
    condition?: string,
  ): Promise<Record<string, unknown> | undefined> {
    try {
      const { Attributes } = await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: key,
          UpdateExpression: update.expression(),
          ...(condition !== undefined ? { ConditionExpression: condition } : {}),
          ExpressionAttributeNames: update.names,
          ExpressionAttributeValues: update.values,
          ReturnValues: 'ALL_NEW',
        }),
      );
      return Attributes ?? {};
    } catch (error) {
      if (condition !== undefined && isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /** The board's visit and its last end write's ID, as they are now (strongly consistent). */
  private async current(
    boardKey: string,
  ): Promise<{ visit: Partial<BoardVisit>; endId: unknown } | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey },
        ConsistentRead: true,
        ProjectionExpression: '#visit, #endId',
        ExpressionAttributeNames: { '#visit': 'visit', '#endId': 'endId' },
      }),
    );
    if (!Item || typeof Item.visit !== 'object' || Item.visit === null) return undefined;
    return { visit: Item.visit as Partial<BoardVisit>, endId: Item.endId };
  }

  /**
   * Takes a queued visit: `queued` to `running` for this `visitId` and `seq`, and `startedAt`
   * (the planner times a running visit from it). `false` when there is nothing to take: the
   * message is out of date or a second copy, and the worker drops it. A message that finds its
   * own visit already `running` is a redelivery (`takeDecision` in `@jobdeputy/catalog`): the
   * worker resumes it without this write, so `startedAt` stays the first take's.
   *
   * Every conditional write here may be sent twice by the SDK (the first one landed, its answer
   * was lost), and the second then fails its condition. So each write records an ID of its own,
   * and one that does not hold reads the board once: if it finds its own ID, it held. Each ID
   * is kept where nothing overwrites it before that read: `visit.takeId` and `visit.continueId`
   * (no write replaces `visit` while it is queued or running), and the board's `endId` (the
   * planner may queue the next visit, a new `visit`, right after an end).
   */
  async takeVisit(boardKey: string, own: OwnVisit): Promise<boolean> {
    checkOwn(boardKey, own);
    const takeId = this.newId();
    const update = new Update();
    const condition = update.owns(own, 'queued');
    update
      .set('visit.state', 'running')
      .set('visit.startedAt', this.now().toISOString())
      .set('visit.takeId', takeId);
    if ((await this.update({ boardKey }, update, condition)) !== undefined) return true;
    return (await this.current(boardKey))?.visit.takeId === takeId;
  }

  /**
   * A long visit queues itself again: the same `visitId` and `reason`, the next `seq`, and the
   * place to continue from. The stream and the Pipe then send the next message to the lane, after
   * the one in hand. Holds only while the visit is still this worker's (`running`, this
   * `visitId` and `seq`); `undefined` when it is not (the planner took it back), and the worker
   * stops.
   */
  async continueVisit(
    boardKey: string,
    own: OwnVisit,
    cursor: string,
    /** #381: requested descriptions this run settled, out of `detailsRequested` now. */
    detailsDone: readonly string[] = [],
  ): Promise<OwnVisit | undefined> {
    checkOwn(boardKey, own);
    if (cursor === '') throw new RangeError('A continued visit needs its place');
    const continueId = this.newId();
    const next = { visitId: own.visitId, seq: own.seq + 1 };
    const update = new Update();
    const condition = update.owns(own, 'running');
    update
      .set('visit.state', 'queued')
      .set('visit.seq', next.seq)
      .set('visit.queuedAt', this.now().toISOString())
      .set('visit.cursor', cursor)
      .set('visit.continueId', continueId)
      // A queued visit is timed from `queuedAt`; the next take writes `startedAt` again.
      .remove('visit.startedAt');
    if (detailsDone.length > 0) update.deleteFrom('detailsRequested', detailsDone);
    if ((await this.update({ boardKey }, update, condition)) !== undefined) return next;
    // Still there when the next run has already taken the visit: a take leaves it.
    return (await this.current(boardKey))?.visit.continueId === continueId ? next : undefined;
  }

  /**
   * Ends a visit: the board's result, and `visit` back to `idle` (the same `seq`, so a second
   * copy of the message finds nothing to take; `endedAt` says when), or, with `queueDetails`
   * (#381), straight on to a queued `details` visit. Holds only while the visit
   * is still this worker's. A status of `opted_out`, `paused` or `removed` set while the visit
   * ran is never replaced: the rest of the result is written all the same (`status_kept`), so
   * the board's count of open jobs stays true and an opted-out board gets its closing visit.
   * `lost` when the visit is no longer this worker's (the planner took it back, or the board is
   * gone): nothing is written.
   *
   * With a status proposed there are two writes to choose from, each with the status it is for
   * in its condition, so neither can land on a board whose status changed between them: with
   * the status, where the board's is not a kept one; without it, where it is.
   */
  async endVisit(boardKey: string, own: OwnVisit, end: VisitEndWrite): Promise<VisitEnded> {
    checkOwn(boardKey, own);
    if (end.open !== undefined && (!Number.isSafeInteger(end.open) || end.open < 0)) {
      throw new RangeError(`Bad open count: ${end.open}`);
    }
    if (
      end.detailsWanted !== undefined &&
      (!Number.isSafeInteger(end.detailsWanted) || end.detailsWanted < 0)
    ) {
      throw new RangeError(`Bad count of waiting descriptions: ${end.detailsWanted}`);
    }
    const endedAt = this.now().toISOString();
    // One ID for the write that keeps the board's status and one for the write that does not:
    // which of the two landed is then read from the board, never guessed from its status.
    const ids = { kept: this.newId(), plain: this.newId() };
    // #381: the descriptions left for a run of their own, made once so every try writes it.
    const details: BoardVisit | undefined = end.queueDetails
      ? {
          state: 'queued',
          seq: own.seq + 1,
          visitId: this.newId(),
          reason: 'details',
          queuedAt: endedAt,
        }
      : undefined;
    /** `kept`: the board's status is (true) or is not (false) one a visit never replaces. */
    const write = (kept: boolean | undefined) => {
      const update = new Update();
      let condition = update.owns(own, 'running');
      // Never queued again on a board a person paused, opted out or removed meanwhile.
      const next =
        details !== undefined && kept !== true
          ? details
          : ({ state: 'idle', seq: own.seq, endedAt } satisfies BoardVisit);
      update.set('visit', next).set('endId', kept === true ? ids.kept : ids.plain);
      // As the planner's own `details` visit: its daily try counts from this one.
      if (next === details) update.set('detailsQueuedAt', endedAt);
      if (kept !== undefined) {
        const statuses = KEPT_STATUSES.map((status) => update.value(status)).join(', ');
        const isKept = `${update.path('status')} IN (${statuses})`;
        condition += kept ? ` AND ${isKept}` : ` AND NOT (${isKept})`;
        if (!kept && end.status !== undefined) update.set('status', end.status);
      }
      update
        .put('tier', end.tier)
        .put('failures', end.failures)
        .put('lastError', end.lastError)
        .put('nextVisitAt', end.nextVisitAt)
        .put('lastVisitAt', end.lastVisitAt)
        .put('lastCompleteAt', end.lastCompleteAt)
        .put('lastChangeAt', end.lastChangeAt)
        .put('seededChangeAt', end.seededChangeAt)
        .put('counts.open', end.open)
        .put('failingSince', end.failingSince)
        .put('failingFrom', end.failingFrom)
        .put('notNows', end.notNows)
        .put('classifierSkips', end.classifierSkips)
        .put('pendingClose', end.pendingClose)
        .put('resume', end.resume)
        .put('counts.detailsWanted', end.detailsWanted)
        .put('launchedFor', end.launchedFor);
      if (end.detailsDone !== undefined && end.detailsDone.length > 0) {
        update.deleteFrom('detailsRequested', end.detailsDone);
      }
      // One validator at a time: a list hash in `listHash` (#380: also one a text list stores
      // with its readers' version, `r<N>|list:…`), anything else in `etag`.
      if (end.validator === null) update.remove('etag').remove('listHash');
      else if (end.validator !== undefined) {
        const hash = /^(?:r\d+\|)?list:/.test(end.validator);
        update.set(hash ? 'listHash' : 'etag', end.validator).remove(hash ? 'etag' : 'listHash');
      }
      return this.update({ boardKey }, update, condition);
    };
    // Another round only when a person changed the status between the two writes of one,
    // which then both failed while the visit is still ours: `END_ROUNDS` at most.
    // A status proposed, or a `details` visit to queue (#381): both depend on the status.
    const guarded = end.status !== undefined || details !== undefined;
    for (let round = 0; round < END_ROUNDS; round++) {
      if (!guarded) {
        if ((await write(undefined)) !== undefined) return 'ended';
      } else {
        if ((await write(false)) !== undefined) return 'ended';
        if ((await write(true)) !== undefined) return 'status_kept';
      }
      const now = await this.current(boardKey);
      // One of these very writes landed, and its answer was lost (see `takeVisit`). The
      // board's `endId` says so whatever `visit` holds by now.
      if (now?.endId === ids.plain) return 'ended';
      if (now?.endId === ids.kept) return 'status_kept';
      const visit = now?.visit;
      const ours =
        visit?.state === 'running' && visit.visitId === own.visitId && visit.seq === own.seq;
      if (!ours || !guarded) return 'lost';
    }
    throw new Error(`The status of ${boardKey} kept changing while its visit ended`);
  }

  /** The host's lane, or none. DynamoDB deletes late: an item past its `ttl` reads as absent. */
  async lane(host: string): Promise<StoredLane | undefined> {
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: laneKey(host), ConsistentRead: true }),
    );
    if (!Item || typeof Item.ttl !== 'number' || Item.ttl <= this.now().getTime() / 1000) {
      return undefined;
    }
    return {
      ...(typeof Item.lastRequestAt === 'string' ? { lastRequestAt: Item.lastRequestAt } : {}),
      ...(typeof Item.waitUntil === 'string' ? { waitUntil: Item.waitUntil } : {}),
      ...(typeof Item.timedOutAt === 'string' ? { timedOutAt: Item.timedOutAt } : {}),
    };
  }

  /**
   * A page of a visit timed out at the host. One board that is slow says nothing of the host;
   * the next visit in the lane that times out too finds this mark, and the lane then waits.
   */
  async noteTimeout(host: string, at: Date): Promise<void> {
    const update = new Update();
    update.set('timedOutAt', at.toISOString());
    this.stamp(update, at);
    await this.update(laneKey(host), update);
  }

  /** A visit read the host: its last timeout was one board's. Nothing is written without a mark. */
  async clearTimeout(host: string): Promise<void> {
    const update = new Update();
    update.remove('timedOutAt');
    this.stamp(update, this.now());
    await this.update(laneKey(host), update, `attribute_exists(${update.path('timedOutAt')})`);
  }

  /**
   * #452: claims the slot `at` for the next request to the host (`laneSlot` in
   * `@jobdeputy/catalog` picks it from the lane as read). It holds only over the lane as it was
   * read (`seen`: its `lastRequestAt`, or none, which also matches an item past its `ttl`, or
   * with a `ttl` that is missing or not a number, as `lane` reads them) and
   * while no back-off stops the lane, so of two runners that read the same lane only one gets
   * the slot; the other reads again and takes the next. `false` when it did not hold. One write;
   * a write the SDK sends twice (the first landed, its answer was lost) fails its condition and
   * the runner only takes a later slot, which never shortens a gap.
   */
  async claimRequest(host: string, seen: string | undefined, at: Date): Promise<boolean> {
    const key = laneKey(host);
    if (Number.isNaN(at.getTime())) throw new RangeError('A request slot needs a time');
    const now = this.now();
    const update = new Update();
    update.set('lastRequestAt', at.toISOString());
    this.stamp(update, at);
    const last = update.path('lastRequestAt');
    const ttl = update.path('ttl');
    const read =
      seen === undefined
        ? // `lane` reads an item whose `ttl` is missing or not a number as none too.
          `(attribute_not_exists(${last}) OR NOT attribute_type(${ttl}, ${update.value('N')}) OR ${ttl} <= ${update.value(Math.floor(now.getTime() / 1000))})`
        : `${last} = ${update.value(seen)}`;
    // The back-off as `laneSlot` reads it: one longer than any we write is not obeyed.
    const wait = update.path('waitUntil');
    const longest = new Date(now.getTime() + LANE_MAX_WAIT_MS).toISOString();
    const free = `(attribute_not_exists(${wait}) OR ${wait} <= ${update.value(now.toISOString())} OR ${wait} > ${update.value(longest)})`;
    return (await this.update(key, update, `${read} AND ${free}`)) !== undefined;
  }

  /**
   * After a 429 or 503: nothing is sent to the host before `until`. A shorter back-off never
   * shortens a longer one already there. At most `LANE_MAX_WAIT_MS` from now, so the item's
   * `ttl` always outlives it.
   */
  async backOff(host: string, until: Date): Promise<void> {
    const now = this.now();
    const capped = new Date(Math.min(until.getTime(), now.getTime() + LANE_MAX_WAIT_MS));
    const update = new Update();
    update.set('waitUntil', capped.toISOString());
    this.stamp(update, now);
    await this.update(
      laneKey(host),
      update,
      update.absentOrBelow('waitUntil', capped.toISOString()),
    );
  }

  /** A lane item's `ttl`: two days from this write, longer than the longest back-off. */
  private stamp(update: Update, at: Date): void {
    const from = Math.max(at.getTime(), this.now().getTime());
    update.set('ttl', Math.floor(from / 1000) + LANE_TTL_SECONDS).set('schemaVersion', 1);
  }

  /**
   * Counts one visit in the adapter's current UTC hour, and whether it failed on the feed's
   * format. The first visit of a new hour starts the counts again (`tripped` stays: a person
   * clears it). The boards that failed are kept only up to `keepBoards`, the number the trip
   * rule asks for, so the item stays small however many boards fail. Returns the hour's counts
   * for `adapterTrips`. The counts are close, not exact: a write the SDK sends twice (the first
   * landed, its answer was lost) counts its visit twice, and so does a visit that is delivered
   * again after it was counted. The rule asks for 20 failures on 5 boards, so neither can trip
   * an adapter by itself.
   */
  async countVisit(
    adapter: string,
    visit: { boardKey: string; formatFailure: boolean },
    keepBoards: number,
  ): Promise<StoredAdapterHour> {
    const key = adapterKey(adapter);
    if (!Number.isSafeInteger(keepBoards) || keepBoards < 1) {
      throw new RangeError(`Bad number of boards to keep: ${keepBoards}`);
    }
    const at = this.now();
    const hour = at.toISOString().slice(0, 13);
    const failed = visit.formatFailure ? 1 : 0;
    const board = new Set([visit.boardKey]);
    /**
     * Adds the visit to the hour in the item. `this`: only if that is this hour (and, for a
     * failure, with its board while boards are still kept). `full`: only if that is this hour
     * and enough boards are kept, so the counts go alone. `any`: whatever hour is there.
     */
    const addTo = (when: 'this' | 'full' | 'any') => {
      const update = new Update();
      update.add('visits', 1).add('formatFailures', failed).set('updatedAt', at.toISOString());
      if (failed === 1 && when !== 'full') update.add('failedBoards', board);
      if (when === 'any') return this.update(key, update);
      let condition = `${update.path('hour')} = ${update.value(hour)}`;
      if (failed === 1) {
        const path = update.path('failedBoards');
        const keep = update.value(keepBoards);
        condition +=
          when === 'full'
            ? ` AND attribute_exists(${path}) AND size(${path}) >= ${keep}`
            : ` AND (attribute_not_exists(${path}) OR size(${path}) < ${keep})`;
      }
      return this.update(key, update, condition);
    };
    /** Starts this hour's counts, only over an earlier hour's (or none). */
    const start = () => {
      const update = new Update();
      update
        .set('visits', 1)
        .set('formatFailures', failed)
        .set('updatedAt', at.toISOString())
        .set('schemaVersion', 1)
        .set('hour', hour);
      if (failed === 1) update.set('failedBoards', board);
      else update.remove('failedBoards');
      return this.update(key, update, update.absentOrBelow('hour', hour));
    };
    const boards = (stored: unknown) => (stored instanceof Set ? stored : new Set());
    /** This hour's counts: with the board, or alone once enough boards are kept. */
    const thisHour = async () =>
      (await addTo('this')) ?? (failed === 1 ? await addTo('full') : undefined);
    // Each try is one write, and a failure is only ever counted without its board when enough
    // boards are kept already, so a crash leaves nothing half done. This hour's counts (two
    // writes for a failure once the boards are kept, the usual case while an adapter is
    // breaking); else a new hour over an older one; else the hour another worker started
    // meanwhile; else the item's hour is later than this clock's (the turn of an hour, two
    // clocks apart), and the visit is counted in the hour that is there.
    const item =
      (await thisHour()) ?? (await start()) ?? (await thisHour()) ?? (await addTo('any')) ?? {};
    return {
      hour: typeof item.hour === 'string' ? item.hour : hour,
      visits: count(item.visits),
      formatFailures: count(item.formatFailures),
      failedBoards: boards(item.failedBoards).size,
      tripped: item.tripped === true,
    };
  }

  /**
   * The changed-format guard switches the adapter off: `tripped`, which the planner and the
   * worker read as the adapter's switch off, until a person removes the item (`clearAdapter`). `true` when this
   * call tripped it (the worker then logs it once); `false` when it already was.
   */
  async tripAdapter(adapter: string): Promise<boolean> {
    const key = adapterKey(adapter);
    const tripId = this.newId();
    const update = new Update();
    update
      .set('tripped', true)
      .set('trippedAt', this.now().toISOString())
      .set('tripId', tripId)
      .set('schemaVersion', 1);
    const path = update.path('tripped');
    const written = await this.update(
      key,
      update,
      `attribute_not_exists(${path}) OR ${path} <> ${update.value(true)}`,
    );
    if (written !== undefined) return true;
    // Tripped already: by this very write, if its answer was lost (see `takeVisit`).
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: key, ConsistentRead: true }),
    );
    return Item?.tripped === true && Item.tripId === tripId;
  }

  /**
   * Dev tests only: gives the test route's own adapter item (`ADAPTER#jd-test-…`) a time to
   * live, so one a failed test left behind goes by itself. A real adapter's item has none: its
   * `tripped` mark stays until a person removes it.
   */
  async expireTestAdapter(adapter: string, seconds: number): Promise<void> {
    if (!adapter.startsWith(TEST_LANE_PREFIX))
      throw new RangeError(`Not a test adapter: ${adapter}`);
    const update = new Update();
    update.set('ttl', Math.floor(this.now().getTime() / 1000) + seconds);
    await this.update(adapterKey(adapter), update);
  }

  /**
   * Removes the adapter's item: the `tripped` mark and its hour's counts, so the adapter works
   * again and the guard counts from nothing. What a person does once the adapter is fixed
   * (docs/runbooks/catalog.md); the worker never calls it.
   */
  async clearAdapter(adapter: string): Promise<void> {
    await this.client.send(new DeleteCommand({ TableName: this.table, Key: adapterKey(adapter) }));
  }

  /** Whether the adapter switched itself off. Strongly consistent. */
  async adapterTripped(adapter: string): Promise<boolean> {
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: adapterKey(adapter), ConsistentRead: true }),
    );
    return Item?.tripped === true;
  }
}
