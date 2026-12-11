import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { route, type TestCatalogPlanDeps } from '../src/test-catalog-plan.js';
import { type StorageWalkDeps, storageWalk } from '../src/test-catalog-storage.js';

const VISIT = '3f2b8c1e-0d4a-4b7e-9a51-6c2d8e9f0a1b';

/** Stores that accept everything: the walk's order and its clean-up are what is tested here. */
function stores() {
  const counts = { hour: 'h', visits: 1, formatFailures: 0, failedBoards: 0, tripped: false };
  const d = {
    boards: {
      putTestBoard: vi.fn(async () => {}),
      deleteTestBoard: vi.fn(async () => {}),
      getBoard: vi.fn(async () => undefined),
      requestVisit: vi.fn(async (_key: string, request: { seen: { seq: number } }) => ({
        state: 'queued' as const,
        seq: request.seen.seq + 1,
        visitId: VISIT,
      })),
    },
    visits: {
      takeVisit: vi.fn(async () => true),
      continueVisit: vi.fn(async (_key: string, own: { visitId: string; seq: number }) => ({
        visitId: own.visitId,
        seq: own.seq + 1,
      })),
      endVisit: vi.fn(async () => 'ended' as const),
      lane: vi.fn(async () => undefined),
      claimRequest: vi.fn(async () => true),
      noteTimeout: vi.fn(async () => {}),
      clearTimeout: vi.fn(async () => {}),
      backOff: vi.fn(async () => {}),
      countVisit: vi.fn(async () => counts),
      tripAdapter: vi.fn(async () => true),
      adapterTripped: vi.fn(async () => false),
      clearAdapter: vi.fn(async () => {}),
      expireTestAdapter: vi.fn(async () => {}),
    },
    jobs: {
      saveJob: vi.fn(async () => 'written' as const),
      openJobs: vi.fn(async () => []),
      boardJobs: vi.fn(async () => []),
    },
    files: {
      savePlace: vi.fn(async () => {}),
      readPlace: vi.fn(async () => undefined),
      deletePlace: vi.fn(async () => {}),
      savePending: vi.fn(async () => {}),
      readPending: vi.fn(async () => undefined),
      deletePending: vi.fn(async () => {}),
    },
  };
  return { d, deps: d as unknown as StorageWalkDeps };
}

const event = (body: unknown) =>
  ({
    body: JSON.stringify(body),
    requestContext: {
      requestId: 'req-1',
      authorizer: {
        jwt: { claims: { sub: 'u-1', username: 'u-1', 'cognito:groups': '[integration-tests]' } },
      },
    },
  }) as unknown as APIGatewayProxyEventV2WithJWTAuthorizer;

describe('POST /test/catalog-plan, the storage case (#372)', () => {
  it('walks the worker’s writes on items of its own, and leaves none behind', async () => {
    const { d, deps } = stores();
    const { boards: _, ...storage } = deps;
    const res = await route(event({ case: 'storage' }), {
      stage: 'dev',
      boards: deps.boards,
      storage,
    } as unknown as TestCatalogPlanDeps);
    expect(res.statusCode).toBe(200);
    const made = d.boards.putTestBoard.mock.calls.map((call) => (call as unknown[])[0]);
    expect(made).toHaveLength(2);
    for (const key of made) expect(key).toMatch(/^greenhouse:jd-test-[0-9a-f-]{36}$/);
    expect(d.boards.deleteTestBoard.mock.calls.map((call) => (call as unknown[])[0])).toEqual(made);
    // Its own lane and adapter, which the function's role is limited to.
    const lanes = d.visits.claimRequest.mock.calls.map((call) => (call as unknown[])[0]);
    for (const lane of lanes) expect(lane).toMatch(/^jd-test-[0-9a-f-]{36}\.example\.test$/);
    const adapter = (d.visits.countVisit.mock.calls[0] as unknown[])[0];
    expect(adapter).toMatch(/^jd-test-[0-9a-f-]{36}$/);
    expect(d.visits.clearAdapter).toHaveBeenCalledWith(adapter);
    // A time to live before anything is counted, in case the run dies before it clears it.
    expect(d.visits.expireTestAdapter).toHaveBeenCalledWith(adapter, 3600);
    expect(d.visits.expireTestAdapter.mock.invocationCallOrder[0]).toBeLessThan(
      d.visits.countVisit.mock.invocationCallOrder[0] ?? 0,
    );
    expect(d.files.deletePlace).toHaveBeenCalledWith(made[0], VISIT);
    expect(d.files.deletePending).toHaveBeenCalledWith(made[0]);
    // Its job is only ever written closed, with a time to live: nothing of it can stay.
    const saved = d.jobs.saveJob.mock.calls.map(
      (call) => (call as unknown[])[0] as { ttl?: number; closedAt?: string; boardKey: string },
    );
    expect(saved.length).toBeGreaterThan(0);
    for (const job of saved) {
      expect(job.boardKey).toBe(made[0]);
      expect(job.closedAt).toBeDefined();
      expect(job.ttl).toBeGreaterThan(Date.now() / 1000);
      expect(job.ttl).toBeLessThan(Date.now() / 1000 + 2 * 60 * 60);
    }
  });

  it('removes its boards, its adapter item and its files when a step fails', async () => {
    for (const fail of ['countVisit', 'savePending', 'saveJob'] as const) {
      const { d, deps } = stores();
      const failing = new Error(`${fail} failed`);
      if (fail === 'countVisit') d.visits.countVisit.mockRejectedValue(failing);
      if (fail === 'savePending') d.files.savePending.mockRejectedValue(failing);
      if (fail === 'saveJob') d.jobs.saveJob.mockRejectedValue(failing);
      await expect(storageWalk(deps), fail).rejects.toThrow(`${fail} failed`);
      expect(d.boards.deleteTestBoard, fail).toHaveBeenCalledTimes(2);
      if (fail === 'countVisit') expect(d.visits.clearAdapter).toHaveBeenCalledTimes(1);
      if (fail === 'savePending') {
        expect(d.files.deletePlace).toHaveBeenCalledTimes(1);
        expect(d.files.deletePending).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('refuses where it has no access to the jobs table and the bucket, before writing', async () => {
    const { d, deps } = stores();
    const res = await route(event({ case: 'storage' }), {
      stage: 'dev',
      boards: deps.boards,
    } as unknown as TestCatalogPlanDeps);
    expect(res.statusCode).toBe(409);
    expect(d.boards.putTestBoard).not.toHaveBeenCalled();
  });
});
