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
      board: vi.fn((_key: string, _signal?: AbortSignal) => new Promise<never>(() => {})),
      jobs: vi.fn(async () => []),
      matchCandidates: vi.fn(async () => ({ jobs: [], complete: true })),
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
    // The read in flight is aborted, so nothing goes on past the budget.
    const signal = catalog.board.mock.calls[0]?.[1] as AbortSignal | undefined;
    expect(signal?.aborted).toBe(true);
  });
});

describe('a brought job’s sponsorship (#399)', () => {
  const catalog = (match: unknown[]) => ({
    switches: vi.fn(async () => ({
      ...CATALOG_OFF,
      enabled: true,
      answers: true,
      adapters: { greenhouse: { enabled: true } },
    })),
    costMode: vi.fn(async () => 'normal' as const),
    board: vi.fn(async () => undefined),
    jobs: vi.fn(async () => []),
    matchCandidates: vi.fn(async () => ({ jobs: match, complete: true })),
    addBoard: vi.fn(async () => 'added' as const),
    countMissing: vi.fn(async () => {}),
  });
  const paste = (description: string) => ({
    jobId: 'a'.repeat(32),
    origin: 'pasted' as const,
    title: 'Backend Engineer',
    companyName: 'Acme Robotics',
    description,
  });

  it('reads the person’s text when the catalog was not looked at, and leaves a stored one else', async () => {
    const off = { ...catalog([]), switches: vi.fn(async () => CATALOG_OFF) };
    const refuses = await broughtReading(
      paste('Great team. Visa sponsorship is not available for this role.'),
      off as never,
    );
    expect(refuses.looked).toBe(false);
    expect(refuses.posting.sponsorship).toEqual({ value: 'wont_sponsor', from: 'job_text' });
    expect(refuses.posting).not.toHaveProperty('sponsorshipRead');
    const silent = await broughtReading(paste('Build the robots that sort parcels.'), off as never);
    expect(silent.posting).not.toHaveProperty('sponsorship');
    expect(silent.posting).not.toHaveProperty('sponsorshipRead');
  });

  it('says both signals were read once the catalog was looked at', async () => {
    const looked = await broughtReading(
      paste('Build the robots that sort parcels.'),
      catalog([]) as never,
    );
    expect(looked.looked).toBe(true);
    expect(looked.posting.sponsorshipRead).toBe(true);
    expect(looked.posting).not.toHaveProperty('sponsorship');
  });
});
