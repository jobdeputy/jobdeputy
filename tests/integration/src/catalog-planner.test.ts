import { beforeAll, describe, expect, it } from 'vitest';
import type { FixedAccount } from './fixed-accounts.js';
import { account } from './fixed-setup.js';
import { callApi, stackName, stackOutputs, waitFor } from './stack.js';

/**
 * #371, deployed: the planner's code and its conditional write against the stack's real
 * `catalog-boards` table, through the dev-only POST /test/catalog-plan. It makes a due board of
 * its own, runs two planner passes, reads back the visit and removes the board; the stack's own
 * switches are never changed, and no stack but the shared ones has a schedule.
 */
/** A new stack's Pipe can take minutes to start (docs/testing.md). */
const PIPE_TIMEOUT_MS = 300_000;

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
    visit: { state: string; seq: number; reason: string | null };
  };
};
const NONE = { schedule: 0, details: 0, close: 0 };

describe('the catalog planner (deployed, #371)', () => {
  it('queues a due board exactly once', async () => {
    const result = await plan('on');
    expect(result.passes).toEqual([{ ...NONE, schedule: 1 }, NONE]);
    expect(result.visit).toEqual({ state: 'queued', seq: 1, reason: 'schedule' });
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

  // On the shared dev stack the worker's visits are real ones: there the route refuses this case
  // (409, unit-tested), and the PR's own stack is the proof.
  it.skipIf(stackName() === 'jobdeputy-dev-iad')(
    'sends a queued board through the Pipe and the visit queue to the visit worker, which ends its visit',
    async () => {
      // A new stack's Pipe can take minutes to start, and reads its stream from then on: each
      // try sends a new board, until the worker has ended one's visit.
      const before = Date.now();
      const visited = await waitFor(
        async () => {
          const res = await callApi(api, 'POST', 'test/catalog-plan', caller.accessToken, {
            case: 'pipe',
          });
          expect(res.status).toBe(200);
          const body = res.body as {
            boardKey: string;
            visitId: string;
            visit: { state: string; seq: number };
            ended: {
              state: string;
              seq: number;
              endedAt: string;
              status: string;
              nextVisitAt: string;
            } | null;
          };
          // The worker may have taken the visit, or ended it, before the route read it back.
          expect(body.visit.seq).toBe(1);
          expect(['queued', 'running', 'idle']).toContain(body.visit.state);
          return body.ended ?? undefined;
        },
        { timeoutMs: PIPE_TIMEOUT_MS, intervalMs: 1_000 },
      );
      // The worker (#372) read the message as the Pipe wrote it (`seq` arrives as a string of
      // digits), found it in the board's own lane (it refuses any other message group, so a
      // Pipe that grouped by anything else would never get here), took the visit for that ID
      // and `seq`, and ended it: idle again, the same `seq`. It makes no request for a test
      // board, so the status stays and the next visit is planned.
      expect(visited).toMatchObject({ state: 'idle', seq: 1, status: 'ok' });
      expect(Date.parse(visited.endedAt)).toBeGreaterThanOrEqual(before - 60_000);
      expect(Date.parse(visited.nextVisitAt)).toBeGreaterThan(before);
    },
    PIPE_TIMEOUT_MS + 60_000,
  );

  // The route's own group check (403 outside the test-users group) is unit-tested.
  it('needs a signed-in caller', async () => {
    const res = await callApi(api, 'POST', 'test/catalog-plan', undefined, { case: 'on' });
    expect(res.status).toBe(401);
  });
});
