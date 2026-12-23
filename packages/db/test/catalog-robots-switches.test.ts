import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CATALOG_OFF } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  CatalogRobotsCache,
  CatalogSwitchesUnreadableError,
  COST_MODE_READ_TIMEOUT_MS,
  cachedCatalogSwitches,
  LIMITS_CACHE_MS,
  ROBOTS_TTL_SECONDS,
  SWITCHES_READ_TIMEOUT_MS,
  SWITCHES_RETRY_MS,
  strictCostMode,
  throwWhileUnreadable,
} from '../src/index.js';
import { SECOND_READ_MS } from '../src/second-read.js';

const NOW = new Date('2026-12-06T09:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;

// biome-ignore lint/suspicious/noExplicitAny: commands are inspected as plain objects.
type Cmd = { input: any };
function cache(handler: (cmd: Cmd) => unknown = () => ({})) {
  const send = vi.fn(async (cmd: Cmd) => handler(cmd));
  const repo = new CatalogRobotsCache(
    { send } as unknown as DynamoDBDocumentClient,
    'boards',
    () => NOW,
  );
  return { repo, send };
}

describe('CatalogRobotsCache (#370)', () => {
  it('stores a host’s rules under ROBOTS#<host> for 24 hours', async () => {
    const { repo, send } = cache();
    await repo.put('boards-api.greenhouse.io', 'D /x');
    expect(send.mock.calls[0]?.[0].input).toEqual({
      TableName: 'boards',
      Item: {
        boardKey: 'ROBOTS#boards-api.greenhouse.io',
        rules: 'D /x',
        checkedAt: NOW.toISOString(),
        ttl: NOW_S + ROBOTS_TTL_SECONDS,
        schemaVersion: 1,
      },
    });
  });

  it('reads the rules back, "no rules" included, and an item past its ttl as absent', async () => {
    const live = cache(() => ({ Item: { rules: '', ttl: NOW_S + 60 } }));
    await expect(live.repo.get('example.test')).resolves.toBe('');
    expect(live.send.mock.calls[0]?.[0].input.Key).toEqual({ boardKey: 'ROBOTS#example.test' });
    const expired = cache(() => ({ Item: { rules: 'D /', ttl: NOW_S } }));
    await expect(expired.repo.get('example.test')).resolves.toBeUndefined();
    const none = cache(() => ({}));
    await expect(none.repo.get('example.test')).resolves.toBeUndefined();
    const damaged = cache(() => ({ Item: { rules: 5, ttl: NOW_S + 60 } }));
    await expect(damaged.repo.get('example.test')).resolves.toBeUndefined();
  });

  it('never reads or writes a key that is not a plain lowercase host (such a host is not cached)', async () => {
    const { repo, send } = cache();
    for (const host of ['Example.test', 'a b', 'x#y', '', 'a/b', 'careers_portal.example.test']) {
      await expect(repo.get(host)).resolves.toBeUndefined();
      await expect(repo.put(host, '')).resolves.toBeUndefined();
    }
    expect(send).not.toHaveBeenCalled();
  });
});

describe('cachedCatalogSwitches (#370)', () => {
  const ON = JSON.stringify({ enabled: true, adapters: { greenhouse: { enabled: true } } });

  it('reads the setting once per 5 minutes', async () => {
    let t = 0;
    const read = vi.fn(async () => ON);
    const switches = cachedCatalogSwitches(read, () => t);
    expect((await switches()).enabled).toBe(true);
    t = LIMITS_CACHE_MS - 1;
    await switches();
    expect(read).toHaveBeenCalledTimes(1);
    t = LIMITS_CACHE_MS;
    await switches();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('fails closed: missing, not JSON, or invalid reads as all off', async () => {
    for (const raw of [undefined, '', 'not json', '{"enabled": "yes"}', '{"enable": true}']) {
      await expect(cachedCatalogSwitches(async () => raw)()).resolves.toEqual(CATALOG_OFF);
    }
  });

  it('keeps the last setting through a failed read for at most twice the cache time, then is off', async () => {
    let t = 0;
    let fail = true;
    const read = vi.fn(async () => {
      if (fail) throw new Error('throttled');
      return ON;
    });
    const switches = cachedCatalogSwitches(read, () => t);
    // All off before any read has worked; the next read waits 30 seconds.
    await expect(switches()).resolves.toEqual(CATALOG_OFF);
    await switches();
    expect(read).toHaveBeenCalledTimes(1);
    fail = false;
    t = SWITCHES_RETRY_MS;
    expect((await switches()).enabled).toBe(true);
    const goodAt = t;
    // The cache runs out and SSM fails: the last setting holds, up to twice the cache time.
    fail = true;
    t = goodAt + LIMITS_CACHE_MS;
    expect((await switches()).enabled).toBe(true);
    t = goodAt + 2 * LIMITS_CACHE_MS - 1;
    expect((await switches()).enabled).toBe(true);
    t = goodAt + 2 * LIMITS_CACHE_MS;
    await expect(switches()).resolves.toEqual(CATALOG_OFF);
  });

  it('reads a deleted parameter as all off at once, not as a failed read', async () => {
    let t = 0;
    let raw: string | undefined = JSON.stringify({ enabled: true });
    const switches = cachedCatalogSwitches(
      async () => raw,
      () => t,
    );
    expect((await switches()).enabled).toBe(true);
    raw = undefined;
    t = LIMITS_CACHE_MS;
    await expect(switches()).resolves.toEqual(CATALOG_OFF);
  });

  it('treats a read that never finishes as a failed one', async () => {
    vi.useFakeTimers();
    try {
      const switches = cachedCatalogSwitches(
        () => new Promise<string>(() => {}),
        () => 0,
      );
      const result = switches();
      await vi.advanceTimersByTimeAsync(SWITCHES_READ_TIMEOUT_MS);
      await expect(result).resolves.toEqual(CATALOG_OFF);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads a second time beside a stuck read, and takes the answer (#947)', async () => {
    vi.useFakeTimers();
    try {
      const failed = vi.fn();
      const read = vi
        .fn<() => Promise<string | undefined>>()
        .mockReturnValueOnce(new Promise(() => {}))
        .mockResolvedValueOnce(ON);
      const result = cachedCatalogSwitches(read, () => 0, failed)();
      await vi.advanceTimersByTimeAsync(SECOND_READ_MS - 1);
      expect(read).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).enabled).toBe(true);
      expect(read).toHaveBeenCalledTimes(2);
      expect(failed).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('still takes a slow first read when the second fails, and is off when both do', async () => {
    vi.useFakeTimers();
    try {
      const throttled = async () => {
        throw new Error('throttled');
      };
      let answer: (raw: string) => void = () => {};
      const slow = vi
        .fn<() => Promise<string | undefined>>(throttled)
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const result = cachedCatalogSwitches(slow, () => 0)();
      await vi.advanceTimersByTimeAsync(SECOND_READ_MS);
      answer(ON);
      expect((await result).enabled).toBe(true);

      let fail: (error: Error) => void = () => {};
      const both = vi
        .fn<() => Promise<string | undefined>>(throttled)
        .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
      const off = cachedCatalogSwitches(both, () => 0)();
      await vi.advanceTimersByTimeAsync(SECOND_READ_MS);
      fail(new Error('reset'));
      await expect(off).resolves.toEqual(CATALOG_OFF);
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts no second read once the first has answered or failed', async () => {
    vi.useFakeTimers();
    try {
      const good = vi.fn(async () => ON);
      await cachedCatalogSwitches(good, () => 0)();
      const bad = vi.fn(async () => {
        throw new Error('throttled');
      });
      await cachedCatalogSwitches(bad, () => 0)();
      await vi.advanceTimersByTimeAsync(SWITCHES_READ_TIMEOUT_MS);
      expect([good, bad].map((read) => read.mock.calls.length)).toEqual([1, 1]);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares one read between calls at the same moment', async () => {
    let release: (v: string) => void = () => {};
    const read = vi.fn(() => new Promise<string>((r) => (release = r)));
    const switches = cachedCatalogSwitches(read, () => 0);
    const both = Promise.all([switches(), switches()]);
    release(ON);
    const [a, b] = await both;
    expect(a.enabled && b.enabled).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('the strict cost mode (#371)', () => {
  it('is the setting’s cost mode, normal when it has none', async () => {
    await expect(strictCostMode(async () => '{"costMode":"low-cost"}')()).resolves.toBe('low-cost');
    await expect(strictCostMode(async () => '{"costMode":"paused"}')()).resolves.toBe('paused');
    await expect(strictCostMode(async () => '{"dailyDefault":3}')()).resolves.toBe('normal');
  });

  it('is paused when the setting cannot be read or makes no sense', async () => {
    for (const raw of [undefined, 'not json', 'null', '[]', '{"costMode":"cheap"}']) {
      await expect(strictCostMode(async () => raw)(), String(raw)).resolves.toBe('paused');
    }
    await expect(
      strictCostMode(async () => {
        throw new Error('throttled');
      })(),
    ).resolves.toBe('paused');
  });

  it('is paused when the read never finishes', async () => {
    vi.useFakeTimers();
    try {
      const mode = strictCostMode(() => new Promise<string>(() => {}))();
      await vi.advanceTimersByTimeAsync(COST_MODE_READ_TIMEOUT_MS);
      await expect(mode).resolves.toBe('paused');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('telling the planner a read failed (#371 review)', () => {
  it('tells it when a read throws or times out, never when the value is merely off', async () => {
    vi.useFakeTimers();
    try {
      const failed = vi.fn();
      const hung = cachedCatalogSwitches(
        () => new Promise<string>(() => {}),
        () => 0,
        failed,
      );
      const result = hung();
      await vi.advanceTimersByTimeAsync(SWITCHES_READ_TIMEOUT_MS);
      await result;
      expect(failed).toHaveBeenCalledTimes(1);
      const mode = strictCostMode(() => new Promise<string>(() => {}), failed)();
      await vi.advanceTimersByTimeAsync(COST_MODE_READ_TIMEOUT_MS);
      await expect(mode).resolves.toBe('paused');
      expect(failed).toHaveBeenCalledTimes(2);
      // #372: a read that did not answer is `unread`; a setting that is broken, `unusable`.
      expect(failed).toHaveBeenLastCalledWith('unread');
      await expect(strictCostMode(async () => '{"costMode":"fast"}', failed)()).resolves.toBe(
        'paused',
      );
      expect(failed).toHaveBeenLastCalledWith('unusable');
    } finally {
      vi.useRealTimers();
    }
    const quiet = vi.fn();
    await cachedCatalogSwitches(async () => '{"enabled":false}', Date.now, quiet)();
    await cachedCatalogSwitches(async () => undefined, Date.now, quiet)();
    await strictCostMode(async () => '{"costMode":"paused"}', quiet)();
    expect(quiet).not.toHaveBeenCalled();
    // A null cost mode is a broken setting, not an absent one.
    const nulled = vi.fn();
    await expect(strictCostMode(async () => '{"costMode": null}', nulled)()).resolves.toBe(
      'paused',
    );
    expect(nulled).toHaveBeenCalledTimes(1);
    await expect(strictCostMode(async () => '{}', nulled)()).resolves.toBe('normal');
    expect(nulled).toHaveBeenCalledTimes(1);
    // A missing or broken setting is as bad as a failed read.
    const broken = vi.fn();
    await strictCostMode(async () => undefined, broken)();
    await strictCostMode(async () => 'not json', broken)();
    expect(broken).toHaveBeenCalledTimes(2);
    const thrown = vi.fn();
    await strictCostMode(async () => {
      throw new Error('throttled');
    }, thrown)();
    expect(thrown).toHaveBeenCalledTimes(1);
  });
});

describe('switches for a pasted link (#374)', () => {
  it('throws while the latest read failed, instead of the last value or all off', async () => {
    let t = 0;
    let fail = false;
    const read = vi.fn(async () => {
      if (fail) throw new Error('SSM throttled');
      return '{"enabled":true}';
    });
    const switches = throwWhileUnreadable((onFailure, onSuccess) =>
      cachedCatalogSwitches(read, () => t, onFailure, onSuccess),
    );
    expect((await switches()).enabled).toBe(true);
    fail = true;
    t += 10 * 60_000;
    await expect(switches()).rejects.toThrow(CatalogSwitchesUnreadableError);
    // Within the retry wait it still throws (the fallback is never taken for a read).
    t += 1_000;
    await expect(switches()).rejects.toThrow(CatalogSwitchesUnreadableError);
    fail = false;
    t += 60_000;
    expect((await switches()).enabled).toBe(true);
  });
});
