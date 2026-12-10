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

/** The `visit` case's `check` step (#373). */
interface Checked {
  boardKey: string;
  board: {
    status: string;
    visit: { state: string; seq: number; endedAt: string | null };
    lastCompleteAt: string | null;
    lastError: string | null;
  } | null;
  jobs: { externalId: string; title: string; closed: boolean }[];
}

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
    'visits the fake board end to end: its jobs, then a changed, a new and a dropped one (#373)',
    async () => {
      const visit = async (step: string, boardKey?: string) => {
        const res = await callApi(api, 'POST', 'test/catalog-plan', caller.accessToken, {
          case: 'visit',
          step,
          ...(boardKey ? { boardKey } : {}),
        });
        expect(res.status).toBe(200);
        return res.body as Checked & { seq?: number | null };
      };
      // The visit `seq` has ended: the worker took it and wrote what it read.
      const ended = async (boardKey: string, seq: number, timeoutMs: number) =>
        waitFor(
          async () => {
            const body = await visit('check', boardKey);
            const v = body.board?.visit;
            return v?.state === 'idle' && v.seq === seq && v.endedAt ? body : undefined;
          },
          { timeoutMs, intervalMs: 2_000 },
        ).catch(() => undefined);
      // A new stack's Pipe can take minutes to start, and reads its stream from then on: each
      // try makes a new board, until the worker has ended one's first visit.
      const before = Date.now();
      let boardKey = '';
      let first: Checked | undefined;
      while (first === undefined && Date.now() - before < PIPE_TIMEOUT_MS) {
        if (boardKey) await visit('remove', boardKey);
        const started = await visit('start');
        expect(started.seq).toBe(1);
        boardKey = started.boardKey;
        first = await ended(boardKey, 1, 60_000);
      }
      try {
        if (first === undefined) throw new Error('No visit of the fake board ended');
        // A visit that ended without reading the list (not now, a lane that waits) says why.
        if (first.board?.lastCompleteAt == null) {
          throw new Error(`The first visit read nothing: ${JSON.stringify(first.board)}`);
        }
        // Read through the fixture adapter on the stack's test site, the real fetcher and the
        // diff: its three jobs, open.
        expect(first.board?.status).toBe('ok');
        expect(first.board?.lastCompleteAt).not.toBeNull();
        expect(first.jobs).toEqual([
          { externalId: '101', title: 'Backend Engineer', closed: false },
          { externalId: '102', title: 'Frontend Engineer', closed: false },
          { externalId: '103', title: 'Data Engineer', closed: false },
        ]);
        // The list changes: 102 retitled, 103 gone, 104 new. One request, a sure read: 103
        // closes at once (one of three is under the mass-close guard's five).
        // A visit that ends without a complete read (the test site's own throttle answered
        // 429) is asked for again while there is time; then the test fails, naming why.
        const until = Date.now() + 240_000;
        let seq = 1;
        let second: Checked | undefined;
        while (second === undefined && Date.now() < until) {
          const changed = await visit('change', boardKey);
          expect(changed.seq).toBe(seq + 1);
          seq += 1;
          const read = await ended(boardKey, seq, until - Date.now());
          if (read === undefined) break;
          if (read.board?.lastCompleteAt !== first.board.lastCompleteAt) second = read;
          else if (Date.now() >= until) {
            throw new Error(`The change was never read: ${JSON.stringify(read.board)}`);
          }
        }
        if (second === undefined) throw new Error(`No visit after the change ended (seq ${seq})`);
        expect(second.board?.status).toBe('ok');
        expect(second.jobs).toEqual([
          { externalId: '101', title: 'Backend Engineer', closed: false },
          { externalId: '102', title: 'Senior Frontend Engineer', closed: false },
          { externalId: '103', title: 'Data Engineer', closed: true },
          { externalId: '104', title: 'Platform Engineer', closed: false },
        ]);
      } finally {
        if (boardKey) await visit('remove', boardKey);
      }
    },
    PIPE_TIMEOUT_MS + 360_000,
  );

  // The route's own group check (403 outside the test-users group) is unit-tested.
  it('needs a signed-in caller', async () => {
    const res = await callApi(api, 'POST', 'test/catalog-plan', undefined, { case: 'on' });
    expect(res.status).toBe(401);
  });
});
