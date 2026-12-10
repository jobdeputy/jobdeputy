import { fixtureAdapter } from '@jobdeputy/catalog';
import { describe, expect, it } from 'vitest';
import { fixtureFeed, fixtureKey } from '../src/test-catalog-fixture.js';

const SLUG = 'jd-test-0b0e0c1a-6a0c-4d7e-9a53-2f4a7c1d9e10';

describe('the fake catalog board (#373)', () => {
  it('keys a test board’s slug only', () => {
    expect(fixtureKey(SLUG)).toBe(`test-fixtures/${SLUG}.json`);
    for (const slug of ['acme', 'jd-test-../x', `${SLUG}/../y`, 'jd-test-']) {
      expect(fixtureKey(slug), slug).toBeUndefined();
    }
  });

  it('reads its own feed through the fixture adapter, on its own site only, test boards only', async () => {
    const adapter = fixtureAdapter(new URL('https://site.example.test/'));
    const asked: string[] = [];
    const ctx = {
      now: new Date('2026-12-09T00:00:00Z'),
      fetch: async (url: string) => {
        asked.push(url);
        return {
          url,
          text: fixtureFeed(SLUG, [
            { id: 7, title: 'Engineer', location: 'Remote', updatedAt: '2026-12-01T00:00:00Z' },
          ]),
        };
      },
    };
    const read = await adapter.listJobs({ ats: 'greenhouse', slug: SLUG }, {}, ctx);
    expect(asked).toEqual([`https://site.example.test/test-site/catalog-${SLUG}`]);
    expect(read).toMatchObject({ complete: true, skipped: 0 });
    expect(('jobs' in read ? read.jobs : []).map((j) => [j.externalId, j.title])).toEqual([
      ['7', 'Engineer'],
    ]);
    await expect(adapter.listJobs({ ats: 'greenhouse', slug: 'acme' }, {}, ctx)).rejects.toThrow(
      TypeError,
    );
    expect(adapter.host({ ats: 'greenhouse', slug: SLUG })).toBe('site.example.test');
  });
});
