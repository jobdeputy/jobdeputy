import { describe, expect, it, vi } from 'vitest';
import type { VisitDeps } from '../src/catalog-visit.js';
import {
  costModeOrThrow,
  keptFor,
  RETRY_AFTER_SECONDS,
  SettingsUnreadableError,
  switchesOrThrow,
  visitRecord,
} from '../src/catalog-visit-worker.js';

const record = (body: string) => ({
  body,
  messageId: 'm-1',
  attributes: { MessageGroupId: 'boards.example.test' } as never,
});

describe('the visit worker’s handler (#372)', () => {
  it('ends a message that takes nothing without asking for it again', async () => {
    const retry = vi.fn(async () => {});
    // Not a visit message: dropped before anything is read.
    const report = await visitRecord(record('not json'), {} as VisitDeps, retry);
    expect(report).toMatchObject({ outcome: 'dropped', why: 'bad_message' });
    expect(retry).not.toHaveBeenCalled();
  });

  it('asks for a failed message again soon, and still fails the invocation', async () => {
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
    await expect(visitRecord(record(body), deps, retry)).rejects.toThrow(
      'DynamoDB is not answering',
    );
    expect(retry).toHaveBeenCalledTimes(1);
    // The visit's own error comes out, not the retry's.
    const failing = vi.fn(async () => {
      throw new Error('SQS is not answering');
    });
    await expect(visitRecord(record(body), deps, failing)).rejects.toThrow(
      'DynamoDB is not answering',
    );
    // Well inside the queue's 15 minutes, which the lane would otherwise wait.
    expect(RETRY_AFTER_SECONDS).toBeLessThanOrEqual(120);
  });

  it('throws a cost mode that could not be read, and reads again for the next visit', async () => {
    let failing = true;
    // As the reader does: `paused` when its read fails, after telling the caller.
    const mode = keptFor(
      costModeOrThrow((failed) => async () => {
        if (!failing) return 'normal' as const;
        failed();
        return 'paused' as const;
      }),
      60_000,
      () => 0,
    );
    await expect(mode()).rejects.toThrow(SettingsUnreadableError);
    await expect(mode()).rejects.toThrow(SettingsUnreadableError);
    failing = false;
    // Not kept for the minute: the next visit reads, and that answer is kept.
    await expect(mode()).resolves.toBe('normal');
    failing = true;
    await expect(mode()).resolves.toBe('normal');
  });

  it('throws all-off switches while a read just failed, and uses a last setting that says on', async () => {
    let at = 0;
    let answer = { enabled: false, adapters: {} } as never as { enabled: boolean };
    let fail = () => {};
    const switches = switchesOrThrow(
      (failed) => {
        fail = failed;
        return async () => answer as never;
      },
      () => at,
    );
    // Read and found off: a setting, not a guess.
    await expect(switches()).resolves.toMatchObject({ enabled: false });
    fail();
    await expect(switches()).rejects.toThrow(SettingsUnreadableError);
    // Still inside the reader's wait before it reads again.
    at = 30_000;
    await expect(switches()).rejects.toThrow(SettingsUnreadableError);
    at = 31_000;
    await expect(switches()).resolves.toMatchObject({ enabled: false });
    // The reader fell back on its last setting, which says on: used as it is.
    fail();
    answer = { enabled: true };
    await expect(switches()).resolves.toMatchObject({ enabled: true });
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
