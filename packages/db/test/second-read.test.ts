import { DEFAULT_CRAWL_LIMITS } from '@jobdeputy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cachedCatalogSwitches } from '../src/catalog-switches.js';
import { cachedCrawlLimits, strictCostMode } from '../src/crawl-limits.js';
import { cachedDailyPicksSwitch } from '../src/daily-picks-switch.js';
import { cachedPicksEmailSwitch, cachedSigningKey } from '../src/picks-email.js';
import { SECOND_READ_MS, withSecondRead } from '../src/second-read.js';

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

  const stuck = () => new Promise<string>(() => {});
  const failsAfter = (ms: number) => () =>
    new Promise<string>((_, reject) => setTimeout(() => reject(new Error('late')), ms));

  it.each([
    ['first', [failsAfter(1500), stuck], 2500],
    ['second', [stuck, failsAfter(100)], 2100],
  ])('gives the other read a second once the %s has failed', async (_, reads, at) => {
    let failed: unknown;
    withSecondRead(() => (reads.shift() ?? stuck)())().catch((error) => {
      failed = error;
    });
    await vi.advanceTimersByTimeAsync(at - 1);
    expect(failed).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toMatchObject({ message: 'late' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('answers with the limits’ defaults, as before, when a late failure is all there is', async () => {
    const read = vi.fn<Read>(stuck).mockImplementationOnce(failsAfter(1500));
    const limits = cachedCrawlLimits(read)();
    await vi.advanceTimersByTimeAsync(2500);
    await expect(limits).resolves.toEqual(DEFAULT_CRAWL_LIMITS);
  });
});
