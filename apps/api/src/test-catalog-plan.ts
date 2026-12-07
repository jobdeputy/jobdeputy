import { randomUUID } from 'node:crypto';
import { planVisits } from '@jobdeputy/catalog';
import {
  type BoardVisit,
  type CatalogBoard,
  CatalogBoardRepository,
  documentClient,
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

const logger = createLogger('api-test-catalog-plan');

/** Which setting the planner runs under, and which board it finds. */
const body = z.strictObject({ case: z.enum(['on', 'off', 'paused', 'closing']) });

export interface TestCatalogPlanDeps {
  /** The stage this function runs in. It exists only on dev; anything else refuses. */
  stage: string;
  boards: Pick<
    CatalogBoardRepository,
    'putTestBoard' | 'deleteTestBoard' | 'getBoard' | 'requestVisit' | 'scanBoards'
  >;
}

const ON = catalogSwitches.parse({ enabled: true, adapters: { greenhouse: { enabled: true } } });

/**
 * #371: POST /test/catalog-plan proves the planner's rules and its conditional write against
 * the real table, with no schedule and no change to the stack's own switches. It makes a board
 * of its own (`greenhouse:jd-test-…`, its own lane), runs two planner passes over it with the
 * catalog on, off or paused, reads back its visit, and removes it. A pass that queues the board
 * sends a real message to the visit queue (no worker reads it until #372; the worker will find
 * no board and drop it). Dev only, for the test-users group only.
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
      detail: 'Send {"case": "on" | "off" | "paused" | "closing"}.',
      requestId,
    });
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
      const result = await planVisits<CatalogBoard>({
        // `paused`: the catalog on, the cost mode paused. `closing`: the catalog off, and the
        // opted-out board's closing visit is queued anyway.
        switches: async () => (parsed.case === 'on' || parsed.case === 'paused' ? ON : CATALOG_OFF),
        costMode: async () => (parsed.case === 'paused' ? 'paused' : 'normal'),
        scan: async () => {
          const board = await deps.boards.getBoard(boardKey);
          return { boards: board ? [board] : [], tripped: new Set<string>() };
        },
        requestVisit: (key, request) => deps.boards.requestVisit(key, request),
        now: () => new Date(),
      });
      passes.push(result.queued);
    }
    const visit: BoardVisit | undefined = (await deps.boards.getBoard(boardKey))?.visit;
    // The scheduled planner's own read (its projection) against the real table; it skips test
    // boards, so only whether it works is reported.
    const scan = await deps.boards.scanBoards();
    logger.info('Test planner passes', { boardKey, case: parsed.case, passes });
    return json(200, {
      passes,
      scanned: {
        boards: scan.boards.length,
        ownBoardSkipped: !scan.boards.some((b) => b.boardKey === boardKey),
      },
      visit: visit && { state: visit.state, seq: visit.seq, reason: visit.reason ?? null },
    });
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
    const { STAGE, CATALOG_BOARDS_TABLE_NAME } = process.env;
    if (!STAGE || !CATALOG_BOARDS_TABLE_NAME) {
      throw new Error('STAGE and CATALOG_BOARDS_TABLE_NAME must be set');
    }
    deps ??= {
      stage: STAGE,
      boards: new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME),
    };
    return await route(event, deps);
  } catch (error) {
    logger.error('Unhandled error', { error: error as Error });
    return problem(500, 'Internal error', { requestId: event.requestContext.requestId });
  }
}
