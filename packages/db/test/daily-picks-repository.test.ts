import { describe, expect, it, vi } from 'vitest';
import { DailyPicksRepository, type PickToSave } from '../src/daily-picks-repository.js';
import { cachedDailyPicksSwitch } from '../src/daily-picks-switch.js';
import { PreferencesRepository } from '../src/preferences-repository.js';
import { picksTables } from './picks-tables.js';

const USER = '00000000-0000-4000-8000-000000000001';
const DAY = '2026-12-20';
const NOW = new Date('2026-12-20T08:36:00.000Z');
const audit = (id: string) => ({
  table: 'audit',
  entry: {
    auditId: id,
    name: 'picks.saved',
    entity: { type: 'picks', id: DAY },
    actor: 'system' as const,
    summary: 'Daily picks saved to Matches: 1',
  },
});
const pick = (id: string, over: Partial<PickToSave> = {}): PickToSave => ({
  posting: {
    jobId: id,
    dedupeKey: `ats:greenhouse:${id}:1`,
    title: 'Backend Engineer',
    jobUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    companyKey: `greenhouse:${id}`,
    locations: [],
    contentHash: 'h',
    extraction: { method: 'catalog', version: 1 },
    origin: 'catalog',
    catalogRef: { boardKey: `greenhouse:${id}`, jobId: id },
    postedAt: '2026-12-18',
    employerSponsorRead: true,
  },
  filter: {
    state: 'candidate',
    roleIds: ['R1'],
    reasons: ['title_match'],
    priority: 60,
    version: 4,
  },
  employers: [`board:greenhouse:${id}`, `name:${id}`],
  company: { shown: {}, version: 0 },
  ...over,
});
function setUp() {
  const tables = picksTables();
  const repo = new DailyPicksRepository(tables.client, { usage: 'usage', jobs: 'jobs' }, () => NOW);
  return { ...tables, repo };
}

describe('DailyPicksRepository (#551)', () => {
  it('saves the day, the job, its place in Matches and the audit entry together', async () => {
    const { repo, of } = setUp();
    const saved = await repo.save(
      USER,
      DAY,
      [pick('a', { role: 'Backend Engineer', pay: 'meets', readAt: '2026-12-20T07:10:00.000Z' })],
      { stoppedEarly: false, audit: audit('1') },
    );
    expect(saved).toBe('saved');
    const [job] = of('jobs');
    expect(job).toMatchObject({
      userId: USER,
      jobId: 'a',
      type: 'job',
      status: 'new',
      origin: 'catalog',
      pickedOn: DAY,
      limitState: 'counted',
      lastReadAt: '2026-12-20T07:10:00.000Z',
      schemaVersion: 1,
    });
    // Fields that only steer a crawl's save are not stored, nor any text (#517).
    for (const name of ['employerSponsorRead', 'description', 'sourceIds', 'ttl']) {
      expect(job).not.toHaveProperty(name);
    }
    expect(of('usage')).toEqual([
      expect.objectContaining({
        sk: 'PICKS#2026-12-20',
        jobs: [
          {
            jobId: 'a',
            role: 'Backend Engineer',
            pay: 'meets',
            employers: ['board:greenhouse:a', 'name:a'],
          },
        ],
        ttl: NOW.getTime() / 1000 + 365 * 86_400,
      }),
      expect.objectContaining({
        sk: 'COMPANY#greenhouse:a',
        shown: { a: { p: 60, t: '2026-12-18' } },
        version: 1,
      }),
    ]);
    expect(of('audit')).toHaveLength(1);
    expect(await repo.isDone(USER, DAY)).toBe(true);
    expect(await repo.isDone(USER, '2026-12-21')).toBe(false);
  });

  it('remembers a title that only has the role’s words, to rank the company’s jobs (#760)', async () => {
    const { repo, of } = setUp();
    const words = pick('a');
    await repo.save(USER, DAY, [{ ...words, filter: { ...words.filter, wordsOnly: true } }], {
      stoppedEarly: false,
      audit: audit('1'),
    });
    expect(of('usage')).toContainEqual(
      expect.objectContaining({
        sk: 'COMPANY#greenhouse:a',
        shown: { a: { p: 60, w: true, t: '2026-12-18' } },
      }),
    );
  });

  it('keeps a day without picks as done, with no audit entry', async () => {
    const { repo, of } = setUp();
    expect(await repo.save(USER, DAY, [], { stoppedEarly: true, audit: audit('1') })).toBe('saved');
    expect(await repo.latest(USER)).toEqual({
      day: DAY,
      jobs: [],
      stoppedEarly: true,
      createdAt: NOW.toISOString(),
    });
    expect(of('audit')).toEqual([]);
  });

  it('changes nothing on a day already saved', async () => {
    const { repo, items } = setUp();
    await repo.save(USER, DAY, [pick('a')], { stoppedEarly: false, audit: audit('1') });
    const before = structuredClone([...items]);
    expect(
      await repo.save(USER, DAY, [pick('b')], { stoppedEarly: false, audit: audit('2') }),
    ).toBe('day_done');
    expect([...items]).toEqual(before);
  });

  it('saves nothing when one job is there already, or a company changed', async () => {
    const { repo, items, set } = setUp();
    set('jobs', { userId: USER, jobId: 'a', status: 'applied' });
    set('usage', { userId: USER, sk: 'COMPANY#greenhouse:b', version: 2, shown: {} });
    const before = structuredClone([...items]);
    const options = { stoppedEarly: false, audit: audit('1') };
    expect(await repo.save(USER, DAY, [pick('c'), pick('a')], options)).toBe('changed');
    expect(
      await repo.save(USER, DAY, [pick('b', { company: { shown: {}, version: 1 } })], options),
    ).toBe('changed');
    expect([...items]).toEqual(before);
  });

  it('keeps the company’s other shown jobs', async () => {
    const { repo, items, set } = setUp();
    set('usage', { userId: USER, sk: 'COMPANY#greenhouse:a', version: 2, shown: { x: { p: 1 } } });
    await repo.save(USER, DAY, [pick('a', { company: { shown: { x: { p: 1 } }, version: 2 } })], {
      stoppedEarly: false,
      audit: audit('1'),
    });
    expect(items.get(`usage|${USER}|COMPANY#greenhouse:a`)).toMatchObject({
      version: 3,
      shown: { x: { p: 1 }, a: { p: 60, t: '2026-12-18' } },
    });
  });

  it('gives the newest day, and every day’s picks before, with their employers', async () => {
    const { repo, set } = setUp();
    expect(await repo.latest(USER)).toBeUndefined();
    await repo.save(USER, '2026-12-19', [pick('a')], { stoppedEarly: false, audit: audit('1') });
    await repo.save(USER, DAY, [pick('b')], { stoppedEarly: false, audit: audit('2') });
    expect((await repo.latest(USER))?.day).toBe(DAY);
    // A day saved before the names were kept.
    set('usage', { userId: USER, sk: 'PICKS#2026-12-01', jobs: [{ jobId: 'old' }] });
    expect((await repo.pickedBefore(USER)).sort((x, y) => x.day.localeCompare(y.day))).toEqual([
      { day: '2026-12-01', jobs: [{ jobId: 'old' }] },
      { day: '2026-12-19', jobs: [{ jobId: 'a', employers: ['board:greenhouse:a', 'name:a'] }] },
      { day: DAY, jobs: [{ jobId: 'b', employers: ['board:greenhouse:b', 'name:b'] }] },
    ]);
  });

  it('passes on an error that is no answer', async () => {
    const client = { send: vi.fn().mockRejectedValue(new Error('down')) };
    const repo = new DailyPicksRepository(client as never, { usage: 'usage', jobs: 'jobs' });
    await expect(
      repo.save(USER, DAY, [], { stoppedEarly: false, audit: audit('1') }),
    ).rejects.toThrow('down');
  });
});

describe('the daily picks switch (#551)', () => {
  it('reads as off when missing, not JSON, or invalid', async () => {
    for (const raw of [undefined, 'yes', '{"enabled":"yes"}', '{"enabled":true,"who":"all"}']) {
      expect(await cachedDailyPicksSwitch(async () => raw)()).toEqual({
        enabled: false,
        audience: 'premium',
      });
    }
  });

  it('throws while it cannot be read, and reads again on the next call', async () => {
    const read = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('throttled'))
      .mockResolvedValue('{"enabled":true}');
    const setting = cachedDailyPicksSwitch(read);
    await expect(setting()).rejects.toThrow('throttled');
    expect(await setting()).toEqual({ enabled: true, audience: 'premium' });
  });

  it('is kept for 5 minutes', async () => {
    let at = 0;
    const read = vi.fn(async () => '{"enabled":true,"audience":"premium"}');
    const setting = cachedDailyPicksSwitch(read, () => at);
    await setting();
    at = 4 * 60_000;
    await setting();
    expect(read).toHaveBeenCalledTimes(1);
    at = 5 * 60_000;
    await setting();
    expect(read).toHaveBeenCalledTimes(2);
  });
});

describe('who has an active role (#551)', () => {
  it('reads every page, and names each person once', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce({
        Items: [{ userId: 'a' }, { userId: 'b' }],
        LastEvaluatedKey: { k: 1 },
      })
      .mockResolvedValueOnce({ Items: [{ userId: 'b' }] });
    const repo = new PreferencesRepository({ send } as never, 'preferences');
    expect([...(await repo.peopleWithActiveRole())]).toEqual(['a', 'b']);
    // Only active roles, and nothing of them but whose they are.
    expect(send.mock.calls[0]?.[0].input).toMatchObject({
      FilterExpression: 'begins_with(sk, :p) AND #active = :yes',
      ExpressionAttributeValues: { ':p': 'ROLE#', ':yes': true },
      ProjectionExpression: 'userId',
    });
    expect(send.mock.calls[1]?.[0].input.ExclusiveStartKey).toEqual({ k: 1 });
  });
});
