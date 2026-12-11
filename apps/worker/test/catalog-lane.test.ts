import { CatalogVisitStore } from '@jobdeputy/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LANE_CLAIM_TRIES,
  type LaneDeps,
  LaneRefusedError,
  takeLaneSlot,
} from '../src/catalog-lane.js';
import { laneTable } from './lane-table.js';

// #452: the lane's slot, claimed on `LANE#<host>` before each request, so runners that share
// a host (visits, the import's checks, the Workday sites step) keep one gap between them. The
// real store over a table in memory; the timers are the test's.
const NOW = Date.parse('2026-12-11T09:00:00.000Z');
const HOST = 'boards-api.greenhouse.io';
const GAP = 1000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

/** A runner's deps over the shared table: the real store, the fake clock. */
function runner(table: ReturnType<typeof laneTable>): LaneDeps {
  return {
    lanes: new CatalogVisitStore(table.client, 'boards', () => new Date()),
    now: () => new Date(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}

/** Sends `count` requests, one after the other, each after its slot: when each went out. */
async function requests(deps: LaneDeps, count: number, gapMs = GAP): Promise<number[]> {
  const sent: number[] = [];
  for (let i = 0; i < count; i++) {
    await takeLaneSlot(deps, HOST, gapMs);
    sent.push(deps.now().getTime());
  }
  return sent;
}

async function settle<T>(work: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return work;
}

const gaps = (times: number[]) =>
  [...times].sort((a, b) => a - b).flatMap((t, i, all) => (i === 0 ? [] : [t - (all[i - 1] ?? 0)]));

describe('one gap per host, whoever sends (#452)', () => {
  it('keeps the gap between two runners on one host that start at once', async () => {
    // Each call to the table takes 0 to 40 ms, so the two read and write between each other.
    let n = 0;
    const table = laneTable(() => (n++ * 17) % 41);
    const [a, b] = await settle(
      Promise.all([requests(runner(table), 10), requests(runner(table), 10)]),
    );
    expect(a).toHaveLength(10);
    expect(b).toHaveLength(10);
    for (const gap of gaps([...a, ...b])) expect(gap).toBeGreaterThanOrEqual(GAP);
    // Both got their turns: neither waited for the other to finish.
    expect(Math.max(...a)).toBeGreaterThan(Math.min(...b));
    expect(Math.max(...b)).toBeGreaterThan(Math.min(...a));
    // The lane is never ahead of the last request by more than the runners can queue.
    expect(Math.max(...a, ...b) - NOW).toBeLessThan(21 * GAP);
  });

  it('keeps the gap for three runners, with no latency at all', async () => {
    const table = laneTable();
    const runs = await settle(Promise.all([1, 2, 3].map(() => requests(runner(table), 5))));
    for (const gap of gaps(runs.flat())) expect(gap).toBeGreaterThanOrEqual(GAP);
  });

  it('keeps each runner’s own gap when two runners on one host use different gaps', async () => {
    const table = laneTable(() => 5);
    const [slow, fast] = await settle(
      Promise.all([requests(runner(table), 5, 3000), requests(runner(table), 5, GAP)]),
    );
    // Each runner keeps its own gap from the request before it, whoever sent that one.
    for (const gap of gaps([...slow, ...fast])) expect(gap).toBeGreaterThanOrEqual(GAP);
    for (const gap of gaps(slow)) expect(gap).toBeGreaterThanOrEqual(3000);
  });

  it('stops a runner when another one’s host asked to wait', async () => {
    const table = laneTable();
    const deps = runner(table);
    await settle(takeLaneSlot(deps, HOST, GAP));
    // Another runner was answered 429: the lane waits fifteen minutes.
    await settle(
      new CatalogVisitStore(table.client, 'boards', () => new Date()).backOff(
        HOST,
        new Date(NOW + 15 * 60_000),
      ),
    );
    const refused = settle(takeLaneSlot(deps, HOST, GAP).catch((error: unknown) => error));
    const error = await refused;
    expect(error).toBeInstanceOf(LaneRefusedError);
    expect((error as LaneRefusedError).code).toBe('lane_waiting');
  });

  it('claims again when a back-off lands between its read and its claim', async () => {
    const table = laneTable();
    const deps = runner(table);
    const store = new CatalogVisitStore(table.client, 'boards', () => new Date());
    let reads = 0;
    deps.lanes = {
      lane: async (host) => {
        const lane = await store.lane(host);
        // The other runner's 429, written just after this read.
        if (reads++ === 0) await store.backOff(host, new Date(NOW + 60_000));
        return lane;
      },
      claimRequest: (host, seen, at) => store.claimRequest(host, seen, at),
    };
    const error = await settle(takeLaneSlot(deps, HOST, GAP).catch((e: unknown) => e));
    expect((error as LaneRefusedError).code).toBe('lane_waiting');
    expect(table.counts.failed).toBe(1);
    expect(table.items.get(`LANE#${HOST}`)?.lastRequestAt).toBeUndefined();
  });

  it('gives up after a few lost claims, with a bounded cost', async () => {
    const table = laneTable();
    const deps = runner(table);
    let reads = 0;
    let claims = 0;
    deps.lanes = {
      lane: async () => {
        reads += 1;
        return undefined;
      },
      // Another runner always claims first.
      claimRequest: async () => {
        claims += 1;
        return false;
      },
    };
    const error = await settle(takeLaneSlot(deps, HOST, GAP).catch((e: unknown) => e));
    expect(error).toBeInstanceOf(LaneRefusedError);
    expect((error as LaneRefusedError).code).toBe('lane_busy');
    expect(claims).toBe(LANE_CLAIM_TRIES);
    expect(reads).toBe(LANE_CLAIM_TRIES);
  });

  it('costs one read and one write a request when no other runner is there', async () => {
    const table = laneTable();
    await settle(requests(runner(table), 3));
    expect(table.counts).toEqual({ reads: 3, writes: 3, failed: 0 });
  });

  it('holds the host up for one gap at most after a runner that died holding a slot', async () => {
    const table = laneTable();
    const crashed = runner(table);
    // A runner claims a slot and dies before it sends: the slot is never used.
    const slot = await settle(takeLaneSlot(crashed, HOST, GAP));
    const [next] = await settle(requests(runner(table), 1));
    expect((next ?? 0) - slot.getTime()).toBe(GAP);
  });

  it('claims over a lane item it reads as none: past its `ttl`, or with a `ttl` not a number', async () => {
    for (const ttl of [Math.floor(NOW / 1000) - 1, 'soon', undefined]) {
      const table = laneTable();
      table.items.set(`LANE#${HOST}`, {
        boardKey: `LANE#${HOST}`,
        lastRequestAt: new Date(NOW + 2000).toISOString(),
        ...(ttl !== undefined ? { ttl } : {}),
      });
      const [sent] = await settle(requests(runner(table), 1));
      // Not held up by the stale slot, and not refused as `lane_busy`.
      expect(sent).toBe(NOW);
      expect(table.counts.failed).toBe(0);
    }
  });

  it('never sends on a slot its claim reached too late', async () => {
    // A read takes 10 ms, a write 300: longer than the lead a slot is claimed with (20 ms).
    const table = laneTable((kind) => (kind === 'read' ? 10 : 300));
    const [sent] = await settle(requests(runner(table), 1));
    // Read at +10, slot +30 claimed at +310 (late, unused); read at +320, slot +1030, claimed
    // at +620: in time.
    expect(sent).toBe(NOW + 1030);
    expect(table.items.get(`LANE#${HOST}`)?.lastRequestAt).toBe(new Date(NOW + 1030).toISOString());
    expect(table.counts).toEqual({ reads: 2, writes: 2, failed: 0 });
  });

  it('keeps a step’s own pace too (`notBefore`)', async () => {
    const table = laneTable();
    const deps = runner(table);
    const at = await settle(takeLaneSlot(deps, HOST, GAP, NOW + 5000));
    expect(at.getTime()).toBe(NOW + 5000);
    expect(deps.now().getTime()).toBe(NOW + 5000);
    expect(table.items.get(`LANE#${HOST}`)?.lastRequestAt).toBe(new Date(NOW + 5000).toISOString());
  });
});
