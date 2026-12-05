import { describe, expect, it } from 'vitest';
import { type Alarm, type AlarmsDeps, checkAlarms, parseMinutes } from '../src/alarms.js';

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
    expect(result).toEqual({ ok: true, looks: 1, alarms: 2 });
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
    expect(result).toEqual({ ok: true, looks: 1, alarms: 0 });
  });

  it('watches once a minute for the whole window, then passes', async () => {
    const f = fake([[ok('A')]]);
    const result = await checkAlarms({ stack: STACK, minutes: 3 }, f.deps);
    expect(result).toEqual({ ok: true, looks: 4, alarms: 1 });
    expect(f.sleeps).toEqual([60_000, 60_000, 60_000]);
  });

  it('stops the watch at the first alarm', async () => {
    const f = fake([[ok('A')], [ok('A')], [firing('A')], [ok('A')]]);
    const result = await checkAlarms({ stack: STACK, minutes: 60 }, f.deps);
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
    expect(parseMinutes('60')).toBe(60);
  });

  it('refuses anything else, and a watch past 120 minutes', () => {
    for (const bad of ['-1', '1.5', '60m', 'abc', '1000']) {
      expect(() => parseMinutes(bad)).toThrow();
    }
    expect(() => parseMinutes('121')).toThrow('at most 120');
  });
});
