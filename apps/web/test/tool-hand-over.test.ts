import { beforeEach, describe, expect, test } from 'vitest';
import {
  clearHandOvers,
  HAND_OVER_KEYS,
  HAND_OVER_MS,
  keepHandOver,
  takeHandOver,
} from '@/lib/tool-hand-over.ts';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('a free tool’s hand-over across a sign-up (#773)', () => {
  const value = { resume: 'Sam Example …', job: 'Backend Engineer' };

  test('is read back once, then gone', () => {
    keepHandOver('coverLetter', value, sessionStorage, 1_000);
    expect(takeHandOver('coverLetter', sessionStorage, 2_000)).toEqual(value);
    expect(takeHandOver('coverLetter', sessionStorage, 2_000)).toBeNull();
  });

  test('is not read back after 30 minutes, and is deleted all the same', () => {
    keepHandOver('ats', value, sessionStorage, 0);
    expect(takeHandOver('ats', sessionStorage, HAND_OVER_MS + 1)).toBeNull();
    expect(sessionStorage.getItem(HAND_OVER_KEYS.ats)).toBeNull();
  });

  test('a hand-over from before this format, or a clock moved back, is refused', () => {
    sessionStorage.setItem(HAND_OVER_KEYS.ats, JSON.stringify(value));
    expect(takeHandOver('ats')).toBeNull();
    keepHandOver('ats', value, sessionStorage, 5_000);
    expect(takeHandOver('ats', sessionStorage, 1_000)).toBeNull();
  });

  test('stays in this tab only: nothing is written to localStorage', () => {
    keepHandOver('coverLetter', value);
    expect(localStorage.length).toBe(0);
    expect(JSON.stringify({ ...localStorage })).not.toContain('Sam Example');
  });

  test('Clear my data removes every tool’s hand-over', () => {
    keepHandOver('ats', value);
    keepHandOver('coverLetter', value);
    clearHandOvers();
    expect(sessionStorage.length).toBe(0);
  });
});
