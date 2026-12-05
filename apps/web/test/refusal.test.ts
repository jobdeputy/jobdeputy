import { SIGN_UP_REFUSALS } from '@jobdeputy/shared/auth';
import { describe, expect, it } from 'vitest';
import { refusalKind } from '@/lib/auth/refusal.ts';

describe('refusalKind', () => {
  it("shows prod's private beta refusal in its own words (#321)", () => {
    expect(refusalKind(`PreSignUp failed with error ${SIGN_UP_REFUSALS.inviteOnly}.`)).toBe(
      'invite-only',
    );
  });

  it('keeps the other refusals as they were', () => {
    expect(refusalKind(`PreSignUp failed with error ${SIGN_UP_REFUSALS.linked}.`)).toBe('linked');
    expect(refusalKind(`PreSignUp failed with error ${SIGN_UP_REFUSALS.reserved}.`)).toBe(
      'sign-in-failed',
    );
    expect(refusalKind('Something else')).toBeUndefined();
  });
});
