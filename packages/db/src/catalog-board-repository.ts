import { randomUUID } from 'node:crypto';
import {
  DeleteCommand,
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  ScanCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type CATALOG_BOARD_STATUSES,
  CATALOG_PIPED_DISCOVERED_BY,
  isCatalogLane,
  TEST_BOARD_PREFIX,
  TEST_LANE_PREFIX,
  tierByChange,
} from '@jobdeputy/shared';
import { cancelledAt, isConditionFailure } from './client.js';
import { transactWrite } from './transact.js';

/**
 * #369 (0034, data-model section 19): the boards the shared catalog visits, in `catalog-boards`
 * (key `boardKey`). Public data only: no user ID, and who brought a board is never stored. The
 * planner's visit writes (queue, take back) are here (#371); the visit worker's (take, continue,
 * end) are in `catalog-visit-store.ts` (#372).
 */

export type BoardStatus = (typeof CATALOG_BOARD_STATUSES)[number];
export type BoardTier = 'hot' | 'daily' | 'quiet' | 'failing';
export type VisitState = 'idle' | 'queued' | 'running';
export type VisitReason = 'schedule' | 'user' | 'details' | 'reclassify' | 'close';

export interface BoardVisit {
  state: VisitState;
  /** Raised by every write that sets `queued`; a message for another `seq` is out of date. */
  seq: number;
  visitId?: string;
  reason?: VisitReason;
  queuedAt?: string;
  /** When the worker took it (#372); the planner times a running visit from here. */
  startedAt?: string;
  /** Where a long visit continues. */
  cursor?: string;
  /** #372: on an `idle` visit, when the worker ended it. */
  endedAt?: string;
  /** #372: the IDs of the worker's take and continue writes, to know one the SDK sent twice. */
  takeId?: string;
  continueId?: string;
}

/** #444: a long read's place, kept from one visit to the next (`CatalogBoard.resume`). */
export interface BoardResume {
  visitId: string;
  cursor: string;
  from: string;
}

export interface CatalogBoard {
  boardKey: string;
  /** The source adapter that reads it (`greenhouse`, `workday`). */
  adapter: string;
  /** That adapter's parameters (slug, host, tenant, site). */
  ref: Record<string, unknown>;
  /** The host its requests go to: the visit queue's message group. */
  lane: string;
  name?: string;
  /** ISO 3166-1 alpha-2: picks the visit times. */
  homeCountry?: string;
  status: BoardStatus;
  tier: BoardTier;
  visit: BoardVisit;
  nextVisitAt: string;
  lastVisitAt?: string;
  lastCompleteAt?: string;
  lastChangeAt?: string;
  /**
   * #387: a board added from a list, until its first complete read: the newest posting its
   * check saw. Its first visits keep its tier to it; that read replaces it with `lastChangeAt`.
   */
  seededChangeAt?: string;
  failures: number;
  lastError?: string;
  /** #372: when it became `failing` or `blocked`, and its `failures` then. */
  failingSince?: string;
  failingFrom?: number;
  /** #372: visits in a row that ended "not now" (429, 503, robots.txt not reachable). */
  notNows?: number;
  /**
   * #380: visits in a row skipped because the readers threw on most of the list
   * (`classifier_failed`); removed by a visit that completes its read.
   */
  classifierSkips?: number;
  counts: { open: number; detailsWanted: number; byField?: Record<string, number> };
  /** The validator from the last complete read (one of the two). */
  etag?: string;
  listHash?: string;
  /** #372: the ID of the write that last ended a visit, to know one the SDK sent twice. */
  endId?: string;
  /** The mass-close guard held a close back; its job IDs are in `catalog/pending/`. */
  pendingClose?: { visitId: string; at: string; count: number };
  /**
   * #444: where the last visit's read stopped when it ended early ("not now", or skipped because
   * the lane was waiting or busy) part-way through a long list: its place file's visit, the
   * list's cursor, and when the read began. The next `schedule` or `user` visit goes on from
   * there while the read is under `RESUME_MAX_MS` (the visit worker's) old. Outside `visit`, which the
   * planner replaces whole; removed by the next visit's end.
   */
  resume?: BoardResume;
  /** Job IDs whose description a person's search needs (a string set; read as sorted). */
  detailsRequested?: string[];
  detailsQueuedAt?: string;
  /** #974: the launched fields and countries its stored jobs were last marked for (`launchKey`). */
  launchedFor?: string;
  /** #371: when the planner last queued the closing visit of an opted-out board. */
  closeQueuedAt?: string;
  revivedAt?: string;
  /**
   * #380: the classifier version the reclassify script last queued a `reclassify` visit for, and
   * when. A record of the attempt only, written as it is queued: never that the visit ran.
   */
  reclassifyQueuedFor?: number;
  reclassifyQueuedAt?: string;
  employerKey?: string;
  /** How we learned of it, never who; `test` only for the dev test route's boards. */
  discoveredBy: (typeof CATALOG_PIPED_DISCOVERED_BY)[number] | 'test';
  discoveredAt: string;
  schemaVersion: 1;
}

/** What the planner reads of a board: only these attributes are scanned. */
export type ScannedBoard = Pick<
  CatalogBoard,
  | 'boardKey'
  | 'adapter'
  | 'lane'
  | 'status'
  | 'visit'
  | 'nextVisitAt'
  | 'counts'
  | 'detailsRequested'
  | 'detailsQueuedAt'
  | 'launchedFor'
  | 'closeQueuedAt'
  | 'discoveredBy'
>;

/** #380: what the reclassify script reads of a board. */
export interface ReclassifyBoard {
  boardKey: string;
  status: BoardStatus;
  visit: BoardVisit;
  adapter: string;
  /** Open jobs (`counts.open`). */
  open: number;
  reclassifyQueuedFor?: number;
  /** When it was last queued: the script queues again the boards queued longest ago first. */
  reclassifyQueuedAt?: string;
}

/** The table's other item kinds (data-model section 19). */
const OTHER_ITEM = /^(ROBOTS|LANE|META|ADAPTER|MISSING|SITES)#/;

/** The attributes the planner reads (and `tripped`, on `ADAPTER#` items). */
const PLANNER_PROJECTION = {
  ProjectionExpression:
    'boardKey, adapter, lane, discoveredBy, #status, visit, nextVisitAt, counts, detailsRequested, detailsQueuedAt, launchedFor, closeQueuedAt, tripped',
  ExpressionAttributeNames: { '#status': 'status' },
};

/**
 * A scanned item as the planner needs it. Of `detailsRequested` (up to 100 IDs) only whether any
 * wait matters to it, so one ID is kept: 100,000 boards then fit in the planner's memory.
 */
function plannerView(item: Record<string, unknown>): ScannedBoard {
  const { tripped: _, detailsRequested: requested, ...rest } = item;
  const first =
    requested instanceof Set ? [...requested].map(String).sort().slice(0, 1) : undefined;
  return {
    ...rest,
    ...(first !== undefined && first.length > 0 ? { detailsRequested: first } : {}),
  } as ScannedBoard;
}

/** What a planner pass reads from the table: the boards, and the adapters that tripped. */
export interface BoardScan {
  boards: ScannedBoard[];
  tripped: Set<string>;
  /** Rows under a key no board may have (written by hand): never planned, always reported. */
  unreadable: string[];
}

/** The visit the planner asks for, and the visit state it saw (the write holds only if unchanged). */
export interface VisitRequest {
  reason: 'schedule' | 'details' | 'close';
  seen: Pick<BoardVisit, 'state' | 'seq' | 'queuedAt' | 'startedAt'>;
}

export type NewBoard = Pick<
  CatalogBoard,
  'boardKey' | 'adapter' | 'ref' | 'lane' | 'name' | 'homeCountry'
> & {
  discoveredBy: Exclude<CatalogBoard['discoveredBy'], 'test'>;
  /**
   * #387: what the board import's check found: the newest posting it saw (`seededChangeAt`),
   * which sets the first tier, so a board that has posted nothing for months is not visited at
   * every wave for its first week. Without a date, `tier` (`daily` when not given).
   */
  tier?: Exclude<BoardTier, 'failing'>;
  seededChangeAt?: string;
};

/** #387: a first tier: never `failing`, which only visits make. */
const FIRST_TIERS: readonly string[] = ['hot', 'daily', 'quiet'];

/** #387: `2026-12-09T07:10:00Z` (or with milliseconds), naming a time that exists. */
export function isUtcTime(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(text)) return false;
  const at = Date.parse(text);
  // `Date` rolls 31 February over to 3 March: the round trip shows it.
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 19) === text.slice(0, 19);
}

/** #371: the dev test route's boards (`@jobdeputy/shared`), re-exported for its callers. */
export { TEST_BOARD_PREFIX };

/** #372: a visit's ID as `requestVisit` makes it (a lowercase UUID); part of its file's key. */
const VISIT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isVisitId = (id: unknown): id is string => typeof id === 'string' && VISIT_ID.test(id);

/** The item that counts the boards, so the catalog never passes its largest number. */
export const BOARD_COUNT_KEY = 'META#boards';

/**
 * A board's key, as `boardKey()` in `@jobdeputy/catalog` makes it: lowercase, so one employer
 * never gets two boards, and never with `#`, which marks the table's other item kinds.
 */
// #371: never `"` or `\`, which the Pipe would copy unescaped into the visit message's JSON.
const BOARD_KEY = /^[a-z0-9]+:[^#\s\p{Cc}"\\]+$/u;
/**
 * #372: the whole key is at most this many bytes (it was 500 characters after the prefix; no
 * board had been added yet), so a board's files always fit S3's 1,024-byte key
 * (`catalog/visits/<boardKey>/<visitId>.json`, `catalog/descriptions/<boardKey>/<jobId>.txt.gz`;
 * a job ID is 32 hex digits, a hash, never the board key again).
 */
export const MAX_BOARD_KEY_BYTES = 500;
export const isBoardKey = (key: string) =>
  BOARD_KEY.test(key) && key === key.toLowerCase() && Buffer.byteLength(key) <= MAX_BOARD_KEY_BYTES;

/**
 * The visit is still the one the planner saw: the same `seq` and state and, for a waiting one,
 * the same `queuedAt` and `startedAt`.
 */
function sameVisit(
  seen: VisitRequest['seen'],
  conditions: string[],
  values: Record<string, unknown>,
): void {
  conditions.unshift('visit.#seq = :seq', 'visit.#state = :state');
  values[':seq'] = seen.seq;
  values[':state'] = seen.state;
  if (seen.state === 'idle') return;
  for (const field of ['queuedAt', 'startedAt'] as const) {
    const value = seen[field];
    if (value === undefined) conditions.push(`attribute_not_exists(visit.${field})`);
    else {
      conditions.push(`visit.${field} = :${field}`);
      values[`:${field}`] = value;
    }
  }
}

export class CatalogBoardRepository {
  constructor(
    private readonly client: DynamoDBDocumentClient,
    private readonly table: string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Adds a board if it is not there, and counts it, in one transaction. `exists` when the board
   * is already there (nothing is reset or counted twice); `full` when the catalog already holds
   * `maxBoards` (0 adds none, even to an empty catalog). A new board is due at once, so the next
   * planner run visits it. Every add counts on the one `META#boards` item: adds at the same moment
   * conflict, are retried, and past the retries throw ConcurrentUpdateError, so a script adding
   * many boards adds them one at a time.
   */
  async addBoard(input: NewBoard, maxBoards: number): Promise<'added' | 'exists' | 'full'> {
    if (!isBoardKey(input.boardKey) || input.boardKey.startsWith(TEST_BOARD_PREFIX)) {
      throw new RangeError(`Not a board key: ${input.boardKey}`);
    }
    // A host, and the visit queue's message group (`isCatalogLane`, shared with the planner).
    if (!isCatalogLane(input.lane)) throw new RangeError(`Not a lane: ${input.lane}`);
    // Only what the visit Pipe passes: any other board would be queued and never visited.
    if (!(CATALOG_PIPED_DISCOVERED_BY as readonly string[]).includes(input.discoveredBy)) {
      throw new RangeError(`Not a way to discover a board: ${String(input.discoveredBy)}`);
    }
    if (!Number.isInteger(maxBoards) || maxBoards < 0)
      throw new RangeError(`Bad cap: ${maxBoards}`);
    if (input.tier !== undefined && !FIRST_TIERS.includes(input.tier)) {
      throw new RangeError(`Not a first tier: ${String(input.tier)}`);
    }
    const now = this.now().toISOString();
    const seed = input.seededChangeAt;
    // A UTC time that is a real one (no 31 February), not after now: the visit rules read it.
    if (seed !== undefined && !(isUtcTime(seed) && Date.parse(seed) <= Date.parse(now))) {
      throw new RangeError(`Not a past time: ${seed}`);
    }
    // The tier follows the date, as a visit's would; `tier` only for a board with no date.
    const tier = seed !== undefined ? tierByChange(seed, this.now()) : (input.tier ?? 'daily');
    // Field by field, never a spread: nothing else a caller holds (a user ID) reaches this table.
    const board: CatalogBoard = {
      boardKey: input.boardKey,
      adapter: input.adapter,
      ref: input.ref,
      lane: input.lane,
      discoveredBy: input.discoveredBy,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.homeCountry !== undefined ? { homeCountry: input.homeCountry } : {}),
      status: 'new',
      tier,
      ...(seed !== undefined ? { seededChangeAt: seed } : {}),
      visit: { state: 'idle', seq: 0 },
      nextVisitAt: now,
      failures: 0,
      counts: { open: 0, detailsWanted: 0 },
      discoveredAt: now,
      schemaVersion: 1,
    };
    try {
      await transactWrite(this.client, {
        TransactItems: [
          {
            Put: {
              TableName: this.table,
              Item: board,
              ConditionExpression: 'attribute_not_exists(boardKey)',
            },
          },
          {
            Update: {
              TableName: this.table,
              Key: { boardKey: BOARD_COUNT_KEY },
              UpdateExpression:
                'SET #count = if_not_exists(#count, :zero) + :one, updatedAt = :now, schemaVersion = :one',
              // Before the first board there is no count: the cap must still leave room.
              ConditionExpression:
                '(attribute_not_exists(#count) AND :max > :zero) OR #count < :max',
              ExpressionAttributeNames: { '#count': 'count' },
              ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':max': maxBoards, ':now': now },
            },
          },
        ],
      });
      return 'added';
    } catch (error) {
      if (cancelledAt(error, 0)) return 'exists';
      if (cancelledAt(error, 1)) return 'full';
      throw error;
    }
  }

  /** A board, or none. Never one of the table's other item kinds. */
  async getBoard(
    boardKey: string,
    options: { abortSignal?: AbortSignal } = {},
  ): Promise<CatalogBoard | undefined> {
    if (!isBoardKey(boardKey)) return undefined;
    const { Item } = await this.client.send(
      new GetCommand({ TableName: this.table, Key: { boardKey }, ConsistentRead: true }),
      options.abortSignal ? { abortSignal: options.abortSignal } : {},
    );
    if (!Item) return undefined;
    const requested = Item.detailsRequested;
    return {
      ...Item,
      ...(requested instanceof Set ? { detailsRequested: [...requested].map(String).sort() } : {}),
    } as CatalogBoard;
  }

  /** How many boards the catalog holds. */
  async boardCount(): Promise<number> {
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey: BOARD_COUNT_KEY },
        ConsistentRead: true,
      }),
    );
    return typeof Item?.count === 'number' ? Item.count : 0;
  }

  /**
   * Every board, and the adapters whose `ADAPTER#<id>` item says `tripped`, in one scan of the
   * table (eventually consistent: the write that queues a visit checks again). Only what the
   * planner reads is kept, so a large catalog fits in memory. The other item kinds (`ROBOTS#`, `SITES#`,
   * `LANE#`, `META#`) and the dev test route's boards (`TEST_BOARD_PREFIX`) are skipped.
   */
  async scanBoards(): Promise<BoardScan> {
    const boards: ScannedBoard[] = [];
    const tripped = new Set<string>();
    const unreadable: string[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.client.send(
        new ScanCommand({
          TableName: this.table,
          ...PLANNER_PROJECTION,
          ...(start !== undefined ? { ExclusiveStartKey: start } : {}),
        }),
      );
      start = page.LastEvaluatedKey;
      for (const item of page.Items ?? []) {
        const key = String(item.boardKey);
        if (key.startsWith('ADAPTER#')) {
          if (item.tripped) tripped.add(key.slice('ADAPTER#'.length));
        } else if (key.startsWith(TEST_BOARD_PREFIX)) {
          // The dev test route's own boards: it plans them itself.
        } else if (isBoardKey(key)) {
          boards.push(plannerView(item));
        } else if (!OTHER_ITEM.test(key)) {
          unreadable.push(key);
        }
      }
    } while (start !== undefined);
    return { boards, tripped, unreadable };
  }

  /**
   * #385: a board's status and adapter alone (a brought job's match, shown only while its board
   * gives out its jobs). `undefined` when the table has no such board.
   */
  async boardStatus(boardKey: string): Promise<{ status: string; adapter?: string } | undefined> {
    if (!isBoardKey(boardKey)) return undefined;
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey },
        ProjectionExpression: '#k, #s, #a',
        ExpressionAttributeNames: { '#k': 'boardKey', '#s': 'status', '#a': 'adapter' },
      }),
    );
    if (typeof Item?.status !== 'string') return undefined;
    return {
      status: Item.status,
      ...(typeof Item.adapter === 'string' ? { adapter: Item.adapter } : {}),
    };
  }

  /**
   * #371: one board as the planner's scan sees it (the same projection, read the same way), so
   * the dev test route plans exactly what the scheduled planner would.
   */
  async plannerBoard(boardKey: string): Promise<ScannedBoard | undefined> {
    if (!isBoardKey(boardKey)) return undefined;
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey },
        ConsistentRead: true,
        ...PLANNER_PROJECTION,
      }),
    );
    return Item ? plannerView(Item) : undefined;
  }

  /**
   * #371: the planner queues a visit (a new `visitId`, the next `seq`), so the stream and the
   * Pipe send it to the board's lane. It holds only if the visit is as the planner saw it (the
   * same state and `seq`, and for a lost visit the same `queuedAt`) and the board may still be
   * visited this way: `new`, `ok`, `failing` or `blocked` for its schedule, `new` or `ok` for
   * descriptions (which also sets `detailsQueuedAt`), and `opted_out` with open jobs for its
   * closing visit (which also sets `closeQueuedAt`). `undefined` when anything changed: the
   * board is left for the next run.
   */
  async requestVisit(boardKey: string, request: VisitRequest): Promise<BoardVisit | undefined> {
    if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
    const { seen, reason } = request;
    const now = this.now().toISOString();
    const visit: BoardVisit = {
      state: 'queued',
      seq: seen.seq + 1,
      visitId: randomUUID(),
      reason,
      queuedAt: now,
    };
    const statuses =
      reason === 'close'
        ? ['opted_out']
        : reason === 'details'
          ? ['new', 'ok']
          : ['new', 'ok', 'failing', 'blocked'];
    const values: Record<string, unknown> = { ':visit': visit };
    statuses.forEach((status, i) => {
      values[`:s${i}`] = status;
    });
    const conditions = [`#status IN (${statuses.map((_, i) => `:s${i}`).join(', ')})`];
    // First in the condition: the same `seq` and state (and, for a lost visit, the same one).
    sameVisit(seen, conditions, values);
    if (reason === 'close') {
      conditions.push('counts.#open > :zero');
      values[':zero'] = 0;
    }
    let update = 'SET visit = :visit';
    if (reason === 'details' || reason === 'close') {
      update += `, ${reason === 'details' ? 'detailsQueuedAt' : 'closeQueuedAt'} = :now`;
      values[':now'] = now;
    }
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { boardKey },
          UpdateExpression: update,
          ConditionExpression: conditions.join(' AND '),
          ExpressionAttributeNames: {
            '#seq': 'seq',
            '#state': 'state',
            '#status': 'status',
            ...(reason === 'close' ? { '#open': 'open' } : {}),
          },
          ExpressionAttributeValues: values,
        }),
      );
      return visit;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /**
   * #380: what the reclassify script reads of every board, in one scan of `catalog-boards` (the
   * small table; `catalog-jobs` is never scanned): the status, the adapter, the visit, the open
   * jobs and the version it was last queued for, and when. The other item kinds and the dev test
   * route's boards are skipped.
   */
  async reclassifyScan(): Promise<ReclassifyBoard[]> {
    const boards: ReclassifyBoard[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.client.send(
        new ScanCommand({
          TableName: this.table,
          ProjectionExpression:
            'boardKey, #status, adapter, visit, counts, reclassifyQueuedFor, reclassifyQueuedAt',
          ExpressionAttributeNames: { '#status': 'status' },
          ...(start !== undefined ? { ExclusiveStartKey: start } : {}),
        }),
      );
      start = page.LastEvaluatedKey;
      for (const item of page.Items ?? []) {
        const key = String(item.boardKey);
        if (!isBoardKey(key) || key.startsWith(TEST_BOARD_PREFIX)) continue;
        const counts = item.counts as { open?: unknown } | undefined;
        boards.push({
          boardKey: key,
          status: item.status as BoardStatus,
          adapter: String(item.adapter),
          visit: item.visit as BoardVisit,
          open: typeof counts?.open === 'number' ? counts.open : 0,
          ...(typeof item.reclassifyQueuedFor === 'number'
            ? { reclassifyQueuedFor: item.reclassifyQueuedFor }
            : {}),
          ...(typeof item.reclassifyQueuedAt === 'string'
            ? { reclassifyQueuedAt: item.reclassifyQueuedAt }
            : {}),
        });
      }
    } while (start !== undefined);
    return boards;
  }

  /**
   * #380: queues a `reclassify` visit (a new `visitId`, the next `seq`), as the planner queues
   * one: only if the visit is still the idle one the script saw, and the board is `new`, `ok` or
   * `failing` (never one a person stopped, nor a `blocked` one: its jobs are not read either).
   * The visit makes no request to the site. With it, `reclassifyQueuedFor` (`version`) and
   * `reclassifyQueuedAt`: the attempt, never that it ran. `undefined` when anything changed: the
   * script says so and leaves the board for its next run.
   */
  async requestReclassify(
    boardKey: string,
    seen: Pick<BoardVisit, 'seq'>,
    version: number,
  ): Promise<BoardVisit | undefined> {
    if (!Number.isInteger(version) || version < 0)
      throw new RangeError(`Not a version: ${version}`);
    if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
    const visit: BoardVisit = {
      state: 'queued',
      seq: seen.seq + 1,
      visitId: randomUUID(),
      reason: 'reclassify',
      queuedAt: this.now().toISOString(),
    };
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { boardKey },
          UpdateExpression:
            'SET visit = :visit, reclassifyQueuedFor = :version, reclassifyQueuedAt = :at',
          ConditionExpression:
            'visit.#seq = :seq AND visit.#state = :idle AND #status IN (:s0, :s1, :s2)',
          ExpressionAttributeNames: { '#seq': 'seq', '#state': 'state', '#status': 'status' },
          ExpressionAttributeValues: {
            ':visit': visit,
            ':version': version,
            ':at': visit.queuedAt,
            ':seq': seen.seq,
            ':idle': 'idle',
            ':s0': 'new',
            ':s1': 'ok',
            ':s2': 'failing',
          },
        }),
      );
      return visit;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /**
   * #371: a lost visit on a board that may no longer be visited goes back to `idle` (the next
   * `seq`, so its old message, if any, takes nothing), only if it is still the one the planner saw.
   */
  async releaseVisit(
    boardKey: string,
    seen: VisitRequest['seen'],
  ): Promise<BoardVisit | undefined> {
    if (!isBoardKey(boardKey)) throw new RangeError(`Not a board key: ${boardKey}`);
    const visit: BoardVisit = { state: 'idle', seq: seen.seq + 1 };
    const values: Record<string, unknown> = { ':visit': visit };
    const conditions: string[] = [];
    sameVisit(seen, conditions, values);
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { boardKey },
          UpdateExpression: 'SET visit = :visit',
          ConditionExpression: conditions.join(' AND '),
          ExpressionAttributeNames: { '#seq': 'seq', '#state': 'state' },
          ExpressionAttributeValues: values,
        }),
      );
      return visit;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /** #371, dev tests only: a due, idle board of the test's own, never counted. */
  async putTestBoard(
    boardKey: string,
    over: Pick<CatalogBoard, 'status' | 'counts'>,
    /**
     * `piped`: one the visit Pipe passes (as a seeded board), to test the Pipe itself. `lane`
     * (#373): the host its visits call, for a board the fixture adapter reads.
     */
    options: { piped?: boolean; lane?: string } = {},
  ): Promise<void> {
    if (!boardKey.startsWith(TEST_BOARD_PREFIX) || !isBoardKey(boardKey)) {
      throw new RangeError(`Not a test board: ${boardKey}`);
    }
    const now = this.now().toISOString();
    const board: CatalogBoard & { ttl: number } = {
      boardKey,
      adapter: 'greenhouse',
      ref: { ats: 'greenhouse', slug: boardKey.slice('greenhouse:'.length) },
      // A lane of its own, so its visits never wait behind real ones, and one a test's role
      // may write (`LANE#jd-test-…`, #372).
      lane:
        options.lane ??
        `${TEST_LANE_PREFIX}${boardKey.slice(TEST_BOARD_PREFIX.length)}.example.test`,
      status: over.status,
      tier: 'daily',
      visit: { state: 'idle', seq: 0 },
      nextVisitAt: now,
      failures: 0,
      counts: over.counts,
      // `test` is never passed by the visit Pipe (its filter lists the real ones).
      discoveredBy: options.piped ? 'seed' : 'test',
      discoveredAt: now,
      // Removed by the route; should that fail (a timeout), DynamoDB removes it some time after
      // this hour (within about two days).
      ttl: Math.floor(this.now().getTime() / 1000) + 60 * 60,
      schemaVersion: 1,
    };
    await this.client.send(
      new PutCommand({
        TableName: this.table,
        Item: board,
        ConditionExpression: 'attribute_not_exists(boardKey)',
      }),
    );
  }

  /** #371, dev tests only: removes a test board. */
  async deleteTestBoard(boardKey: string): Promise<void> {
    if (!boardKey.startsWith(TEST_BOARD_PREFIX) || !isBoardKey(boardKey)) {
      throw new RangeError(`Not a test board: ${boardKey}`);
    }
    await this.client.send(new DeleteCommand({ TableName: this.table, Key: { boardKey } }));
  }

  /**
   * #374: the visit a pasted link asks for (docs/flows/catalog.md, "Jobs people bring
   * themselves"). It holds only if the board is still as the resolver saw it: `idle` with the same
   * `seq`, and `new` (its first visit; #380: not visited for `freshMs` either), `ok` and not
   * visited for `freshMs` (a refresh), or
   * `removed` and not revived for `reviveMs` (set back to `new`, with `revivedAt`, in the same
   * write). Reason `user`. Nothing about who pasted the link is written. `undefined` when
   * anything changed: the paste still gets its answer, without a visit.
   */
  async requestUserVisit(
    boardKey: string,
    kind: 'first' | 'refresh' | 'revive',
    seen: Pick<BoardVisit, 'seq'>,
    windows: { freshMs: number; reviveMs: number },
  ): Promise<BoardVisit | undefined> {
    if (!isBoardKey(boardKey) || boardKey.startsWith(TEST_BOARD_PREFIX)) {
      throw new RangeError(`Not a board key: ${boardKey}`);
    }
    const at = this.now();
    const now = at.toISOString();
    const visit: BoardVisit = {
      state: 'queued',
      seq: seen.seq + 1,
      visitId: randomUUID(),
      reason: 'user',
      queuedAt: now,
    };
    const values: Record<string, unknown> = {
      ':visit': visit,
      ':seq': seen.seq,
      ':idle': 'idle',
    };
    const conditions = ['visit.#seq = :seq', 'visit.#state = :idle'];
    let update = 'SET visit = :visit';
    if (kind === 'first') {
      // #380: a board kept `new` by a read with many jobs unread is not read again for every
      // paste: as a refresh, at most once in `freshMs`.
      conditions.push(
        '#status = :new',
        '(attribute_not_exists(lastVisitAt) OR lastVisitAt <= :fresh)',
      );
      values[':new'] = 'new';
      values[':fresh'] = new Date(at.getTime() - windows.freshMs).toISOString();
    } else if (kind === 'refresh') {
      conditions.push(
        '#status = :ok',
        '(attribute_not_exists(lastVisitAt) OR lastVisitAt <= :fresh)',
      );
      values[':ok'] = 'ok';
      values[':fresh'] = new Date(at.getTime() - windows.freshMs).toISOString();
    } else {
      conditions.push(
        '#status = :removed',
        '(attribute_not_exists(revivedAt) OR revivedAt <= :revive)',
      );
      values[':removed'] = 'removed';
      values[':revive'] = new Date(at.getTime() - windows.reviveMs).toISOString();
      values[':new'] = 'new';
      values[':now'] = now;
      values[':zero'] = 0;
      values[':daily'] = 'daily';
      // Its count starts again (visit.ts keeps `failures` and `lastError` until a revive).
      update +=
        ', #status = :new, revivedAt = :now, nextVisitAt = :now, failures = :zero, tier = :daily' +
        ' REMOVE lastError, failingSince, failingFrom, notNows, etag, listHash';
    }
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.table,
          Key: { boardKey },
          UpdateExpression: update,
          ConditionExpression: conditions.join(' AND '),
          ExpressionAttributeNames: { '#seq': 'seq', '#state': 'state', '#status': 'status' },
          ExpressionAttributeValues: values,
        }),
      );
      return visit;
    } catch (error) {
      if (isConditionFailure(error)) return undefined;
      throw error;
    }
  }

  /**
   * #385: one more job people brought from `site` that matched nothing in the catalog
   * (`MISSING#<site>`, `count`). `site` is a domain on the list in `@jobdeputy/catalog`
   * (`missingSite`) or `other`; nothing about the person is written.
   */
  async countMissing(site: string): Promise<void> {
    if (!/^[a-z0-9.-]{1,253}$/.test(site)) throw new Error('Not a site to count');
    await this.client.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { boardKey: `MISSING#${site}` },
        UpdateExpression: 'ADD #count :one SET updatedAt = :now',
        ExpressionAttributeNames: { '#count': 'count' },
        ExpressionAttributeValues: { ':one': 1, ':now': this.now().toISOString() },
      }),
    );
  }

  /** #374: whether an adapter tripped itself off (`ADAPTER#<id>`, written by the visit worker). */
  async adapterTripped(adapterId: string): Promise<boolean> {
    if (!/^[a-z0-9-]{1,40}$/.test(adapterId)) return false;
    const { Item } = await this.client.send(
      new GetCommand({
        TableName: this.table,
        Key: { boardKey: `ADAPTER#${adapterId}` },
        ConsistentRead: true,
        ProjectionExpression: 'tripped',
      }),
    );
    return Item?.tripped === true;
  }
}
