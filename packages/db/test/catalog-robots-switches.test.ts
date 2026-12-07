import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CATALOG_OFF } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  CatalogRobotsCache,
  cachedCatalogSwitches,
  LIMITS_CACHE_MS,
  ROBOTS_TTL_SECONDS,
} from '../src/index.js';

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

  it('never reads or writes a key that is not a plain lowercase host', async () => {
    const { repo, send } = cache();
    for (const host of ['Example.test', 'a b', 'x#y', '', 'a/b']) {
      await expect(repo.get(host)).resolves.toBeUndefined();
      await expect(repo.put(host, '')).rejects.toThrow(RangeError);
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

  it('keeps the last setting through a failed read, all off before the first, and tries again', async () => {
    let t = 0;
    let fail = true;
    const read = vi.fn(async () => {
      if (fail) throw new Error('throttled');
      return ON;
    });
    const switches = cachedCatalogSwitches(read, () => t);
    await expect(switches()).resolves.toEqual(CATALOG_OFF);
    fail = false;
    expect((await switches()).enabled).toBe(true);
    fail = true;
    t = LIMITS_CACHE_MS;
    expect((await switches()).enabled).toBe(true);
    expect(read).toHaveBeenCalledTimes(3);
    await switches();
    expect(read).toHaveBeenCalledTimes(4);
  });
});
