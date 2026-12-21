import { describe, expect, it, vi } from 'vitest';
import {
  cachedPicksEmailSwitch,
  cachedSigningKey,
  unsubscribeToken,
  verifyUnsubscribeToken,
} from '../src/picks-email.js';

/** Synthetic people and keys only. */
const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const KEY = 'a'.repeat(64);
const NOW = new Date('2026-12-20T08:36:00.000Z');

describe('the picks email’s unsubscribe token (#546)', () => {
  it('names its person until it expires', () => {
    const token = unsubscribeToken(KEY, USER, NOW, 180);
    expect(verifyUnsubscribeToken(KEY, token, NOW)).toEqual({ userId: USER });
    expect(verifyUnsubscribeToken(KEY, token, new Date(NOW.getTime() + 179 * 86_400_000))).toEqual({
      userId: USER,
    });
    expect(
      verifyUnsubscribeToken(KEY, token, new Date(NOW.getTime() + 180 * 86_400_000)),
    ).toBeUndefined();
  });

  it('cannot be forged: another key, person or expiry, or a changed signature, is refused', () => {
    const token = unsubscribeToken(KEY, USER, NOW);
    const [user, expires, signature] = token.split('.') as [string, string, string];
    const refused = [
      unsubscribeToken('b'.repeat(64), USER, NOW),
      `${OTHER}.${expires}.${signature}`,
      `${user}.${Number(expires) + 86_400}.${signature}`,
      `${user}.${expires}.${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`,
      `${user}.${expires}.`,
      `${user}.${expires}`,
      `${token}.extra`,
      '',
      'not a token',
      `../../${user}.${expires}.${signature}`,
    ];
    for (const forged of refused) {
      expect(verifyUnsubscribeToken(KEY, forged, NOW), forged).toBeUndefined();
    }
  });

  it('holds nothing of the person but their ID', () => {
    expect(unsubscribeToken(KEY, USER, NOW)).toMatch(
      /^00000000-0000-4000-8000-000000000001\.\d+\.[A-Za-z0-9_-]{43}$/,
    );
  });
});

describe('the picks email’s settings (#546)', () => {
  it('is off unless switched on, and when missing or wrong', async () => {
    for (const raw of [undefined, 'nope', '{"enabled":"yes"}', '{"enabled":true,"more":1}', '{}']) {
      expect(await cachedPicksEmailSwitch(async () => raw)(), String(raw)).toEqual({
        enabled: false,
      });
    }
    expect(await cachedPicksEmailSwitch(async () => '{"enabled":true}')()).toEqual({
      enabled: true,
    });
  });

  it('reads the switch again after 5 minutes, and throws while it cannot be read', async () => {
    let at = 0;
    const read = vi.fn(async () => '{"enabled":true}');
    const setting = cachedPicksEmailSwitch(read, () => at);
    await setting();
    at = 299_000;
    await setting();
    expect(read).toHaveBeenCalledTimes(1);
    at = 300_000;
    await setting();
    expect(read).toHaveBeenCalledTimes(2);
    await expect(
      cachedPicksEmailSwitch(async () => {
        throw new Error('throttled');
      })(),
    ).rejects.toThrow('throttled');
  });

  it('takes no signing key shorter than 32 characters', async () => {
    expect(await cachedSigningKey(async () => undefined)()).toBeUndefined();
    expect(await cachedSigningKey(async () => 'short')()).toBeUndefined();
    expect(await cachedSigningKey(async () => ` ${KEY}\n`)()).toBe(KEY);
  });
});
