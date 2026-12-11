import { CATALOG_OFF } from '@jobdeputy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { broughtReading, LOOKUP_BUDGET_MS } from '../src/jobs/brought.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('broughtReading: the catalog lookup’s time budget (#385)', () => {
  it('saves the job unmatched, not looked, when the catalog is slower than its budget', async () => {
    vi.useFakeTimers();
    const catalog = {
      switches: vi.fn(async () => ({
        ...CATALOG_OFF,
        enabled: true,
        answers: true,
        adapters: { greenhouse: { enabled: true } },
      })),
      costMode: vi.fn(async () => 'normal' as const),
      // A board read that never ends (a large board, a slow table).
      board: vi.fn(() => new Promise<never>(() => {})),
      jobs: vi.fn(async () => []),
      addBoard: vi.fn(async () => 'added' as const),
      countMissing: vi.fn(async () => {}),
    };
    const reading = broughtReading(
      {
        jobId: 'a'.repeat(32),
        origin: 'pasted',
        title: 'Backend Engineer',
        companyName: 'Acme Robotics',
        description: 'Build the robots that sort parcels.',
      },
      catalog as never,
    );
    await vi.advanceTimersByTimeAsync(LOOKUP_BUDGET_MS);
    const read = await reading;
    expect(read.looked).toBe(false);
    expect(read.match).toBeUndefined();
    expect(read.posting.matchUnchecked).toBe(true);
  });
});
