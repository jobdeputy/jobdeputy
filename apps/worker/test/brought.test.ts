import { broughtBoards } from '@jobdeputy/catalog';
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

  it('always reads the person’s text; leaves the employer’s record when the catalog was not looked at', async () => {
    const off = { ...catalog([]), switches: vi.fn(async () => CATALOG_OFF) };
    const refuses = await broughtReading(
      paste('Great team. Visa sponsorship is not available for this role.'),
      off as never,
    );
    expect(refuses.looked).toBe(false);
    expect(refuses.posting.sponsorshipText).toBe('not_offered');
    expect(refuses.posting.sponsorshipTextRead).toBe(true);
    expect(refuses.posting).not.toHaveProperty('employerSponsorRead');
    const silent = await broughtReading(paste('Build the robots that sort parcels.'), off as never);
    expect(silent.posting).not.toHaveProperty('sponsorshipText');
    expect(silent.posting.sponsorshipTextRead).toBe(true);
  });

  it('reads a long text whole, before it is cut to what is stored', async () => {
    const off = { ...catalog([]), switches: vi.fn(async () => CATALOG_OFF) };
    const long = `${'Build the robots. '.repeat(3000)} We are unable to sponsor visas.`;
    const read = await broughtReading(paste(long), off as never);
    expect(read.posting.descriptionTruncated).toBe(true);
    expect(read.posting.sponsorshipText).toBe('not_offered');
    expect(read.posting.sponsorshipTextRead).toBe(true);
  });

  it('says the employer’s record was read once the catalog was looked in', async () => {
    const looked = await broughtReading(
      paste('Build the robots that sort parcels.'),
      catalog([]) as never,
    );
    expect(looked.looked).toBe(true);
    expect(looked.posting.employerSponsorRead).toBe(true);
    expect(looked.posting).not.toHaveProperty('employerSponsor');
  });
});

describe('a link on the employer’s own page that names its posting', () => {
  const link = 'https://acme.example/careers?gh_jid=4001001';
  const jobId = broughtBoards(link, 'Acme')[0]?.jobId as string;
  const posting = (over: object = {}) => ({
    boardKey: 'greenhouse:acme',
    jobId,
    title: 'Backend Engineer',
    jobUrl: link,
    companyName: 'Acme Job Board',
    locations: [],
    ...over,
  });
  const read = (
    held: unknown[],
    twins: unknown[],
    { title = 'Backend Engineer', name = 'Acme Job Board' } = {},
  ) => {
    const catalog = {
      switches: vi.fn(async () => ({
        ...CATALOG_OFF,
        enabled: true,
        answers: true,
        adapters: { greenhouse: { enabled: true } },
      })),
      costMode: vi.fn(async () => 'normal' as const),
      board: vi.fn(async (key: string) =>
        key === 'greenhouse:acme'
          ? { boardKey: key, adapter: 'greenhouse', status: 'ok', name }
          : undefined,
      ),
      jobs: vi.fn(async (_key: string, id: string) =>
        (held as { jobId: string }[]).filter((j) => j.jobId === id),
      ),
      matchCandidates: vi.fn(async () => ({ jobs: twins, complete: true })),
    };
    return broughtReading(
      {
        jobId: 'a'.repeat(32),
        origin: 'pasted',
        title,
        companyName: 'Acme',
        description: 'Build the robots that sort parcels.',
        link,
      },
      catalog as never,
    );
  };

  it('matches that posting, whatever the board is called', async () => {
    expect(jobId).toMatch(/^[0-9a-f]{32}$/);
    expect((await read([posting()], [])).match?.jobId).toBe(jobId);
  });

  it('never takes another job with the same title when that posting is gone', async () => {
    const twin = posting({ jobId: 'b'.repeat(32), companyName: 'Acme' });
    const { looked, match } = await read([], [twin], { name: 'Acme' });
    expect(looked).toBe(true);
    expect(match).toBeUndefined();
  });

  it('is no match when neither the title nor the employer is the person’s', async () => {
    expect((await read([posting()], [], { title: 'Sous Chef' })).match).toBeUndefined();
  });
});
