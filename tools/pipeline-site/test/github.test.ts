import { describe, expect, it } from 'vitest';
import { GitHubClient, RateLimited, type Store } from '../src/github.js';

// #169: the live site's GitHub client: ETags, 304s, and the unauthenticated allowance.

const NOW = 1_800_000_000_000;

interface Call {
  url: string;
  headers: Record<string, string>;
}

function fakeFetch(answers: Response[]): { fetch: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next;
  }) as unknown as typeof fetch;
  return { fetch: fetchFn, calls };
}

const limits = (remaining: number, resetIn = 1_800) => ({
  'x-ratelimit-limit': '60',
  'x-ratelimit-remaining': String(remaining),
  'x-ratelimit-reset': String(NOW / 1000 + resetIn),
});

const ok = (body: unknown, etag: string, remaining = 59) =>
  new Response(JSON.stringify(body), { status: 200, headers: { etag, ...limits(remaining) } });
const notModified = (remaining: number) =>
  new Response(null, { status: 304, headers: limits(remaining) });

function memoryStore(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

describe('GitHubClient', () => {
  it('sends the ETag back and serves a 304 from its copy', async () => {
    const { fetch, calls } = fakeFetch([ok({ n: 1 }, 'W/"one"', 59), notModified(58)]);
    const client = new GitHubClient({ fetch, now: () => NOW });
    expect(await client.get('/x')).toEqual({ data: { n: 1 }, changed: true });
    expect(calls[0]?.headers['If-None-Match']).toBeUndefined();
    expect(await client.get('/x')).toEqual({ data: { n: 1 }, changed: false });
    expect(calls[1]?.headers['If-None-Match']).toBe('W/"one"');
    expect(client.budget()).toEqual({ limit: 60, remaining: 58, resetAt: NOW + 1_800_000 });
  });

  it('keeps answers across visits, and survives a broken store', async () => {
    const store = memoryStore();
    const first = new GitHubClient({ fetch: fakeFetch([ok([1, 2], 'W/"e"')]).fetch, store });
    await first.get('/list');
    const { fetch, calls } = fakeFetch([notModified(57)]);
    const second = new GitHubClient({ fetch, store });
    expect(second.peek('/list')).toEqual([1, 2]);
    expect((await second.get('/list')).data).toEqual([1, 2]);
    expect(calls[0]?.headers['If-None-Match']).toBe('W/"e"');

    const broken: Store = {
      getItem: () => '{not json',
      setItem: () => {
        throw new Error('quota');
      },
    };
    const third = new GitHubClient({ fetch: fakeFetch([ok([3], 'W/"f"')]).fetch, store: broken });
    expect(third.peek('/list')).toBeUndefined();
    expect((await third.get('/list')).data).toEqual([3]);
  });

  it('holds an answer for this visit only when asked not to keep it', async () => {
    const store = memoryStore();
    const { fetch, calls } = fakeFetch([ok([1], 'W/"p2"'), notModified(57)]);
    const client = new GitHubClient({ fetch, store });
    await client.get('/runs?page=2', { keep: false });
    expect(store.data.size).toBe(0);
    // Still answered from its copy on a 304 during the visit.
    expect(await client.get('/runs?page=2', { keep: false })).toEqual({
      data: [1],
      changed: false,
    });
    expect(calls[1]?.headers['If-None-Match']).toBe('W/"p2"');
  });

  it('stops at the limit until it resets, without asking again', async () => {
    const limited = new Response('{"message":"API rate limit exceeded"}', {
      status: 403,
      headers: limits(0, 600),
    });
    const { fetch, calls } = fakeFetch([limited]);
    const client = new GitHubClient({ fetch, now: () => NOW });
    await expect(client.get('/x')).rejects.toEqual(new RateLimited(NOW + 600_000));
    await expect(client.get('/x')).rejects.toBeInstanceOf(RateLimited);
    expect(calls).toHaveLength(1);
  });

  it('honours Retry-After (the secondary limit)', async () => {
    const slow = new Response('', { status: 429, headers: { 'retry-after': '90', ...limits(20) } });
    const client = new GitHubClient({ fetch: fakeFetch([slow]).fetch, now: () => NOW });
    await expect(client.get('/x')).rejects.toEqual(new RateLimited(NOW + 90_000));
  });

  it('reports other failures as errors', async () => {
    const client = new GitHubClient({
      fetch: fakeFetch([new Response('', { status: 500, headers: limits(50) })]).fetch,
    });
    await expect(client.get('/x')).rejects.toThrow('GitHub answered 500');
  });

  it("spreads what's left of the hour, never faster than every 10 seconds", async () => {
    const delay = async (remaining: number, resetIn: number) => {
      const answer = new Response('{}', {
        status: 200,
        headers: { etag: 'W/"x"', ...limits(remaining, resetIn) },
      });
      const client = new GitHubClient({ fetch: fakeFetch([answer]).fetch, now: () => NOW });
      await client.get('/x');
      return client.nextDelay();
    };
    expect(new GitHubClient({ fetch: fakeFetch([]).fetch }).nextDelay()).toBe(10_000);
    expect(await delay(59, 3_600)).toBe(3_600_000 / 55); // about one a minute
    expect(await delay(600, 3_600)).toBe(10_000); // plenty left: the floor
    expect(await delay(3, 300)).toBe(301_000); // reserve reached: wait for the reset
    expect(await delay(9, 600)).toBe(3 * 60_000); // under 10 left: at most one every 3 minutes
    expect(await delay(8, 60)).toBe(61_000); // ... or until the reset, if that's sooner
  });
});
