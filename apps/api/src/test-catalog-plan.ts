import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { S3Client } from '@aws-sdk/client-s3';
import { planVisits, TEST_COUNTRY } from '@jobdeputy/catalog';
import {
  type BoardVisit,
  CatalogBoardRepository,
  type CatalogJob,
  CatalogJobRepository,
  CatalogSnapshotStore,
  CatalogVisitFiles,
  CatalogVisitStore,
  documentClient,
  type ScannedBoard,
  TEST_BOARD_PREFIX,
} from '@jobdeputy/db';
import {
  CATALOG_OFF,
  callerFromEvent,
  catalogSwitches,
  createLogger,
  groupsFromClaim,
  type HttpResponse,
  json,
  parseJsonBody,
  problem,
  setRequestKeys,
  TEST_USERS_GROUP,
} from '@jobdeputy/shared';
import type { APIGatewayProxyEventV2WithJWTAuthorizer, Context } from 'aws-lambda';
import { z } from 'zod';
import { deleteFixture, type FixtureJob, writeFixture } from './test-catalog-fixture.js';
import { type PublishCheckDeps, publishCheck } from './test-catalog-publish.js';
import { type StorageWalkDeps, storageWalk } from './test-catalog-storage.js';

const logger = createLogger('api-test-catalog-plan');

/** Which setting the planner runs under, and which board it finds. */
const body = z.union([
  z.strictObject({ case: z.enum(['on', 'off', 'paused', 'closing', 'storage']) }),
  // #373: a visit of the fake board, end to end: `start` makes the board with its first list and
  // queues its first visit; `change` changes its list and queues the next; `check` reads it back;
  // `remove` deletes it.
  z.strictObject({
    case: z.literal('visit'),
    step: z.enum(['start', 'change', 'check', 'remove']),
    // A test board's key as `start` makes it: a UUID after the prefix.
    boardKey: z
      .string()
      .regex(new RegExp(`^${TEST_BOARD_PREFIX}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`))
      .optional(),
  }),
  // #382: the publisher, end to end: `put` writes two jobs of a board of its own, `read`
  // answers which of them the published files hold, `close` and `remove` close them;
  // `damage` and `repair` have the weekly repair build the check's files again.
  z.strictObject({
    case: z.literal('publish'),
    step: z.enum(['put', 'read', 'close', 'remove', 'damage', 'repair']),
    boardKey: z
      .string()
      .regex(new RegExp(`^${TEST_BOARD_PREFIX}[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`))
      .optional(),
  }),
]);

/** #373: the fake board's first list, and its list after the change. */
export const FIXTURE_V1: FixtureJob[] = [
  {
    id: 101,
    title: 'Backend Engineer',
    location: 'Pune, India',
    updatedAt: '2026-12-01T10:00:00Z',
  },
  { id: 102, title: 'Frontend Engineer', location: 'Remote', updatedAt: '2026-12-01T10:00:00Z' },
  { id: 103, title: 'Data Engineer', location: 'London, UK', updatedAt: '2026-12-01T10:00:00Z' },
];
/** 101 the same, 102 changed, 103 gone (closed), 104 new. */
export const FIXTURE_V2: FixtureJob[] = [
  FIXTURE_V1[0] as FixtureJob,
  {
    id: 102,
    title: 'Senior Frontend Engineer',
    location: 'Remote',
    updatedAt: '2026-12-02T10:00:00Z',
  },
  {
    id: 104,
    title: 'Platform Engineer',
    location: 'Pune, India',
    updatedAt: '2026-12-02T10:00:00Z',
  },
];

export interface TestCatalogPlanDeps {
  /** The stage this function runs in. It exists only on dev; anything else refuses. */
  stage: string;
  boards: Pick<
    CatalogBoardRepository,
    | 'putTestBoard'
    | 'deleteTestBoard'
    | 'getBoard'
    | 'requestVisit'
    | 'releaseVisit'
    | 'plannerBoard'
  >;
  /**
   * #373, the `visit` case: the fake board, its list in the bucket and the jobs its visits
   * write. Only on stacks with no real boards (personal and PR stacks); absent on the shared one.
   */
  fixture?: {
    /** The stack's test site, whose host the fixture adapter calls. */
    site: URL;
    write: (slug: string, jobs: FixtureJob[]) => Promise<void>;
    remove: (slug: string) => Promise<void>;
    jobs: (boardKey: string) => Promise<CatalogJob[]>;
  };
  /** #372, the `storage` case: the visit worker's writes, on the stack's tables and bucket. */
  storage?: Omit<StorageWalkDeps, 'boards'>;
  /** #382, the `publish` case: only where the publisher publishes test boards (as `fixture`). */
  publish?: PublishCheckDeps;
}

const ON = catalogSwitches.parse({ enabled: true, adapters: { greenhouse: { enabled: true } } });

/**
 * #371: POST /test/catalog-plan proves the planner's rules and its conditional write against
 * the real table, with no schedule and no change to the stack's own switches. It makes a board
 * of its own (`greenhouse:jd-test-…`, its own lane), runs two planner passes over it with the
 * catalog on, off or paused, reads back its visit, and removes it. The Pipe skips these
 * boards, so no message reaches the visit queue. Dev only, for the test-users group only.
 *
 * The `pipe` case proves the stream → Pipe → queue → visit worker path (#372): its board is one
 * the Pipe passes, and the route waits until the worker has taken the visit and ended it, then
 * returns the board's visit. The worker never makes a request for a test board, whatever the
 * stack's switches say: it reads the message as the Pipe wrote it, checks it arrived in the
 * board's lane, takes the visit, and ends it for the next wave.
 *
 * #372: the `storage` case proves the visit worker's writes on the real tables and bucket
 * (`test-catalog-storage.ts`).
 */
export async function route(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  deps: TestCatalogPlanDeps,
): Promise<HttpResponse> {
  const requestId = event.requestContext.requestId;
  if (deps.stage !== 'dev') return problem(404, 'Not found', { requestId });
  // As every route: a token with no caller (or the monitor's) is refused first.
  if (!callerFromEvent(event)) return problem(401, 'Unauthorized', { requestId });
  const groups = groupsFromClaim(event.requestContext.authorizer?.jwt?.claims?.['cognito:groups']);
  if (!groups.includes(TEST_USERS_GROUP)) {
    return problem(403, 'Forbidden', { code: 'not-a-test-account', requestId });
  }
  let parsed: z.infer<typeof body>;
  try {
    parsed = body.parse(parseJsonBody(event.body, event.isBase64Encoded));
  } catch {
    return problem(400, 'Bad request', {
      detail:
        'Send {"case": "on" | "off" | "paused" | "closing" | "storage"}, or {"case": "visit", "step": "start" | "change" | "check" | "remove", "boardKey"?}.',
      requestId,
    });
  }
  if (parsed.case === 'storage') {
    if (!deps.storage) {
      return problem(409, 'Conflict', {
        code: 'no-storage-check',
        detail: 'This function has no access to the catalog’s jobs table and bucket.',
        requestId,
      });
    }
    const walk = await storageWalk({ ...deps.storage, boards: deps.boards });
    logger.info('Test storage walk', { ...walk.keys, ended: walk.ended });
    return json(200, walk);
  }
  if (parsed.case === 'publish') {
    if (!deps.publish) {
      return problem(409, 'Conflict', {
        code: 'no-publish-check',
        detail: 'This stack does not publish test boards.',
        requestId,
      });
    }
    if (parsed.step !== 'put' && parsed.boardKey === undefined) {
      return problem(400, 'Bad request', {
        code: 'invalid-body',
        detail: 'Send the boardKey that `put` answered.',
        requestId,
      });
    }
    return json(200, await publishCheck(parsed, deps.publish));
  }
  if (parsed.case === 'visit' && parsed.step !== 'start' && parsed.boardKey === undefined) {
    return problem(400, 'Bad request', {
      code: 'invalid-body',
      detail: 'Send the boardKey that `start` answered.',
      requestId,
    });
  }
  if (parsed.case === 'visit') {
    if (!deps.fixture) {
      return problem(409, 'Conflict', {
        code: 'no-visit-check',
        detail: 'This stack does not visit the fake board: its worker’s visits are real ones.',
        requestId,
      });
    }
    return json(200, await fixtureVisit(parsed, deps.fixture, deps.boards));
  }
  const boardKey = `${TEST_BOARD_PREFIX}${randomUUID()}`;
  const closing = parsed.case === 'closing';
  await deps.boards.putTestBoard(boardKey, {
    status: closing ? 'opted_out' : 'ok',
    counts: { open: 1, detailsWanted: 0 },
  });
  try {
    const passes = [];
    for (let i = 0; i < 2; i++) {
      const result = await planVisits<ScannedBoard>({
        // `paused`: the catalog on, the cost mode paused. `closing`: the catalog off, and the
        // opted-out board's closing visit is queued anyway.
        switches: async () =>
          parsed.case === 'off' || parsed.case === 'closing' ? CATALOG_OFF : ON,
        costMode: async () => (parsed.case === 'paused' ? 'paused' : 'normal'),
        // Its own board, read with the scheduled planner's own projection.
        scan: async () => {
          const board = await deps.boards.plannerBoard(boardKey);
          return { boards: board ? [board] : [], tripped: new Set<string>() };
        },
        requestVisit: (key, request) => deps.boards.requestVisit(key, request),
        releaseVisit: (key, seen) => deps.boards.releaseVisit(key, seen),
        now: () => new Date(),
        // Its boards are `discoveredBy: test`, which the scheduled planner never queues.
        testBoards: true,
      });
      passes.push(result.queued);
    }
    const visit: BoardVisit | undefined = (await deps.boards.getBoard(boardKey))?.visit;
    logger.info('Test planner passes', { boardKey, case: parsed.case, passes });
    const answer = {
      passes,
      visit: visit && { state: visit.state, seq: visit.seq, reason: visit.reason ?? null },
    };
    return json(200, answer);
  } finally {
    // A failed delete never hides the answer; the real planner skips test boards anyway.
    await deps.boards.deleteTestBoard(boardKey).catch((error: unknown) => {
      logger.error('Could not remove a test board', { boardKey, error: error as Error });
    });
  }
}

/**
 * #373: one step of the fake board's end-to-end test. The visit Pipe passes the board (it is
 * `seed`), the visit worker reads it through the fixture adapter on this stack's test site, and
 * `check` reads back what the visit wrote: the board's visit and status, and its jobs.
 */
async function fixtureVisit(
  input: { step: 'start' | 'change' | 'check' | 'remove'; boardKey?: string | undefined },
  fixture: NonNullable<TestCatalogPlanDeps['fixture']>,
  boards: TestCatalogPlanDeps['boards'],
): Promise<Record<string, unknown>> {
  const boardKey = input.step === 'start' ? `${TEST_BOARD_PREFIX}${randomUUID()}` : input.boardKey;
  if (boardKey === undefined) throw new RangeError('This step needs the boardKey');
  const slug = boardKey.slice('greenhouse:'.length);
  const queue = async (key: string, step: string, seen?: BoardVisit) => {
    const visit = seen ?? (await boards.getBoard(key))?.visit;
    if (visit === undefined) return { boardKey: key, board: null };
    const queued = await boards.requestVisit(key, { reason: 'schedule', seen: visit });
    logger.info('Test fixture visit queued', { boardKey: key, step, seq: queued?.seq });
    return { boardKey: key, seq: queued?.seq ?? null };
  };
  if (input.step === 'remove') {
    // Its jobs stay (the stack's own, no one's to read); the board and its list go.
    const [board, list] = await Promise.allSettled([
      boards.deleteTestBoard(boardKey),
      fixture.remove(slug),
    ]);
    if (board.status === 'rejected') throw board.reason;
    if (list.status === 'rejected') throw list.reason;
    return { boardKey, removed: true };
  }
  if (input.step === 'start') {
    await fixture.write(slug, FIXTURE_V1);
    try {
      await boards.putTestBoard(
        boardKey,
        { status: 'new', counts: { open: 0, detailsWanted: 0 } },
        { piped: true, lane: fixture.site.host.toLowerCase() },
      );
      return await queue(boardKey, input.step);
    } catch (error) {
      // The caller never learns this board's key: nothing else would remove it or its list.
      await boards.deleteTestBoard(boardKey).catch(() => {});
      await fixture.remove(slug).catch(() => {});
      throw error;
    }
  }
  const board = await boards.getBoard(boardKey);
  if (board === undefined) return { boardKey, board: null };
  if (input.step === 'change') {
    // Only between visits: a change while one runs would take its visit from the worker.
    if (board.visit.state !== 'idle') return { boardKey, busy: board.visit.state };
    await fixture.write(slug, FIXTURE_V2);
    const queued = await queue(boardKey, input.step, board.visit);
    // Another change, or the worker, got there first: the list stays as the board last saw it.
    if (queued.seq === null) await fixture.write(slug, FIXTURE_V1);
    return queued;
  }
  const jobs = await fixture.jobs(boardKey);
  return {
    boardKey,
    board: {
      status: board.status,
      visit: {
        state: board.visit.state,
        seq: board.visit.seq,
        endedAt: board.visit.endedAt ?? null,
      },
      lastCompleteAt: board.lastCompleteAt ?? null,
      // Why a visit ended without a complete read (a 429 is `not_now`, the lane waits).
      lastError: board.lastError ?? null,
      counts: board.counts,
    },
    jobs: jobs
      .map((j) => ({
        externalId: j.externalId,
        title: j.title,
        closed: j.closedAt !== undefined,
      }))
      .sort((a, b) => String(a.externalId).localeCompare(String(b.externalId))),
  };
}

/**
 * #382: starts the stack's repair function and returns at once (a run reads the whole table,
 * which on a personal stack with real boards outlasts this route). Only the test country's
 * files are the test's to wait for.
 */
async function invokeRepair(functionName: string): Promise<void> {
  lambdaClient ??= new LambdaClient({});
  await lambdaClient.send(
    new InvokeCommand({
      FunctionName: functionName,
      InvocationType: 'Event',
      // `handOver`: the run stops when it comes to the files and starts its own second
      // leg, which repairs them, so the function's right to start itself is proven here.
      Payload: Buffer.from(
        JSON.stringify({ from: `${TEST_COUNTRY}/unclassified`, handOver: true }),
      ),
    }),
  );
}

let lambdaClient: LambdaClient | undefined;
let deps: TestCatalogPlanDeps | undefined;
let s3Client: S3Client | undefined;
const s3 = () => {
  s3Client ??= new S3Client({});
  return s3Client;
};

export async function handler(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
  context: Context,
): Promise<HttpResponse> {
  logger.addContext(context);
  setRequestKeys({ apiRequestId: event.requestContext.requestId });
  try {
    const {
      STAGE,
      CATALOG_BOARDS_TABLE_NAME,
      CATALOG_VISIT_CHECK,
      TEST_SITE_URL,
      CATALOG_JOBS_TABLE_NAME,
      DOCUMENTS_BUCKET_NAME,
      CATALOG_REPAIR_FUNCTION_NAME,
    } = process.env;
    if (!STAGE || !CATALOG_BOARDS_TABLE_NAME) {
      throw new Error('STAGE and CATALOG_BOARDS_TABLE_NAME must be set');
    }
    deps ??= {
      stage: STAGE,
      boards: new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME),
      ...(CATALOG_VISIT_CHECK && TEST_SITE_URL && CATALOG_JOBS_TABLE_NAME && DOCUMENTS_BUCKET_NAME
        ? {
            fixture: {
              site: new URL(TEST_SITE_URL),
              write: (slug: string, jobs: FixtureJob[]) =>
                writeFixture(s3(), DOCUMENTS_BUCKET_NAME, slug, jobs),
              remove: (slug: string) => deleteFixture(s3(), DOCUMENTS_BUCKET_NAME, slug),
              jobs: (boardKey: string) =>
                new CatalogJobRepository(documentClient(), CATALOG_JOBS_TABLE_NAME).boardJobs(
                  boardKey,
                ),
            },
          }
        : {}),
      ...(CATALOG_VISIT_CHECK &&
      CATALOG_JOBS_TABLE_NAME &&
      DOCUMENTS_BUCKET_NAME &&
      CATALOG_REPAIR_FUNCTION_NAME
        ? {
            publish: {
              jobs: new CatalogJobRepository(documentClient(), CATALOG_JOBS_TABLE_NAME),
              store: new CatalogSnapshotStore(s3(), DOCUMENTS_BUCKET_NAME),
              repair: () => invokeRepair(CATALOG_REPAIR_FUNCTION_NAME),
              now: () => new Date(),
            },
          }
        : {}),
      ...(CATALOG_JOBS_TABLE_NAME && DOCUMENTS_BUCKET_NAME
        ? {
            storage: {
              visits: new CatalogVisitStore(documentClient(), CATALOG_BOARDS_TABLE_NAME),
              jobs: new CatalogJobRepository(documentClient(), CATALOG_JOBS_TABLE_NAME),
              files: new CatalogVisitFiles(new S3Client({}), DOCUMENTS_BUCKET_NAME),
            },
          }
        : {}),
    };
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
