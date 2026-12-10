import type { BoardVisit, CatalogBoard } from '@jobdeputy/db';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { PIPE_WAIT_MS, route, type TestCatalogPlanDeps } from '../src/test-catalog-plan.js';

function event(groups: string | undefined, body?: unknown) {
  return {
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: {
      requestId: 'req-1',
      authorizer: {
        jwt: {
          claims: { sub: 'u-1', username: 'u-1', ...(groups ? { 'cognito:groups': groups } : {}) },
        },
      },
    },
  } as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;
}
const TEST = '[integration-tests]';

/** An in-memory board, with the real write's rule: the same state and seq, or nothing. */
function deps(stage = 'dev') {
  const boards = new Map<string, CatalogBoard>();
  const d = {
    stage,
    boards: {
      putTestBoard: vi.fn(
        async (
          boardKey: string,
          over: Pick<CatalogBoard, 'status' | 'counts'>,
          options?: { piped?: boolean },
        ) => {
          boards.set(boardKey, {
            boardKey,
            adapter: 'greenhouse',
            lane: 'x.example.test',
            // As the real write.
            discoveredBy: options?.piped ? 'seed' : 'test',
            visit: { state: 'idle', seq: 0 },
            nextVisitAt: new Date(0).toISOString(),
            ...over,
          } as CatalogBoard);
        },
      ),
      deleteTestBoard: vi.fn(async (boardKey: string) => {
        boards.delete(boardKey);
      }),
      getBoard: vi.fn(async (boardKey: string) => boards.get(boardKey)),
      plannerBoard: vi.fn(async (boardKey: string) => boards.get(boardKey)),
      releaseVisit: vi.fn(async () => undefined),
      requestVisit: vi.fn(
        async (boardKey: string, request: { reason: string; seen: BoardVisit }) => {
          const board = boards.get(boardKey);
          if (
            !board ||
            board.visit.state !== request.seen.state ||
            board.visit.seq !== request.seen.seq
          ) {
            return undefined;
          }
          board.visit = {
            state: 'queued',
            seq: board.visit.seq + 1,
            reason: request.reason as NonNullable<BoardVisit['reason']>,
            // As the real write: without it the visit would read as lost.
            queuedAt: new Date().toISOString(),
          };
          return board.visit;
        },
      ),
    },
  };
  return { d: d as unknown as TestCatalogPlanDeps & typeof d, boards };
}

describe('POST /test/catalog-plan (#371)', () => {
  it('queues its own due board once with the catalog on, then removes it', async () => {
    const { d, boards } = deps();
    const res = await route(event(TEST, { case: 'on' }), d);
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(String(res.body))).toEqual({
      passes: [
        { schedule: 1, details: 0, close: 0 },
        { schedule: 0, details: 0, close: 0 },
      ],
      visit: { state: 'queued', seq: 1, reason: 'schedule' },
    });
    const key = d.boards.putTestBoard.mock.calls[0]?.[0];
    expect(key).toMatch(/^greenhouse:jd-test-[0-9a-f-]{36}$/);
    expect(d.boards.deleteTestBoard).toHaveBeenCalledWith(key);
    expect(boards.size).toBe(0);
  });

  it('queues nothing off or paused, and the closing visit even when off', async () => {
    for (const [c, visit] of [
      ['off', { state: 'idle', seq: 0, reason: null }],
      ['paused', { state: 'idle', seq: 0, reason: null }],
      ['closing', { state: 'queued', seq: 1, reason: 'close' }],
    ] as const) {
      const { d } = deps();
      const res = await route(event(TEST, { case: c }), d);
      expect(JSON.parse(String(res.body)).visit, c).toEqual(visit);
    }
  });

  it('refuses outside dev, outside the test group, and a bad body, before writing anything', async () => {
    for (const [d, e, status] of [
      [deps('prod').d, event(TEST, { case: 'on' }), 404],
      [deps().d, event(undefined, { case: 'on' }), 403],
      [deps().d, event('[premium]', { case: 'on' }), 403],
      [deps().d, event(TEST, { case: 'everything' }), 400],
      [deps().d, event(TEST), 400],
    ] as const) {
      const res = await route(e, d);
      expect(res.statusCode).toBe(status);
      expect(d.boards.putTestBoard).not.toHaveBeenCalled();
    }
  });

  it('removes its board even when a pass fails', async () => {
    const { d, boards } = deps();
    d.boards.requestVisit.mockRejectedValue(new Error('throttled'));
    await expect(route(event(TEST, { case: 'on' }), d)).rejects.toThrow(
      'Could not write 1 of 1 visits',
    );
    expect(boards.size).toBe(0);
  });
});

describe('POST /test/catalog-plan, its clean-up (#371 review)', () => {
  it('still answers when removing its board fails', async () => {
    const { d } = deps();
    d.boards.deleteTestBoard.mockRejectedValue(new Error('throttled'));
    const res = await route(event(TEST, { case: 'off' }), d);
    expect(res.statusCode).toBe(200);
  });
});

describe('POST /test/catalog-plan, the caller and the body (#371 review)', () => {
  it('refuses a token with no caller, and reads a base64 body', async () => {
    const { d } = deps();
    const noCaller = {
      body: JSON.stringify({ case: 'off' }),
      requestContext: {
        requestId: 'r',
        authorizer: { jwt: { claims: { 'cognito:groups': TEST } } },
      },
    } as unknown as Parameters<typeof route>[0];
    expect((await route(noCaller, d)).statusCode).toBe(401);
    const encoded = {
      ...event(TEST),
      body: Buffer.from(JSON.stringify({ case: 'off' })).toString('base64'),
      isBase64Encoded: true,
    } as unknown as Parameters<typeof route>[0];
    expect((await route(encoded, d)).statusCode).toBe(200);
  });
});

describe('POST /test/catalog-plan, the pipe case (#371 review, #372)', () => {
  /** A clock the route's waits move. */
  const pipeCheck = (onSleep: () => void = () => {}) => {
    let at = 0;
    return {
      now: () => at,
      sleep: vi.fn(async (ms: number) => {
        at += ms;
        onSleep();
      }),
    };
  };

  it('makes a board the Pipe passes and waits for the visit worker to end its visit', async () => {
    const { d, boards } = deps();
    // The worker ends the visit while the route waits a second time.
    let waits = 0;
    const check = pipeCheck(() => {
      waits += 1;
      if (waits < 2) return;
      for (const board of boards.values()) {
        board.visit = { state: 'idle', seq: board.visit.seq, endedAt: '2026-12-08T04:30:00.000Z' };
        board.nextVisitAt = '2026-12-08T07:00:00.000Z';
      }
    });
    const res = await route(event(TEST, { case: 'pipe' }), { ...d, pipeCheck: check });
    expect(res.statusCode).toBe(200);
    const key = d.boards.putTestBoard.mock.calls[0]?.[0];
    expect(d.boards.putTestBoard.mock.calls[0]?.[2]).toEqual({ piped: true });
    expect(check.sleep).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(res.body))).toMatchObject({
      passes: [{ schedule: 1 }, { schedule: 0 }],
      visit: { state: 'queued', seq: 1 },
      boardKey: key,
      ended: {
        state: 'idle',
        seq: 1,
        endedAt: '2026-12-08T04:30:00.000Z',
        nextVisitAt: '2026-12-08T07:00:00.000Z',
      },
    });
    expect(boards.size).toBe(0);
  });

  it('answers that no visit ended when the worker did not get to it in time', async () => {
    const { d, boards } = deps();
    const check = pipeCheck();
    const res = await route(event(TEST, { case: 'pipe' }), { ...d, pipeCheck: check });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(String(res.body))).toMatchObject({ visit: { state: 'queued' }, ended: null });
    // It waited its whole time, and still removed its board.
    expect(check.sleep).toHaveBeenCalledTimes(PIPE_WAIT_MS / 500);
    expect(boards.size).toBe(0);
  });

  it('refuses where the worker’s visits are real ones, before writing anything', async () => {
    const { d } = deps();
    const res = await route(event(TEST, { case: 'pipe' }), d);
    expect(res.statusCode).toBe(409);
    expect(d.boards.putTestBoard).not.toHaveBeenCalled();
  });

  it('never marks the other cases’ boards for the Pipe', async () => {
    const { d } = deps();
    await route(event(TEST, { case: 'on' }), d);
    expect(d.boards.putTestBoard.mock.calls[0]?.[2]).toEqual({ piped: false });
  });
});
