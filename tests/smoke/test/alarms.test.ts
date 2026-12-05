import { describe, expect, it } from 'vitest';
import {
  type Alarm,
  type AlarmsDeps,
  checkAlarms,
  MAX_READ_FAILURES,
  parseMinutes,
  parseSince,
} from '../src/alarms.js';

// #169 (decision 0030): the release gate (one look) and the watch after a deploy (a look a
// minute), against a fake clock and fake alarms.

const STACK = 'jobdeputy-dev-iad';

function fake(looks: (readonly Alarm[] | Error)[]) {
  let t = 0;
  const prefixes: string[] = [];
  const sleeps: number[] = [];
  let i = 0;
  const deps: AlarmsDeps = {
    async alarms(prefix) {
      prefixes.push(prefix);
      const next = looks[Math.min(i, looks.length - 1)];
      i += 1;
      if (next instanceof Error) throw next;
      return next ?? [];
    },
    async sleep(ms) {
      sleeps.push(ms);
      t += ms;
    },
    now: () => t,
  };
  return { deps, prefixes, sleeps, calls: () => i };
}

const ok = (name: string): Alarm => ({ name: `${STACK}-${name}`, state: 'OK' });
const firing = (name: string): Alarm => ({
  name: `${STACK}-${name}`,
  state: 'ALARM',
  reason: 'Threshold Crossed',
});
const denied = () => Object.assign(new Error('not authorized'), { name: 'AccessDenied' });

describe('checkAlarms (#169)', () => {
  it('passes the gate with one look when nothing is in ALARM, by the stack name and a dash', async () => {
    const f = fake([
      [ok('ApiServerErrorAlarm'), { name: `${STACK}-Other`, state: 'INSUFFICIENT_DATA' }],
    ]);
    const result = await checkAlarms({ stack: STACK, minutes: 0 }, f.deps);
    expect(result).toEqual({ ok: true, looks: 1, alarms: 2, earlier: [] });
    expect(f.prefixes).toEqual(['jobdeputy-dev-iad-']);
    expect(f.sleeps).toEqual([]);
  });

  it('fails the gate on any alarm of the stack in ALARM, naming it', async () => {
    const f = fake([[ok('A'), firing('ApiServerErrorAlarm')]]);
    const result = await checkAlarms({ stack: STACK, minutes: 0 }, f.deps);
    expect(result).toEqual({ ok: false, firing: [firing('ApiServerErrorAlarm')] });
  });

  it("ignores another stack's alarm that a prefix might reach", async () => {
    const f = fake([[{ name: 'jobdeputy-dev-pr12-iad-ApiServerErrorAlarm', state: 'ALARM' }]]);
    const result = await checkAlarms({ stack: STACK, minutes: 0 }, f.deps);
    expect(result).toEqual({ ok: true, looks: 1, alarms: 0, earlier: [] });
  });

  it('watches once a minute for the whole window, then passes', async () => {
    const f = fake([[ok('A')]]);
    const result = await checkAlarms({ stack: STACK, minutes: 3 }, f.deps);
    expect(result).toEqual({ ok: true, looks: 4, alarms: 1, earlier: [] });
    expect(f.sleeps).toEqual([60_000, 60_000, 60_000]);
  });

  it('stops the watch at the first alarm', async () => {
    const f = fake([[ok('A')], [ok('A')], [firing('A')], [ok('A')]]);
    const result = await checkAlarms({ stack: STACK, minutes: 30 }, f.deps);
    expect(result.ok).toBe(false);
    expect(f.calls()).toBe(3);
  });

  it('skips on access denied only when asked to, and only before any look', async () => {
    const skipped = await checkAlarms(
      { stack: STACK, minutes: 0, skipOnAccessDenied: true },
      fake([denied()]).deps,
    );
    expect(skipped).toMatchObject({ ok: true, skipped: expect.stringContaining('0030') });
    await expect(checkAlarms({ stack: STACK, minutes: 0 }, fake([denied()]).deps)).rejects.toThrow(
      'not authorized',
    );
    // Denied mid-watch is a real failure, not a skip.
    await expect(
      checkAlarms(
        { stack: STACK, minutes: 2, skipOnAccessDenied: true },
        fake([[ok('A')], denied()]).deps,
      ),
    ).rejects.toThrow('not authorized');
  });

  it('fails on any other error, even when skipping is allowed', async () => {
    const throttled = Object.assign(new Error('slow down'), { name: 'Throttling' });
    await expect(
      checkAlarms({ stack: STACK, minutes: 0, skipOnAccessDenied: true }, fake([throttled]).deps),
    ).rejects.toThrow('slow down');
  });

  it('after a deploy, reports an alarm already firing before it started, without failing', async () => {
    const before: Alarm = { ...firing('QueueAge'), updated: 1_000 };
    const result = await checkAlarms(
      { stack: STACK, minutes: 0, since: 5_000 },
      fake([[ok('A'), before]]).deps,
    );
    expect(result).toEqual({ ok: true, looks: 1, alarms: 2, earlier: [before] });
  });

  it('after a deploy, fails on an alarm that went off since it started, or whose time is unknown', async () => {
    const since = 5_000;
    const after: Alarm = { ...firing('ApiServerErrorAlarm'), updated: 6_000 };
    expect(
      await checkAlarms({ stack: STACK, minutes: 0, since }, fake([[after]]).deps),
    ).toMatchObject({ ok: false });
    expect(
      await checkAlarms({ stack: STACK, minutes: 0, since }, fake([[firing('NoTime')]]).deps),
    ).toMatchObject({ ok: false });
  });

  it('the gate (no deploy time) fails on any alarm in ALARM, however old', async () => {
    const old: Alarm = { ...firing('QueueAge'), updated: 1 };
    expect(await checkAlarms({ stack: STACK, minutes: 0 }, fake([[old]]).deps)).toMatchObject({
      ok: false,
    });
  });

  it('rides out a few failed reads during a watch, but not too many in a row', async () => {
    const blip = () => Object.assign(new Error('slow down'), { name: 'Throttling' });
    const recovered = await checkAlarms(
      { stack: STACK, minutes: 5 },
      fake([[ok('A')], blip(), blip(), [ok('A')]]).deps,
    );
    expect(recovered).toMatchObject({ ok: true });
    const looks: (readonly Alarm[] | Error)[] = [[ok('A')]];
    for (let i = 0; i < MAX_READ_FAILURES; i += 1) looks.push(blip());
    await expect(checkAlarms({ stack: STACK, minutes: 10 }, fake(looks).deps)).rejects.toThrow(
      'slow down',
    );
  });

  it('refuses a name that is not one of our stacks', async () => {
    for (const stack of ['', 'jobdeputy', 'other-dev-iad', 'jobdeputy-staging-iad']) {
      await expect(checkAlarms({ stack, minutes: 0 }, fake([[]]).deps)).rejects.toThrow(
        'not a stack name',
      );
    }
  });
});

describe('parseMinutes (#169)', () => {
  it('reads a whole number of minutes, unset as 0', () => {
    expect(parseMinutes(undefined)).toBe(0);
    expect(parseMinutes('')).toBe(0);
    expect(parseMinutes('30')).toBe(30);
  });

  it("refuses anything else, and a watch past 45 minutes (the role's one-hour session)", () => {
    for (const bad of ['-1', '1.5', '60m', 'abc', '1000']) {
      expect(() => parseMinutes(bad)).toThrow();
    }
    expect(() => parseMinutes('46')).toThrow('at most 45');
  });
});

describe('parseSince (#169)', () => {
  it('reads a UTC time as `date -u` writes it, unset as none', () => {
    expect(parseSince(undefined)).toBeUndefined();
    expect(parseSince('')).toBeUndefined();
    expect(parseSince('2026-12-05T03:00:00Z')).toBe(Date.UTC(2026, 11, 5, 3));
  });

  it('refuses any other form', () => {
    for (const bad of ['2026-12-05', '2026-12-05T03:00:00+01:00', 'now', '1733367600']) {
      expect(() => parseSince(bad)).toThrow('UTC time');
    }
  });
});
