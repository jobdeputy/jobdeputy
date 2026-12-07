import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackOutputs } from './stack.js';

/**
 * #371, deployed: the planner's code and its conditional write against the stack's real
 * `catalog-boards` table, through the dev-only POST /test/catalog-plan. It makes a due board of
 * its own, runs two planner passes, reads back the visit and removes the board; the stack's own
 * switches are never changed, and no stack but the shared ones has a schedule.
 */
let api: string;
let caller: FixedAccount;

beforeAll(async () => {
  api = (await stackOutputs()).ApiUrl ?? '';
  caller = account('spare');
}, 60_000);

const plan = async (c: 'on' | 'off' | 'paused' | 'closing') => {
  const res = await callApi(api, 'POST', 'test/catalog-plan', caller.accessToken, { case: c });
  expect(res.status).toBe(200);
  return res.body as {
    passes: { schedule: number; details: number; close: number }[];
    scanned: { boards: number; ownBoardSkipped: boolean };
    visit: { state: string; seq: number; reason: string | null };
  };
};
const NONE = { schedule: 0, details: 0, close: 0 };

describe('the catalog planner (deployed, #371)', () => {
  it('queues a due board exactly once', async () => {
    const result = await plan('on');
    expect(result.passes).toEqual([{ ...NONE, schedule: 1 }, NONE]);
    expect(result.visit).toEqual({ state: 'queued', seq: 1, reason: 'schedule' });
    // The scheduled planner's own scan works on the real table, and skips the test's board.
    expect(result.scanned.ownBoardSkipped).toBe(true);
  });

  it('queues nothing when the catalog is off or the cost mode is paused', async () => {
    for (const c of ['off', 'paused'] as const) {
      const result = await plan(c);
      expect(result.passes, c).toEqual([NONE, NONE]);
      expect(result.visit, c).toEqual({ state: 'idle', seq: 0, reason: null });
    }
  });

  it("still queues an opted-out board's closing visit with the catalog off", async () => {
    const result = await plan('closing');
    expect(result.passes).toEqual([{ ...NONE, close: 1 }, NONE]);
    expect(result.visit).toEqual({ state: 'queued', seq: 1, reason: 'close' });
  });

  // The route's own group check (403 outside the test-users group) is unit-tested.
  it('needs a signed-in caller', async () => {
    const res = await callApi(api, 'POST', 'test/catalog-plan', undefined, { case: 'on' });
    expect(res.status).toBe(401);
  });
});
