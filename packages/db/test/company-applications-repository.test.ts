import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { cooldownUntil } from '@jobdeputy/shared/applications';
import { describe, expect, it } from 'vitest';
import {
  APPLIED_KEEP_DAYS,
  CompanyApplicationsRepository,
  cooldownKeys,
  cooldownTimes,
  coolingDown,
  mergeApplied,
  type StageGuardCheck,
} from '../src/index.js';
import { fakeTable } from './fake-ddb.js';

const USER = '0f8fad5b-d9cb-469f-a165-70867728950e';
const NOW = new Date('2026-10-10T12:00:00.000Z');
const ACME = 'greenhouse:acme';
const rule = { limit: 3, days: 30 };
const apply = { stage: 'applied', from: 'new' } as const;
const undo = { stage: 'new', from: 'applied' } as const;
const job = (jobId: string, companyKey = ACME) => ({ jobId, companyKey });
/** A job just marked applied at NOW (its entry's time), as an undo reads it. */
const justApplied = (jobId: string) => ({
  ...job(jobId),
  appliedAt: NOW.toISOString(),
  stageAt: NOW.toISOString(),
});
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

const KEEP = APPLIED_KEEP_DAYS * 86_400_000;

function setup(current = rule) {
  const t = fakeTable();
  const repo = new CompanyApplicationsRepository(t.client, 'Usage');
  const guard = repo.guard(USER, async () => current);
  /** Writes the guard's items alone, as setStage's transaction would. */
  const write = async (checked: StageGuardCheck) => {
    if (!('items' in checked) || !checked.items?.length) throw new Error('no item');
    await t.client.send(new TransactWriteCommand({ TransactItems: checked.items }));
  };
  const stored = () => t.items.get(`${USER}|APPLIED#${ACME}`);
  return { t, repo, guard, write, stored };
}

describe('CompanyApplicationsRepository (#52 PR E)', () => {
  it('counts each application, refusing the fourth in 30 days with when the first ages out', async () => {
    const { guard, write, stored, repo } = setup();
    for (const [i, at] of [daysAgo(20), daysAgo(10), daysAgo(1)].entries()) {
      await write(await guard.check(job(`j${i}`), apply, new Date(at)));
    }
    expect(stored()).toMatchObject({
      type: 'company_applied',
      companyKey: ACME,
      applied: { j0: daysAgo(20), j1: daysAgo(10), j2: daysAgo(1) },
      version: 3,
      // Gone once the newest application is past the longest window an admin can set.
      ttl: Math.floor((Date.parse(daysAgo(1)) + KEEP) / 1000),
    });
    expect(await guard.check(job('j3'), apply, NOW)).toEqual({
      refuse: {
        until: new Date(Date.parse(daysAgo(20)) + 30 * 86_400_000).toISOString(),
        limit: 3,
        days: 30,
      },
    });
    // Another company is not affected.
    expect(await guard.check(job('k1', 'lever:globex'), apply, NOW)).toHaveProperty('items');
    expect(await repo.list(USER)).toEqual(
      new Map([
        [ACME, { applied: { j0: daysAgo(20), j1: daysAgo(10), j2: daysAgo(1) }, held: {} }],
      ]),
    );
  });

  it('lets the user apply again once the oldest ages out; keeps it a year for a longer window', async () => {
    const { guard, write, stored } = setup();
    for (const [i, at] of [daysAgo(400), daysAgo(40), daysAgo(29), daysAgo(2)].entries()) {
      await write(await guard.check(job(`j${i}`), apply, new Date(at)));
    }
    // j1 was 40 days ago: 2 count, so a third is allowed. j0 (400 days) is dropped.
    await write(await guard.check(job('j4'), apply, NOW));
    expect(Object.keys(stored()?.applied as object).sort()).toEqual(['j1', 'j2', 'j3', 'j4']);
    // An admin raising the window to 60 days: j1 counts again.
    const wider = setup({ limit: 3, days: 60 });
    wider.t.items.set(
      `${USER}|APPLIED#${ACME}`,
      structuredClone(stored() as Record<string, unknown>),
    );
    expect(await wider.guard.check(job('j5'), apply, NOW)).toHaveProperty('refuse');
    // Now j2, j3, j4 count: refused, until exactly 30 days after j2, when it no longer counts.
    expect(await guard.check(job('j9'), apply, NOW)).toHaveProperty('refuse');
    const later = new Date(Date.parse(daysAgo(29)) + 30 * 86_400_000);
    expect(await guard.check(job('j9'), apply, later)).toHaveProperty('items');
  });

  it('an undone apply frees its place; an undo of one not counted writes nothing', async () => {
    const { guard, write, stored } = setup();
    for (const id of ['j0', 'j1', 'j2']) await write(await guard.check(job(id), apply, NOW));
    expect(await guard.check(job('j3'), apply, NOW)).toHaveProperty('refuse');
    await write(await guard.check(justApplied('j1'), undo, NOW));
    expect(Object.keys(stored()?.applied as object).sort()).toEqual(['j0', 'j2']);
    expect(await guard.check(job('j3'), apply, NOW)).toHaveProperty('items');
    // Applied before the cooldown existed (no entry): nothing to take out.
    expect(await guard.check(job('old'), undo, NOW)).toEqual({});
  });

  it('an undo after a later stage (interviewing, then back to applied) still counts', async () => {
    const { guard, write, stored } = setup();
    for (const id of ['j0', 'j1', 'j2']) await write(await guard.check(job(id), apply, NOW));
    const moved = { ...job('j1'), appliedAt: daysAgo(3), stageAt: daysAgo(1) };
    expect(await guard.check(moved, undo, NOW)).toEqual({});
    expect(Object.keys(stored()?.applied as object)).toHaveLength(3);
    // Straight after its apply (stageAt = appliedAt), it is taken out.
    const straight = justApplied('j1');
    await write(await guard.check(straight, undo, NOW));
    expect(Object.keys(stored()?.applied as object)).toHaveLength(2);
  });

  it('reads the admin rule only when applying, never for an undo', async () => {
    const { t, guard, write, stored } = setup();
    const repo = new CompanyApplicationsRepository(t.client, 'Usage');
    const failing = repo.guard(USER, async () => Promise.reject(new Error('SSM down')));
    await expect(failing.check(job('j0'), apply, NOW)).rejects.toThrow('SSM down');
    await write(await guard.check(job('j0'), apply, NOW));
    await write(await failing.check(justApplied('j0'), undo, NOW));
    expect(stored()?.applied).toEqual({});
  });

  it('a re-apply keeps the earlier application; undoing the re-apply never erases it', async () => {
    const { guard, write, stored } = setup();
    const first = daysAgo(5);
    await write(await guard.check(job('x'), apply, new Date(first)));
    // Interviewing, back to applied, then undone: the entry stays (the company saw it).
    expect(
      await guard.check({ ...job('x'), appliedAt: first, stageAt: daysAgo(3) }, undo, NOW),
    ).toEqual({});
    // Applied again: its earlier time is kept.
    await write(await guard.check(job('x'), apply, NOW));
    expect(stored()?.applied).toEqual({ x: first });
    // Undone at once (this apply's appliedAt is now): not this apply's entry, so it stays.
    const again = { ...job('x'), appliedAt: NOW.toISOString(), stageAt: NOW.toISOString() };
    expect(await guard.check(again, undo, NOW)).toEqual({});
    expect(stored()?.applied).toEqual({ x: first });
  });

  it('an item left empty expires at once (not at a 1970 time, which TTL never deletes)', async () => {
    const { guard, write, stored } = setup();
    await write(await guard.check(job('j0'), apply, NOW));
    await write(await guard.check(justApplied('j0'), undo, NOW));
    expect(stored()).toMatchObject({ applied: {}, ttl: Math.floor(NOW.getTime() / 1000) });
  });

  it('later stages leave the count alone, without reading it', async () => {
    const { t, guard } = setup();
    const reads = { n: 0 };
    const send = t.client.send.bind(t.client);
    t.client.send = (async (cmd: unknown) => {
      if (cmd instanceof GetCommand) reads.n++;
      return send(cmd as never);
    }) as typeof t.client.send;
    for (const from of ['applied', 'interviewing', 'offer'] as const) {
      expect(await guard.check(job('j0'), { stage: 'withdrawn', from }, NOW)).toEqual({});
    }
    expect(reads.n).toBe(0);
  });

  it('two applies from the same read: only one is written (the other reads again)', async () => {
    const { t, guard, write } = setup();
    await write(await guard.check(job('j0'), apply, NOW));
    await write(await guard.check(job('j1'), apply, NOW));
    const a = await guard.check(job('j2'), apply, NOW);
    const b = await guard.check(job('j3'), apply, NOW);
    await write(a);
    await expect(write(b)).rejects.toMatchObject({
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'ConditionalCheckFailed' }],
    });
    // Read again, the fourth is refused.
    expect(await guard.check(job('j3'), apply, NOW)).toHaveProperty('refuse');
    // The first write also needs the item not to exist yet.
    const fresh = setup();
    const first = await fresh.guard.check(job('j0', 'x'), apply, NOW);
    const second = await fresh.guard.check(job('j1', 'x'), apply, NOW);
    await fresh.write(first);
    await expect(fresh.write(second)).rejects.toMatchObject({
      name: 'TransactionCanceledException',
    });
    expect(t.items.size).toBe(1);
  });

  it('reads the item strongly consistently', async () => {
    const { t, guard } = setup();
    const seen: unknown[] = [];
    const send = t.client.send.bind(t.client);
    t.client.send = (async (cmd: unknown) => {
      seen.push(cmd);
      return send(cmd as never);
    }) as typeof t.client.send;
    await guard.check(job('j0'), apply, NOW);
    expect((seen[0] as GetCommand).input).toMatchObject({
      ConsistentRead: true,
      Key: { userId: USER, sk: `APPLIED#${ACME}` },
    });
  });
});

describe('a brought job matched to a catalog posting shares its cooldown (#518)', () => {
  const BROUGHT = 'name:acme';
  /** A brought job at Acme, matched to the Greenhouse board's posting. */
  const brought = (jobId: string) => ({
    jobId,
    companyKey: BROUGHT,
    catalogRef: { boardKey: ACME, jobId: 'catalog-1' },
  });
  const one = { limit: 1, days: 30 };

  it('brought, then crawled: applying to the brought job cools the board down', async () => {
    const { t, guard, write, stored } = setup(one);
    const checked = await guard.check(brought('b1'), apply, NOW);
    // Both items, in one transaction: its own employer's and the board's.
    expect('items' in checked && checked.items?.length).toBe(2);
    await write(checked);
    expect(t.items.get(`${USER}|APPLIED#${BROUGHT}`)?.applied).toEqual({ b1: NOW.toISOString() });
    expect(stored()?.applied).toEqual({ b1: NOW.toISOString() });
    // The board's crawled job is now refused.
    expect(await guard.check(job('crawled'), apply, NOW)).toHaveProperty('refuse');
  });

  it('crawled, then brought: an application at the board cools the brought job down', async () => {
    const { guard, write, stored } = setup(one);
    await write(await guard.check(job('crawled'), apply, new Date(daysAgo(1))));
    // A crawled job's apply writes its board's item only.
    expect(stored()?.applied).toEqual({ crawled: daysAgo(1) });
    expect(await guard.check(brought('b1'), apply, NOW)).toEqual({
      refuse: {
        until: new Date(Date.parse(daysAgo(1)) + 30 * 86_400_000).toISOString(),
        limit: 1,
        days: 30,
      },
    });
    // Not matched: its own employer's applications only.
    expect(await guard.check({ jobId: 'b2', companyKey: BROUGHT }, apply, NOW)).toHaveProperty(
      'items',
    );
  });

  it('an undo takes its entry out of both, and a write the board raced is tried again', async () => {
    const { t, guard, write, stored } = setup();
    await write(await guard.check(brought('b1'), apply, NOW));
    const undone = { ...brought('b1'), appliedAt: NOW.toISOString(), stageAt: NOW.toISOString() };
    await write(await guard.check(undone, undo, NOW));
    expect(t.items.get(`${USER}|APPLIED#${BROUGHT}`)?.applied).toEqual({});
    expect(stored()?.applied).toEqual({});
    // Each item keeps its own version: a stale board item fails the transaction.
    const first = await guard.check(brought('b2'), apply, NOW);
    await write(await guard.check(job('crawled'), apply, NOW));
    await expect(write(first)).rejects.toMatchObject({ name: 'TransactionCanceledException' });
  });

  it('reads the merged applications for the packet; a posting counted in both, once', async () => {
    const { repo, guard, write } = setup();
    await write(await guard.check(brought('b1'), apply, new Date(daysAgo(2))));
    await write(await guard.check(job('crawled'), apply, NOW));
    expect(await repo.getFor(USER, brought('b9'))).toEqual({
      b1: daysAgo(2),
      crawled: NOW.toISOString(),
    });
    // At its later time: the one still in the window longest.
    expect(mergeApplied([{ a: daysAgo(3) }, { a: daysAgo(1), b: NOW.toISOString() }])).toEqual({
      a: daysAgo(1),
      b: NOW.toISOString(),
    });
  });

  it('a re-apply keeps each item’s own earlier time; an item that never held it gets the new one', async () => {
    const { t, guard, write, stored } = setup();
    // Applied before its match, at its employer only, then moved on and set back.
    t.items.set(`${USER}|APPLIED#${BROUGHT}`, {
      userId: USER,
      sk: `APPLIED#${BROUGHT}`,
      applied: { b1: daysAgo(5) },
      version: 1,
    });
    await write(await guard.check(brought('b1'), apply, NOW));
    expect(t.items.get(`${USER}|APPLIED#${BROUGHT}`)?.applied).toEqual({ b1: daysAgo(5) });
    expect(stored()?.applied).toEqual({ b1: NOW.toISOString() });
    // Undone at once: the board's entry (this apply's) goes; the employer's earlier one stays.
    const undone = { ...brought('b1'), appliedAt: NOW.toISOString(), stageAt: NOW.toISOString() };
    await write(await guard.check(undone, undo, NOW));
    expect(stored()?.applied).toEqual({});
    expect(t.items.get(`${USER}|APPLIED#${BROUGHT}`)?.applied).toEqual({ b1: daysAgo(5) });
  });

  it('keys: the board’s own key; none on Workday’s shared host (#400)', () => {
    expect(cooldownKeys(brought('b1'))).toEqual([BROUGHT, ACME]);
    expect(cooldownKeys(job('crawled'))).toEqual([ACME]);
    // A crawled job's own catalogRef adds nothing: only a brought job's match does.
    expect(cooldownKeys({ ...job('c'), catalogRef: { boardKey: 'lever:acme' } })).toEqual([ACME]);
    // A crawl's key there leaves out the tenant, so it could be another employer's too.
    expect(
      cooldownKeys({
        companyKey: BROUGHT,
        catalogRef: { boardKey: 'workday:wd1.myworkdaysite.com/acme/careers' },
      }),
    ).toEqual([BROUGHT]);
    expect(
      cooldownKeys({
        companyKey: BROUGHT,
        catalogRef: { boardKey: 'workday:acme.wd5.myworkdayjobs.com/external' },
      }),
    ).toEqual([BROUGHT, 'workday:acme.wd5.myworkdayjobs.com/external']);
  });
});

describe('a reserved packet holds the cooldown (#529)', () => {
  const hold = (jobId: string, expiresAt = '2026-10-10T13:00:00.000Z') => ({
    jobId,
    reservedAt: NOW.toISOString(),
    expiresAt,
  });
  const LATER = new Date('2026-10-10T12:30:00.000Z');
  /** #531: a hold to 13:00 counts as an application 30 days before then. */
  const HOLD_COUNTED = new Date(
    Date.parse('2026-10-10T13:00:00.000Z') - 30 * 86_400_000,
  ).toISOString();

  it('a hold written at the version read: a second one on the same read fails', async () => {
    const { t, repo, stored } = setup();
    const read = await repo.readFor(USER, job('j1'));
    const first = repo.holdItems(USER, read, 'A1', hold('j1'), NOW);
    const second = repo.holdItems(USER, read, 'A2', hold('j2'), NOW);
    await t.client.send(new TransactWriteCommand({ TransactItems: first }));
    await expect(
      t.client.send(new TransactWriteCommand({ TransactItems: second })),
    ).rejects.toMatchObject({ name: 'TransactionCanceledException' });
    expect(stored()).toMatchObject({ applied: {}, held: { A1: hold('j1') }, version: 1 });
    // Kept at least until the hold ends, though nothing is applied yet.
    expect(stored()?.ttl).toBe(Date.parse(hold('j1').expiresAt) / 1000);
    // Read again, the other job's running hold counts (#531: at its end less the window, so the
    // cooldown it makes ends when it does); its own never does.
    const again = (await repo.readFor(USER, job('j2'))).map((r) => r.current);
    expect(cooldownTimes(again, 'j2', LATER, 30)).toEqual([HOLD_COUNTED]);
    expect(cooldownTimes(again, 'j1', LATER, 30)).toEqual([]);
    // Past its expiresAt it no longer counts, with no sweep.
    expect(cooldownTimes(again, 'j2', new Date(hold('j1').expiresAt), 30)).toEqual([]);
  });

  it('applying ends its own hold; the others’ running ones stay, ended ones go', async () => {
    const { t, repo, guard, write, stored } = setup();
    const holdFor = async (autoApplyId: string, h: ReturnType<typeof hold>) => {
      const read = await repo.readFor(USER, job(h.jobId));
      await t.client.send(
        new TransactWriteCommand({
          TransactItems: repo.holdItems(USER, read, autoApplyId, h, NOW),
        }),
      );
    };
    await holdFor('A1', hold('j1'));
    // The same job reserved again (A1b): both its holds end with its apply.
    await holdFor('A1b', hold('j1'));
    await holdFor('A2', hold('j2'));
    await holdFor('A3', hold('j3', '2026-10-10T12:10:00.000Z'));
    await write(await guard.check(job('j1'), apply, LATER));
    expect(stored()).toMatchObject({ applied: { j1: LATER.toISOString() }, version: 5 });
    // j3's ran out at 12:10: dropped; j2's runs to 13:00: kept.
    expect(stored()?.held).toEqual({ A2: hold('j2') });
    // An undo (j1 undone at once) keeps the running holds too.
    const undone = { ...job('j1'), appliedAt: LATER.toISOString(), stageAt: LATER.toISOString() };
    await write(await guard.check(undone, undo, LATER));
    expect(stored()).toMatchObject({ applied: {}, held: { A2: hold('j2') } });
  });

  it('an undo keeps the other jobs’ running holds, and takes out only its own entry', async () => {
    const { t, repo, guard, write, stored } = setup();
    await write(await guard.check(job('j1'), apply, NOW));
    const read = await repo.readFor(USER, job('j2'));
    await t.client.send(
      new TransactWriteCommand({
        TransactItems: repo.holdItems(USER, read, 'A2', hold('j2'), NOW),
      }),
    );
    await write(await guard.check(justApplied('j1'), undo, LATER));
    expect(stored()).toMatchObject({ applied: {}, held: { A2: hold('j2') }, version: 3 });
    // The hold still counts against another job of the company.
    const items = (await repo.readFor(USER, job('j3'))).map((r) => r.current);
    expect(cooldownTimes(items, 'j3', LATER, 30)).toEqual([HOLD_COUNTED]);
  });

  describe('#531: a stage change records an application already made, whatever packet is out', () => {
    /** One place left at Acme, then j1's automatic packet out (A1, to 13:00). */
    async function packetOut() {
      const s = setup();
      await s.write(await s.guard.check(job('x'), apply, new Date(daysAgo(20))));
      await s.write(await s.guard.check(job('y'), apply, new Date(daysAgo(10))));
      const read = await s.repo.readFor(USER, job('j1'));
      await s.t.client.send(
        new TransactWriteCommand({
          TransactItems: s.repo.holdItems(USER, read, 'A1', hold('j1'), NOW),
        }),
      );
      return s;
    }

    it('a manual record at the employer while another job’s packet is out succeeds, keeping the hold', async () => {
      const { guard, write, stored } = await packetOut();
      await write(await guard.check(job('j2'), apply, LATER));
      expect(stored()?.applied).toHaveProperty('j2', LATER.toISOString());
      expect(stored()?.held).toEqual({ A1: hold('j1') });
      // Three real applications now: the next record is refused, as before.
      expect(await guard.check(job('j3'), apply, LATER)).toHaveProperty('refuse');
    });

    it('a manual record at the limit because of real applications is still refused', async () => {
      const { guard, write } = await packetOut();
      await write(await guard.check(job('z'), apply, new Date(daysAgo(5))));
      expect(await guard.check(job('j2'), apply, LATER)).toEqual({
        refuse: {
          until: new Date(Date.parse(daysAgo(20)) + 30 * 86_400_000).toISOString(),
          limit: 3,
          days: 30,
        },
      });
    });

    it('the job holding the packet can still be applied to by hand, which ends its hold', async () => {
      const { guard, write, stored } = await packetOut();
      await write(await guard.check(job('j1'), apply, LATER));
      expect(stored()?.applied).toHaveProperty('j1', LATER.toISOString());
      expect(stored()).not.toHaveProperty('held');
    });

    it('Matches’ count: the hold counts while it runs, never for its own job, and not past its hour', async () => {
      const { repo } = await packetOut();
      const items = [...(await repo.list(USER)).values()];
      const until = (jobId: string, at: Date) =>
        cooldownUntil(cooldownTimes(items, jobId, at, 30), at, 3, 30);
      expect(until('j2', LATER)).toBe(hold('j1').expiresAt);
      expect(until('j1', LATER)).toBeUndefined();
      expect(until('j2', new Date(hold('j1').expiresAt))).toBeUndefined();
    });

    it('#539: a cooldown only the hold makes is held; its own job is not cooling at all', async () => {
      const { repo } = await packetOut();
      const items = [...(await repo.list(USER)).values()];
      expect(coolingDown(items, 'j2', LATER, rule)).toEqual({
        until: hold('j1').expiresAt,
        reason: 'held',
      });
      expect(coolingDown(items, 'j1', LATER, rule)).toBeUndefined();
      expect(coolingDown(items, 'j2', new Date(hold('j1').expiresAt), rule)).toBeUndefined();
    });

    it('#539: real applications at the limit are the limit, with or without a hold running', async () => {
      const { guard, write, repo } = await packetOut();
      await write(await guard.check(job('z'), apply, new Date(daysAgo(5))));
      const items = [...(await repo.list(USER)).values()];
      // Three applications and j1's packet: the limit, until the oldest ages out.
      const limitEnds = new Date(Date.parse(daysAgo(20)) + 30 * 86_400_000).toISOString();
      expect(coolingDown(items, 'j2', LATER, rule)).toEqual({ until: limitEnds, reason: 'limit' });
      // j1's own packet never counts: the applications alone still reach the limit.
      expect(coolingDown(items, 'j1', LATER, rule)).toEqual({ until: limitEnds, reason: 'limit' });
      // Once the hold's hour is over, the applications alone: still the limit.
      expect(coolingDown(items, 'j2', new Date(hold('j1').expiresAt), rule)).toEqual({
        until: limitEnds,
        reason: 'limit',
      });
      // One of them, the job's own entry, never counts: two applications and the hold are held.
      expect(coolingDown(items, 'z', LATER, rule)).toEqual({
        until: hold('j1').expiresAt,
        reason: 'held',
      });
    });

    it('a packet reserved between the read and the write fails the apply’s version: read again, recorded with the hold kept', async () => {
      const { t, repo, guard } = setup();
      await guard.check(job('x'), apply, new Date(daysAgo(20))).then(async (c) => {
        if ('items' in c && c.items)
          await t.client.send(new TransactWriteCommand({ TransactItems: c.items }));
      });
      await guard.check(job('y'), apply, new Date(daysAgo(10))).then(async (c) => {
        if ('items' in c && c.items)
          await t.client.send(new TransactWriteCommand({ TransactItems: c.items }));
      });
      // The apply reads first; then a packet for j1 is reserved on its own read.
      const checked = await guard.check(job('j2'), apply, LATER);
      const read = await repo.readFor(USER, job('j1'));
      await t.client.send(
        new TransactWriteCommand({
          TransactItems: repo.holdItems(USER, read, 'A1', hold('j1'), NOW),
        }),
      );
      if (!('items' in checked) || !checked.items) throw new Error('no item');
      await expect(
        t.client.send(new TransactWriteCommand({ TransactItems: checked.items })),
      ).rejects.toMatchObject({ name: 'TransactionCanceledException' });
      // setStage reads again: recorded, and the packet's hold kept.
      const again = await guard.check(job('j2'), apply, LATER);
      if (!('items' in again) || !again.items) throw new Error('no item');
      await t.client.send(new TransactWriteCommand({ TransactItems: again.items }));
      expect(t.items.get(`${USER}|APPLIED#${ACME}`)).toMatchObject({
        applied: { j2: LATER.toISOString() },
        held: { A1: hold('j1') },
      });
    });

    it('Matches reads the holds with the applications', async () => {
      const { repo } = await packetOut();
      const listed = await repo.list(USER);
      expect(listed.get(ACME)?.held).toEqual({ A1: hold('j1') });
      // An item with a hold alone is listed too.
      const only = setup();
      const read = await only.repo.readFor(USER, job('j1', 'lever:globex'));
      await only.t.client.send(
        new TransactWriteCommand({
          TransactItems: only.repo.holdItems(USER, read, 'A1', hold('j1'), NOW),
        }),
      );
      expect((await only.repo.list(USER)).get('lever:globex')).toEqual({
        applied: {},
        held: { A1: hold('j1') },
      });
    });
  });

  it('a released hold frees the company; only its own reservation’s, and at most 3 tries', async () => {
    const { t, repo, stored } = setup();
    const read = await repo.readFor(USER, job('j1'));
    await t.client.send(
      new TransactWriteCommand({
        TransactItems: repo.holdItems(USER, read, 'A1', hold('j1'), NOW),
      }),
    );
    // Another reservation (A9, of the same job or not) frees nothing.
    expect(await repo.releaseHold(USER, [ACME], 'A9', LATER)).toBe(0);
    expect(stored()?.held).toEqual({ A1: hold('j1') });
    expect(await repo.releaseHold(USER, [ACME], 'A1', LATER)).toBe(1);
    expect(stored()).not.toHaveProperty('held');
    expect(stored()?.version).toBe(2);
    // A company with no item: nothing to free.
    expect(await repo.releaseHold(USER, ['lever:none'], 'A1', LATER)).toBe(0);

    // Changed by another write before every try: it gives up after 3, leaving it to its hour.
    const busy = setup();
    const busyRead = await busy.repo.readFor(USER, job('j1'));
    await busy.t.client.send(
      new TransactWriteCommand({
        TransactItems: busy.repo.holdItems(USER, busyRead, 'A1', hold('j1'), NOW),
      }),
    );
    let writes = 0;
    busy.t.hooks.beforePut = () => {
      writes++;
      const item = busy.stored();
      if (item)
        busy.t.items.set(`${USER}|APPLIED#${ACME}`, { ...item, version: Number(item.version) + 1 });
    };
    expect(await busy.repo.releaseHold(USER, [ACME], 'A1', LATER)).toBe(0);
    expect(writes).toBe(3);
  });
});
