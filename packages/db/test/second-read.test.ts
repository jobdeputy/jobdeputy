import { DEFAULT_CRAWL_LIMITS } from '@jobdeputy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedCatalogSwitches } from '../src/catalog-switches.js';
import { cachedCrawlLimits, strictCostMode } from '../src/crawl-limits.js';
import { cachedDailyPicksSwitch } from '../src/daily-picks-switch.js';
import { cachedPicksEmailSwitch, cachedSigningKey } from '../src/picks-email.js';
import { SECOND_READ_MS } from '../src/second-read.js';

type Read = () => Promise<string | undefined>;

/** #947: every setting read from SSM. AI usage waited on the crawl limits until it was cut off. */
describe('a stuck read of a setting (#947)', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const KEY = 'k'.repeat(32);
  it.each<[string, (read: Read) => () => Promise<unknown>, string, unknown]>([
    ['the catalog switches', cachedCatalogSwitches, '{"enabled":true}', { enabled: true }],
    ['the crawl limits', cachedCrawlLimits, JSON.stringify(DEFAULT_CRAWL_LIMITS), {}],
    ['the cost mode', strictCostMode, '{"costMode":"low-cost"}', 'low-cost'],
    ['the daily picks switch', cachedDailyPicksSwitch, '{"enabled":true}', { enabled: true }],
    ['the picks email switch', cachedPicksEmailSwitch, '{"enabled":true}', { enabled: true }],
    ['the signing key', cachedSigningKey, KEY, KEY],
  ])('takes %s from a second read', async (_, reader, raw, value) => {
    const read = vi
      .fn<Read>()
      .mockReturnValueOnce(new Promise(() => {}))
      .mockResolvedValueOnce(raw);
    let found: unknown;
    void reader(read)().then((answer) => {
      found = answer;
    });
    await vi.advanceTimersByTimeAsync(SECOND_READ_MS);
    expect(read).toHaveBeenCalledTimes(2);
    if (typeof value === 'string') expect(found).toBe(value);
    else expect(found).toMatchObject(value as object);
  });
});
