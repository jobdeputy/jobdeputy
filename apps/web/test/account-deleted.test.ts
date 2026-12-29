import { afterEach, describe, expect, it } from 'vitest';
import {
  ACCOUNT_DELETED_NOTE_MS,
  accountJustDeleted,
  forgetAccountDeleted,
  markAccountDeleted,
} from '../src/lib/account-deleted.ts';

afterEach(() => sessionStorage.clear());

describe('the account-deleted note’s mark (#1249)', () => {
  it('is kept until forgotten, for 10 minutes at most', () => {
    expect(accountJustDeleted()).toBe(false);
    markAccountDeleted(1_000);
    expect(accountJustDeleted(1_000 + 5_000)).toBe(true);
    // Read again (after /logout's return, say): still there.
    expect(accountJustDeleted(1_000 + 6_000)).toBe(true);
    expect(accountJustDeleted(1_000 + ACCOUNT_DELETED_NOTE_MS)).toBe(false);
    // Gone for good once too old.
    expect(accountJustDeleted(1_000 + 6_000)).toBe(false);
  });

  it('goes when forgotten', () => {
    markAccountDeleted();
    forgetAccountDeleted();
    expect(accountJustDeleted()).toBe(false);
  });
});
