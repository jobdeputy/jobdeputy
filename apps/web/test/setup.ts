import { configure } from '@testing-library/react';
import { beforeEach } from 'vitest';

// Generous waits (docs/testing.md): a full parallel `pnpm verify` on a busy machine can take
// longer than the 1 s default to render, and a passing test still ends as soon as it can.
configure({ asyncUtilTimeout: 5_000 });

// #408: a new account is asked its questions once, before the set-up. Most tests start past
// them, as an account that has answered; the tests of the questions clear this.
beforeEach(() => {
  globalThis.localStorage?.setItem('jobdeputy.getStarted.asked', '1');
});
