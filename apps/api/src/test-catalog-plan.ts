import { randomUUID } from 'node:crypto';
import { S3Client } from '@aws-sdk/client-s3';
import { planVisits } from '@jobdeputy/catalog';
import {
  type BoardVisit,
  CatalogBoardRepository,
  CatalogJobRepository,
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
import { type StorageWalkDeps, storageWalk } from './test-catalog-storage.js';

const logger = createLogger('api-test-catalog-plan');

/** Which setting the planner runs under, and which board it finds. */
const body = z.strictObject({
  case: z.enum(['on', 'off', 'paused', 'closing', 'pipe', 'storage']),
});

/**
 * How long the `pipe` case waits for the Pipe to deliver and the visit worker to end the visit
 * (a few seconds, more when the worker starts cold). Short enough to answer within the API's
 * 30 seconds; the test asks again while a new Pipe starts.
 */
export const PIPE_WAIT_MS = 15_000;
const PIPE_POLL_MS = 500;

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
   * The `pipe` case: waits while the visit worker takes and ends the board's visit. Only on
   * stacks with no real boards (personal and PR stacks); absent on the shared one.
   */
  pipeCheck?: { sleep: (ms: number) => Promise<void>; now: () => number };
  /** #372, the `storage` case: the visit worker's writes, on the stack's tables and bucket. */
  storage?: Omit<StorageWalkDeps, 'boards'>;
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
      detail: 'Send {"case": "on" | "off" | "paused" | "closing" | "pipe" | "storage"}.',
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
  const piped = parsed.case === 'pipe';
  if (piped && !deps.pipeCheck) {
    return problem(409, 'Conflict', {
      code: 'no-pipe-check',
      detail: 'This stack does not check the visit Pipe: its worker’s visits are real ones.',
      requestId,
    });
  }
  const boardKey = `${TEST_BOARD_PREFIX}${randomUUID()}`;
  const closing = parsed.case === 'closing';
  await deps.boards.putTestBoard(
    boardKey,
    { status: closing ? 'opted_out' : 'ok', counts: { open: 1, detailsWanted: 0 } },
    { piped },
  );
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
    if (!piped) return json(200, answer);
    // The Pipe sends the queued board to the visit queue, and the visit worker ends its visit.
    const check = deps.pipeCheck;
    let ended: Record<string, unknown> | null = null;
    for (const until = (check?.now() ?? 0) + PIPE_WAIT_MS; check && check.now() < until; ) {
      const board = await deps.boards.getBoard(boardKey);
      // The same visit, idle again, and ended by the worker (a board never visited has no
      // `endedAt`).
      if (board?.visit.state === 'idle' && board.visit.endedAt !== undefined) {
        ended = {
          state: board.visit.state,
          seq: board.visit.seq,
          endedAt: board.visit.endedAt,
          status: board.status,
          nextVisitAt: board.nextVisitAt,
        };
        break;
      }
      await check.sleep(PIPE_POLL_MS);
    }
    return json(200, { ...answer, boardKey, visitId: visit?.visitId ?? null, ended });
  } finally {
    // A failed delete never hides the answer; the real planner skips test boards anyway.
    await deps.boards.deleteTestBoard(boardKey).catch((error: unknown) => {
      logger.error('Could not remove a test board', { boardKey, error: error as Error });
    });
  }
}

let deps: TestCatalogPlanDeps | undefined;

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
      CATALOG_PIPE_CHECK,
      CATALOG_JOBS_TABLE_NAME,
      DOCUMENTS_BUCKET_NAME,
    } = process.env;
    if (!STAGE || !CATALOG_BOARDS_TABLE_NAME) {
      throw new Error('STAGE and CATALOG_BOARDS_TABLE_NAME must be set');
    }
    deps ??= {
      stage: STAGE,
      boards: new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME),
      ...(CATALOG_PIPE_CHECK
        ? {
            pipeCheck: {
              sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
              now: Date.now,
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
