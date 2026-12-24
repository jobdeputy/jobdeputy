import type { Search } from '@jobdeputy/db';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { unlistedNow } from '../src/listed-jobs.js';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const JOB = { status: 'new', companyName: 'Example Corp', companyKey: 'greenhouse:example' };

afterEach(() => vi.restoreAllMocks());

describe('which jobs the person’s settings leave out now (#1036)', () => {
  it('reads the settings once, for as many jobs as there are', async () => {
    const getSearch = vi.fn(async () => ({ excludeCompanies: ['Example'] }) as Search);
    const why = await unlistedNow({ preferences: { getSearch }, now: () => NOW })('user-a');
    expect(why(JOB)).toEqual(['company_left_out']);
    expect(why({ ...JOB, companyName: 'Acme' })).toEqual([]);
    expect(getSearch).toHaveBeenCalledExactlyOnceWith('user-a');
  });

  it('settings that can’t be read leave nothing out, and the warning names nobody', async () => {
    const lines: string[] = [];
    // The logger writes to the stream itself, or through the console.
    vi.spyOn(console, 'warn').mockImplementation((...args) => void lines.push(args.join(' ')));
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => {
        lines.push(String(chunk));
        return true;
      });
    }
    const getSearch = async () => {
      throw new Error('throttled');
    };
    const why = await unlistedNow({ preferences: { getSearch }, now: () => NOW })('user-a');
    vi.restoreAllMocks();
    expect(why(JOB)).toEqual([]);
    expect(lines.join('')).toContain('Search settings not read');
    expect(lines.join('')).not.toContain('user-a');
  });
});
