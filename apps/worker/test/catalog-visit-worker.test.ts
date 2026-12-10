import { CATALOG_VISIT_LOGGED } from '@jobdeputy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SettingsUnreadableError, type VisitDeps } from '../src/catalog-visit.js';
import {
  costModeOrThrow,
  keptFor,
  RETRY_AFTER_SECONDS,
  retryAfterSeconds,
  switchesOrThrow,
  visitRecord,
} from '../src/catalog-visit-worker.js';

const record = (body: string) => ({
  body,
  messageId: 'm-1',
  attributes: { MessageGroupId: 'boards.example.test' } as never,
});

/** The `Catalog visit` lines logged from now on (#383). */
const logLines = () => {
  const write = vi.spyOn(process.stdout, 'write');
  return () =>
    write.mock.calls
      .map(([chunk]) => String(chunk))
      .filter((line) => line.includes(`"message":"${CATALOG_VISIT_LOGGED}"`))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
};

describe('the visit worker’s handler (#372)', () => {
  const hold = async () => {};
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('makes no visit for a message it can no longer hold: another delivery makes it', async () => {
    const visitLines = logLines();
    const takeVisit = vi.fn(async () => true);
    const retry = vi.fn(async () => {});
    const gone = async () => {
      throw new Error('The receipt handle has expired');
    };
    await expect(
      visitRecord(record('{}'), { visits: { takeVisit } } as unknown as VisitDeps, {
        hold: gone,
        retry,
      }),
    ).rejects.toThrow('The receipt handle has expired');
    expect(takeVisit).not.toHaveBeenCalled();
    // No visit, so no visit line (#383).
    expect(visitLines()).toEqual([]);
  });

  it('ends a message that takes nothing without asking for it again', async () => {
    const retry = vi.fn(async () => {});
    // Not a visit message: dropped before anything is read.
    const hold = vi.fn(async () => {});
    const report = await visitRecord(record('not json'), {} as VisitDeps, { hold, retry });
    // Hidden again from the run's own start, before anything else.
    expect(hold).toHaveBeenCalledTimes(1);
    expect(report).toMatchObject({ outcome: 'dropped', why: 'bad_message' });
    expect(retry).not.toHaveBeenCalled();
  });

  it('asks for a failed message again soon, and still fails the invocation', async () => {
    const visitLines = logLines();
    const deps = {
      visits: {
        takeVisit: async () => {
          throw new Error('DynamoDB is not answering');
        },
      },
      now: () => new Date(),
    } as unknown as VisitDeps;
    const body = JSON.stringify({
      boardKey: 'greenhouse:acme',
      visitId: '0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10',
      seq: '1',
    });
    const retry = vi.fn(async () => {});
    await expect(visitRecord(record(body), deps, { hold, retry })).rejects.toThrow(
      'DynamoDB is not answering',
    );
    expect(retry).toHaveBeenCalledTimes(1);
    // #383: the visit's line all the same, so what the run wrote before it threw is counted.
    expect(visitLines()).toEqual([
      expect.objectContaining({
        outcome: 'error',
        boardKey: 'greenhouse:acme',
        written: 0,
        added: 0,
      }),
    ]);
    // The visit's own error comes out, not the retry's.
    const failing = vi.fn(async () => {
      throw new Error('SQS is not answering');
    });
    await expect(visitRecord(record(body), deps, { hold, retry: failing })).rejects.toThrow(
      'DynamoDB is not answering',
    );
    // Soon the first time, longer after that (a fault of a few minutes is outlasted), and
    // always well inside the queue's 15 minutes, which the lane would otherwise wait.
    expect(retryAfterSeconds(1, 3)).toBe(60);
    expect(retryAfterSeconds(2, 3)).toBe(300);
    expect(retryAfterSeconds(Number.NaN, 3)).toBe(60);
    // After the last delivery nothing follows: the dead-letter queue has it at once.
    expect(retryAfterSeconds(3, 3)).toBe(0);
    expect(Math.max(...RETRY_AFTER_SECONDS)).toBeLessThan(900);
  });

  it('throws a cost mode that could not be read, and reads again for the next visit', async () => {
    let state: 'unread' | 'unusable' | 'ok' = 'unread';
    // As the reader does: `paused` when its read fails or its setting is broken, after
    // telling the caller which.
    const mode = keptFor(
      costModeOrThrow((failed) => async () => {
        if (state === 'ok') return 'normal' as const;
        failed(state);
        return 'paused' as const;
      }),
      60_000,
      () => 0,
    );
    await expect(mode()).rejects.toThrow(SettingsUnreadableError);
    await expect(mode()).rejects.toThrow(SettingsUnreadableError);
    state = 'ok';
    // Not kept for the minute: the next visit reads, and that answer is kept.
    await expect(mode()).resolves.toBe('normal');
    state = 'unread';
    await expect(mode()).resolves.toBe('normal');
  });

  it('takes a broken cost mode setting as paused: no later delivery would read it differently', async () => {
    const mode = costModeOrThrow((failed) => async () => {
      failed('unusable');
      return 'paused' as const;
    });
    await expect(mode()).resolves.toBe('paused');
  });

  it('throws switches a new container could not read, and uses the reader’s answer once it has read', async () => {
    let fail = () => {};
    let answer = () => {};
    const off = { enabled: false } as never;
    const switches = switchesOrThrow((failed, answered) => {
      fail = failed;
      answer = answered;
      return async () => off;
    });
    // The first read failed: "all off" is a guess.
    fail();
    await expect(switches()).rejects.toThrow(SettingsUnreadableError);
    // Still inside the reader's wait before it reads again: nothing has answered yet.
    await expect(switches()).rejects.toThrow(SettingsUnreadableError);
    // It has read: off is the setting.
    answer();
    await expect(switches()).resolves.toMatchObject({ enabled: false });
    // A later failed read: the reader's own fallback (the last setting, then off) is used.
    fail();
    await expect(switches()).resolves.toMatchObject({ enabled: false });
  });

  it('tells the visit its last delivery from the queue’s count', async () => {
    const body = JSON.stringify({
      boardKey: 'greenhouse:acme',
      visitId: '0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10',
      seq: '1',
    });
    const read = vi.fn(async () => {
      throw new SettingsUnreadableError('The cost mode could not be read');
    });
    const board = {
      boardKey: 'greenhouse:acme',
      adapter: 'greenhouse',
      ref: { ats: 'greenhouse' },
      lane: 'boards.example.test',
      status: 'ok',
      tier: 'daily',
      failures: 0,
      counts: { open: 0, detailsWanted: 0 },
      visit: { state: 'running', seq: 1, visitId: '0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10' },
    };
    const ended = vi.fn(async () => 'ended' as const);
    const deps = {
      boards: { getBoard: async () => board },
      visits: { takeVisit: async () => true, adapterTripped: async () => false, endVisit: ended },
      jobs: { boardJobs: async () => [] },
      files: { deletePlace: async () => {}, deletePending: async () => {} },
      switches: read,
      costMode: read,
      now: () => new Date(),
      log: () => {},
    } as unknown as VisitDeps;
    const at = (receives: string) => ({
      ...record(body),
      attributes: {
        MessageGroupId: 'boards.example.test',
        ApproximateReceiveCount: receives,
      } as never,
    });
    const retry = vi.fn(async () => {});
    await expect(visitRecord(at('2'), deps, { hold, retry })).rejects.toThrow(
      SettingsUnreadableError,
    );
    await expect(visitRecord(at('3'), deps, { hold, retry })).resolves.toMatchObject({
      outcome: 'skipped',
      why: 'settings_unreadable',
    });
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('keeps the cost mode for a minute', async () => {
    let at = 0;
    const read = vi.fn(async () => 'normal' as const);
    const mode = keptFor(read, 60_000, () => at);
    await expect(Promise.all([mode(), mode()])).resolves.toEqual(['normal', 'normal']);
    at = 59_999;
    await mode();
    expect(read).toHaveBeenCalledTimes(1);
    at = 60_000;
    await mode();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
