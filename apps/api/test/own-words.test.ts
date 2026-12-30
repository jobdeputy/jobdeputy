import { type OwnWordsItem, VersionConflictError } from '@jobdeputy/db';
import type { OwnWordsJob } from '@jobdeputy/shared';
import { describe, expect, it, vi } from 'vitest';
import { type OwnWordsDeps, readOwnWords, saveOwnWords } from '../src/own-words.js';

const NOW = '2026-12-30T00:00:00.000Z';
const OLD = '2026-12-01T00:00:00.000Z';
const words = (id: string, did: string, at = OLD): OwnWordsJob => ({
  id,
  title: 'Data analyst',
  employer: 'Sample Bank',
  did,
  at,
});
const sent = ({ at: _at, ...job }: OwnWordsJob) => job;

function deps(jobs: OwnWordsJob[] = []) {
  const item = jobs.length ? ({ userId: 'u1', jobs, version: 3 } as OwnWordsItem) : undefined;
  const mocks = {
    ownWords: {
      get: vi.fn(async () => item),
      save: vi.fn(async (_userId: string, fields: { jobs: OwnWordsJob[] }, version: number) => ({
        ...fields,
        version: version + 1,
      })),
    },
    audit: vi.fn((name: string) => ({ table: 'Audit', entry: { name } })),
    now: () => new Date(NOW),
  };
  return { mocks, d: mocks as unknown as OwnWordsDeps };
}
const body = (res: { body: string }) => JSON.parse(res.body);

describe('own words (#1267)', () => {
  it('reads none as version 0, and only the jobs and version of what is saved', async () => {
    expect(body(await readOwnWords('u1', deps().d))).toEqual({ version: 0, jobs: [] });
    const jobs = [words('a', 'Reports.')];
    expect(body(await readOwnWords('u1', deps(jobs).d))).toEqual({ version: 3, jobs });
  });

  it('stamps only what changed, and drops a job left out', async () => {
    const [a, b, c] = [words('a', 'Reports.'), words('b', 'Audits.'), words('c', 'Plans.')];
    const { d, mocks } = deps([a, b, c]);
    const res = await saveOwnWords(
      'u1',
      { version: 3, jobs: [sent(a), sent(words('b', 'Audits, by hand.'))] },
      d,
    );
    const jobs = [a, words('b', 'Audits, by hand.', NOW)];
    expect(body(res)).toEqual({ version: 4, jobs });
    expect(mocks.ownWords.save).toHaveBeenCalledWith('u1', { jobs }, 3, expect.anything());
  });

  it('audits how many, never the words', async () => {
    const { d, mocks } = deps();
    await saveOwnWords('u1', { version: 0, jobs: [sent(words('a', 'My secret words'))] }, d);
    expect(mocks.audit).toHaveBeenCalledWith(
      'own_words.saved',
      { type: 'own_words', id: 'OWN_WORDS' },
      'Own words saved',
      { version: 1, count: 1 },
    );
  });

  it('writes nothing when nothing changed, but keeps a new order', async () => {
    const [a, b] = [words('a', 'Reports.'), words('b', 'Audits.')];
    const { d, mocks } = deps([a, b]);
    expect(
      body(await saveOwnWords('u1', { version: 3, jobs: [sent(a), sent(b)] }, d)).version,
    ).toBe(3);
    expect(mocks.ownWords.save).not.toHaveBeenCalled();
    await saveOwnWords('u1', { version: 3, jobs: [sent(b), sent(a)] }, d);
    expect(mocks.ownWords.save).toHaveBeenCalledWith('u1', { jobs: [b, a] }, 3, expect.anything());
  });

  it('refuses a save over a newer one', async () => {
    const { d, mocks } = deps([words('a', 'Reports.')]);
    await expect(saveOwnWords('u1', { version: 2, jobs: [] }, d)).rejects.toBeInstanceOf(
      VersionConflictError,
    );
    expect(mocks.ownWords.save).not.toHaveBeenCalled();
  });
});
