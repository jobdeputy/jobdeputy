import { afterEach, describe, expect, it } from 'vitest';
import {
  DELETION_KEPT_MS,
  forgetDeletion,
  keepDeletion,
  takeDeletion,
} from '../src/lib/delete-account-return.ts';

afterEach(() => sessionStorage.clear());

const who = (userId: string | null, signedInAt: number | null) => async () => ({
  userId,
  signedInAt,
});

describe('delete account: back from Sign in again', () => {
  it('goes on for the same person after a newer sign-in, once', async () => {
    keepDeletion({ userId: 'a', signedInAt: 100 });
    expect(await takeDeletion(who('a', 101))).toBe(true);
    expect(await takeDeletion(who('a', 101))).toBe(false);
  });

  it('never for someone else signed in', async () => {
    keepDeletion({ userId: 'a', signedInAt: 100 });
    expect(await takeDeletion(who('b', 101))).toBe(false);
  });

  it('never without a new sign-in (the sign-in page left)', async () => {
    keepDeletion({ userId: 'a', signedInAt: 100 });
    expect(await takeDeletion(who('a', 100))).toBe(false);
    keepDeletion({ userId: 'a', signedInAt: 100 });
    expect(await takeDeletion(who('a', null))).toBe(false);
  });

  it('is forgotten after 15 minutes, when asked, or when who is signed in can’t be read', async () => {
    keepDeletion({ userId: 'a', signedInAt: 100 }, 0);
    expect(await takeDeletion(who('a', 101), DELETION_KEPT_MS + 1)).toBe(false);
    keepDeletion({ userId: 'a', signedInAt: 100 });
    forgetDeletion();
    expect(await takeDeletion(who('a', 101))).toBe(false);
    keepDeletion({ userId: 'a', signedInAt: 100 });
    expect(await takeDeletion(() => Promise.reject(new Error('offline')))).toBe(false);
    keepDeletion({ userId: null, signedInAt: 100 });
    expect(await takeDeletion(who('a', 101))).toBe(false);
  });
});
