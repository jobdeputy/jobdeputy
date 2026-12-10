import type { BoardVisit, CatalogBoard } from '@jobdeputy/db';
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import {
  FIXTURE_V1,
  FIXTURE_V2,
  route,
  type TestCatalogPlanDeps,
} from '../src/test-catalog-plan.js';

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
          options?: { piped?: boolean; lane?: string },
        ) => {
          boards.set(boardKey, {
            boardKey,
            adapter: 'greenhouse',
            lane: options?.lane ?? 'x.example.test',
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

describe('POST /test/catalog-plan, the visit case (#373)', () => {
  const SITE = new URL('https://site.example.test/');
  const fixture = () => ({
    site: SITE,
    write: vi.fn(async (_slug: string, _jobs: unknown) => {}),
    remove: vi.fn(async (_slug: string) => {}),
    jobs: vi.fn(async (_boardKey: string) => [
      { externalId: '102', title: 'Frontend Engineer' },
      { externalId: '101', title: 'Backend Engineer', closedAt: 'x' },
    ]),
  });
  const visit = (step: string, boardKey?: string) =>
    event(TEST, { case: 'visit', step, ...(boardKey ? { boardKey } : {}) });

  it('makes a board the Pipe passes, in the test site’s lane, with its first list, and queues it', async () => {
    const { d } = deps();
    const f = fixture();
    const res = await route(visit('start'), { ...d, fixture: f } as unknown as TestCatalogPlanDeps);
    const body = JSON.parse(res.body as string);
    expect(res.statusCode).toBe(200);
    expect(body.seq).toBe(1);
    expect(body.boardKey).toMatch(/^greenhouse:jd-test-/);
    expect(f.write).toHaveBeenCalledWith(body.boardKey.slice('greenhouse:'.length), FIXTURE_V1);
    expect(d.boards.putTestBoard.mock.calls[0]?.[2]).toEqual({
      piped: true,
      lane: 'site.example.test',
    });
    // Kept for the next steps.
    expect(d.boards.deleteTestBoard).not.toHaveBeenCalled();
  });

  it('changes the list and queues the next visit, reads back, and removes', async () => {
    const { d } = deps();
    const f = fixture();
    const all = { ...d, fixture: f } as unknown as TestCatalogPlanDeps;
    const { boardKey } = JSON.parse((await route(visit('start'), all)).body as string);
    // Not while the first visit is queued or running: its list stays as it is.
    const busy = JSON.parse((await route(visit('change', boardKey), all)).body as string);
    expect(busy).toEqual({ boardKey, busy: 'queued' });
    expect(f.write).toHaveBeenCalledTimes(1);
    // The worker ended the first visit.
    const board = await d.boards.getBoard(boardKey);
    if (board) board.visit = { state: 'idle', seq: 1, endedAt: 'then' } as BoardVisit;
    const changed = JSON.parse((await route(visit('change', boardKey), all)).body as string);
    expect(changed.seq).toBe(2);
    expect(f.write).toHaveBeenLastCalledWith(boardKey.slice('greenhouse:'.length), FIXTURE_V2);
    const checked = JSON.parse((await route(visit('check', boardKey), all)).body as string);
    expect(checked.board.visit).toMatchObject({ state: 'queued', seq: 2 });
    expect(checked.jobs).toEqual([
      { externalId: '101', title: 'Backend Engineer', closed: true },
      { externalId: '102', title: 'Frontend Engineer', closed: false },
    ]);
    await route(visit('remove', boardKey), all);
    expect(d.boards.deleteTestBoard).toHaveBeenCalledWith(boardKey);
    expect(f.remove).toHaveBeenCalledWith(boardKey.slice('greenhouse:'.length));
  });

  it('refuses where the worker’s visits are real ones, and a board that is not a test one', async () => {
    const { d } = deps();
    expect((await route(visit('start'), d)).statusCode).toBe(409);
    expect(d.boards.putTestBoard).not.toHaveBeenCalled();
    const all = { ...d, fixture: fixture() } as unknown as TestCatalogPlanDeps;
    expect((await route(visit('check', 'greenhouse:acme'), all)).statusCode).toBe(400);
    expect((await route(visit('check'), all)).statusCode).toBe(400);
    expect((await route(visit('change', 'greenhouse:jd-test-x'), all)).statusCode).toBe(400);
  });
});
