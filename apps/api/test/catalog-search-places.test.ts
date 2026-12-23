import { manifestKey, type SnapshotLine, shardKey, shardText } from '@jobdeputy/catalog';
import * as filter from '@jobdeputy/catalog/filter';
import { catalogSwitches } from '@jobdeputy/shared';
import { expect, it, vi } from 'vitest';
import { catalogSearcher } from '../src/catalog-search.js';

vi.mock('@jobdeputy/catalog/filter', async (original) => {
  const real = await original<typeof filter>();
  return { ...real, isInPlace: vi.fn(real.isInPlace) };
});

it('compares a place many jobs share once in a search (#815)', async () => {
  const cities = ['Oakland', 'Austin'];
  const lines = Array.from({ length: 200 }, (_, i): SnapshotLine => {
    const city = cities[i % 2] as string;
    const region = city === 'Austin' ? 'TX' : 'CA';
    return {
      boardKey: 'greenhouse:acme',
      jobId: `${i}`,
      title: 'Engineer',
      jobUrl: `https://boards.greenhouse.io/acme/jobs/${i}`,
      companyName: 'Acme',
      locations: [{ text: `${city}, ${region}`, city, region, country: 'US' }],
      countries: ['US'],
      field: 'it',
      family: 'software',
      occ: { method: 'rule', confidence: 1 },
      classifierVersion: 5,
      firstSeenAt: '2026-12-01T00:00:00.000Z',
      changedAt: '2026-12-01T00:00:00.000Z',
      rev: 1,
      dupKey: `${i}`,
      hasDescription: false,
      source: { adapter: 'greenhouse' },
      seq: 1,
    };
  });
  const family = { country: 'us', field: 'it', family: 'software' };
  const files = new Map([
    [shardKey(family, '1-0'), shardText({ seq: 1, lines, gone: [] })],
    [
      manifestKey('us', 'it'),
      JSON.stringify({
        v: 1,
        country: 'us',
        field: 'it',
        updatedAt: '2026-12-01T00:00:00.000Z',
        families: {
          software: {
            seq: 1,
            shards: 1,
            files: { '1-0': { seq: 1, jobs: 200 } },
            jobs: 200,
            updatedAt: 'x',
          },
        },
      }),
    ],
  ]);
  const search = catalogSearcher({
    switches: async () =>
      catalogSwitches.parse({
        enabled: true,
        adapters: { greenhouse: { enabled: true } },
        launched: { countries: ['US'], fields: ['it'] },
      }),
    store: {
      get: async (key) => {
        const text = files.get(key);
        return text === undefined ? undefined : { text, version: 'v' };
      },
    },
    now: () => 0,
  });
  expect((await search({ country: 'US', place: 'Bay Area' })).total).toBe(100);
  // Two places, each with the area's cities at most: not 200 jobs with each.
  const most = cities.length * filter.askedPlaces('Bay Area', 'US').length;
  expect(vi.mocked(filter.isInPlace).mock.calls.length).toBeLessThanOrEqual(most);
});
