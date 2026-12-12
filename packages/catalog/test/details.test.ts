import type { CatalogJob } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import {
  describedJob,
  factsFromFile,
  factsToRead,
  goneTextJob,
  launchedTexts,
  requestsDone,
  servesText,
  storedText,
  textsToFetch,
  textsWanted,
  triedTextJob,
  wantsText,
} from '../src/details.js';
import { descriptionHash } from '../src/job.js';

const NOW = new Date('2026-12-09T05:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const job = (id: string, over: Partial<CatalogJob> = {}): CatalogJob =>
  ({
    boardKey: 'greenhouse:acme',
    jobId: id,
    title: 'Engineer',
    jobUrl: `https://example.com/jobs/${id}`,
    contentHash: 'c',
    locations: [],
    field: 'it',
    occ: { method: 'none', confidence: 0 },
    classifierVersion: 1,
    firstSeenAt: ago(10),
    changedAt: ago(5),
    rev: 3,
    dupKey: 'acme|engineer|',
    detail: { state: 'wanted' },
    source: { adapter: 'greenhouse' },
    schemaVersion: 1,
    ...over,
  }) as CatalogJob;

describe('which descriptions a visit fetches (#381)', () => {
  it('wants an open job’s text when its detail says so, or a person asked and it has none', () => {
    const none = new Set<string>();
    expect(wantsText(job('a'), none)).toBe(true);
    expect(wantsText(job('a', { detail: { state: 'not_needed' } }), none)).toBe(false);
    expect(wantsText(job('a', { detail: { state: 'not_needed' } }), new Set(['a']))).toBe(true);
    // A request asks again for a text fetched before (its file may be missing).
    expect(wantsText(job('a', { detail: { state: 'fetched' } }), new Set(['a']))).toBe(true);
    expect(wantsText(job('a', { detail: { state: 'fetched' } }), none)).toBe(false);
    // Only open jobs.
    expect(wantsText(job('a', { closedAt: ago(1), ttl: 1 }), new Set(['a']))).toBe(false);
  });

  it('tries a text that failed before after the ones not tried, requests first', () => {
    const jobs = [
      job('asked-failed', { detail: { state: 'wanted', triedAt: ago(1), tries: 1 } }),
      job('plain'),
      job('asked'),
    ];
    expect(textsToFetch(jobs, new Set(['asked', 'asked-failed'])).map((j) => j.jobId)).toEqual([
      'asked',
      'asked-failed',
      'plain',
    ]);
  });

  it('fetches a person’s requests first, then the oldest change first', () => {
    const jobs = [
      job('new', { changedAt: ago(1) }),
      job('old', { changedAt: ago(9) }),
      job('asked', { changedAt: ago(1), detail: { state: 'not_needed' } }),
      job('done', { detail: { state: 'fetched' } }),
    ];
    expect(textsToFetch(jobs, new Set(['asked'])).map((j) => j.jobId)).toEqual([
      'asked',
      'old',
      'new',
    ]);
  });

  it('counts the open jobs still waiting', () => {
    expect(
      textsWanted([
        job('a'),
        job('b', { detail: { state: 'fetched' } }),
        job('c', { closedAt: ago(1), ttl: 1 }),
      ]),
    ).toBe(1);
  });

  it('settles a request once this visit stored or found no text for it, or its job is gone', () => {
    const jobs = new Map(
      [
        job('fetched', { detail: { state: 'fetched' } }),
        job('waiting'),
        job('closed', { closedAt: ago(1), ttl: 1 }),
        job('404'),
      ].map((j) => [j.jobId, j]),
    );
    expect(
      requestsDone(
        ['fetched', 'waiting', 'closed', 'missing', '404', 'stored'],
        jobs,
        new Set(['404', 'stored']),
      ),
    ).toEqual(['closed', 'missing', '404', 'stored']);
  });
});

describe('a job once its description is stored (#381)', () => {
  const TEXT = 'We use Python and AWS.\nContact Jane Doe for details.';

  it('hashes the text as the site gave it, and reads the facts from the scrubbed text', () => {
    const stored = storedText(TEXT);
    const described = describedJob(job('a', { facets: { skills: ['Old'] } }), TEXT, stored);
    expect(stored).toBe('We use Python and AWS.');
    expect(described).toMatchObject({
      descriptionHash: descriptionHash(TEXT),
      facets: { skills: ['Python', 'AWS'] },
      detail: { state: 'fetched' },
      // A text is no change of the listing.
      changedAt: ago(5),
      rev: 4,
    });
  });

  it('keeps a given rev (a job this visit is already writing), and drops facts it has none of', () => {
    const described = describedJob(
      job('a', { field: 'unclassified', facets: { skills: ['Old'] } }),
      TEXT,
      storedText(TEXT),
      3,
    );
    expect(described.rev).toBe(3);
    expect(described).not.toHaveProperty('facets');
  });

  it('stores at most 32,000 characters, the cut’s mark included', () => {
    expect(storedText(`${'x'.repeat(32_000)}…`)).toHaveLength(32_000);
    expect(storedText('short')).toBe('short');
    // A 32,000-character line through the scrubber: about a second alone, more under load.
  }, 20_000);

  it('waits no more for a posting that is gone', () => {
    expect(goneTextJob(job('a'), NOW)).toMatchObject({
      detail: { state: 'not_needed', goneAt: NOW.toISOString() },
      rev: 4,
      changedAt: ago(5),
    });
  });

  it('after a launch, marks the launched field’s open jobs that never wanted their text', () => {
    const launched = (field: string, countries: readonly string[]) =>
      field === 'it' && countries.includes('US');
    const marked = launchedTexts(
      [
        job('yes', { detail: { state: 'not_needed' }, countries: ['US'] }),
        job('other-country', { detail: { state: 'not_needed' }, countries: ['IN'] }),
        job('other-field', {
          detail: { state: 'not_needed' },
          field: 'unclassified',
          countries: ['US'],
        }),
        job('gone', { detail: { state: 'not_needed', goneAt: ago(1) }, countries: ['US'] }),
        job('given-up', {
          detail: { state: 'not_needed', triedAt: ago(1), tries: 3 },
          countries: ['US'],
        }),
        job('closed', {
          detail: { state: 'not_needed' },
          countries: ['US'],
          closedAt: ago(1),
          ttl: 1,
        }),
        job('has-text', { detail: { state: 'fetched' }, countries: ['US'], facets: {} }),
        // Fetched with no facts read for its field (it moved in while IT was not launched).
        job('no-facts', { detail: { state: 'fetched' }, countries: ['US'] }),
        // A failed request's try alone does not keep it out; a given-up one does.
        job('tried-once', { detail: { state: 'fetched', tries: 1 }, countries: ['US'] }),
        job('given-up-fetched', { detail: { state: 'fetched', tries: 3 }, countries: ['US'] }),
      ],
      launched,
    );
    expect(marked.map((j) => [j.jobId, j.detail, j.rev])).toEqual([
      ['yes', { state: 'wanted' }, 4],
      ['no-facts', { state: 'wanted', kept: true }, 4],
      ['tried-once', { state: 'wanted', kept: true, tries: 1 }, 4],
    ]);
  });

  it('keeps `{}` for a text that states no facts of a field that reads them', () => {
    expect(describedJob(job('a'), 'Nothing here.', 'Nothing here.').facets).toEqual({});
    expect(
      describedJob(job('b', { field: 'unclassified' }), 'Nothing.', 'Nothing.'),
    ).not.toHaveProperty('facets');
  });

  it('counts one try for a posting failed twice at one visit’s time (a delivery again)', () => {
    const once = triedTextJob(job('a'), NOW);
    expect(once?.detail.tries).toBe(1);
    expect(once === undefined ? undefined : triedTextJob(once, NOW)?.detail.tries).toBe(1);
    // An uncounted failure first (a host fault) never hides a counted one at the same time.
    const fault = triedTextJob(job('b'), NOW, false);
    expect(fault === undefined ? undefined : triedTextJob(fault, NOW)?.detail.tries).toBe(1);
    // An uncounted failure never gives up a job, even at its last try.
    expect(
      triedTextJob(job('c', { detail: { state: 'wanted', tries: 3 } }), NOW, false),
    ).toBeDefined();
    const later = new Date(NOW.getTime() + 86_400_000);
    expect(once === undefined ? undefined : triedTextJob(once, later)?.detail.tries).toBe(2);
    // The host's uncounted failure a millisecond before the visit's time, ours two.
    expect(fault?.detail.triedAt).toBe(new Date(NOW.getTime() - 1).toISOString());
    expect(triedTextJob(job('d'), NOW, false, true)?.detail.triedAt).toBe(
      new Date(NOW.getTime() - 2).toISOString(),
    );
  });
});

describe('a new field’s facts from the stored text (#517)', () => {
  const kept = (id: string, over: Partial<CatalogJob> = {}) =>
    job(id, {
      descriptionHash: 'h',
      detail: { state: 'wanted', kept: true, triedAt: ago(3), tries: 1 },
      ...over,
    });

  it('reads them from the file, never the posting: `kept` jobs are not fetched', () => {
    const jobs = [
      kept('b'),
      kept('a', { changedAt: ago(6) }),
      kept('closed', { closedAt: ago(1) }),
      job('plain'),
      job('fetched', { detail: { state: 'fetched' } }),
    ];
    expect(factsToRead(jobs).map((j) => j.jobId)).toEqual(['a', 'b']);
    expect(textsToFetch(jobs, new Set()).map((j) => j.jobId)).toEqual(['plain']);
    // A person's request still reads its posting (the API asks only when it found no text).
    expect(wantsText(kept('b'), new Set(['b']))).toBe(true);
  });

  it('gives the new field’s facts and serves the text again, its tries and hash kept', () => {
    const read = factsFromFile(kept('a'), 'We use Python and AWS.');
    expect(read).toMatchObject({
      descriptionHash: 'h',
      facets: { skills: ['Python', 'AWS'] },
      detail: { state: 'fetched', triedAt: ago(3), tries: 1 },
      changedAt: ago(5),
      rev: 4,
    });
    expect(servesText(read.detail)).toBe(true);
    // A text stating none keeps `{}`: read, so a launch does not ask again.
    expect(factsFromFile(kept('a'), 'Nothing here.').facets).toEqual({});
    // A field with no facts: none, and the old field's are gone.
    const other = factsFromFile(kept('a', { field: 'unclassified', facets: { x: 1 } }), 'Python');
    expect(other).not.toHaveProperty('facets');
  });

  it('wants the posting as any other job when the file is missing, serving nothing', () => {
    const missing = factsFromFile(kept('a'), undefined);
    expect(missing.detail).toEqual({ state: 'wanted', triedAt: ago(3), tries: 1 });
    expect(servesText(missing.detail)).toBe(false);
    expect(textsToFetch([missing], new Set()).map((j) => j.jobId)).toEqual(['a']);
  });
});
