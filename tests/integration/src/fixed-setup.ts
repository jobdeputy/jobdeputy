import type { FixedTestRole } from '@jobdeputy/shared';
import { beforeAll } from 'vitest';
import { FIXED_ROLES, type FixedAccount, fixedAccount } from './fixed-accounts.js';
import { stackOutputs } from './stack.js';

/**
 * #232, before every test file: signs the four fixed accounts in and wipes their data, so each
 * file starts from brand-new accounts. #622: files run `INTEGRATION_LANES` at once, each in a
 * lane with four accounts of its own (lane-setup.ts), so no other file is using them. Files that
 * run several scenarios on one account also call `resetAll()` in a `beforeEach`.
 */
const accounts = new Map<FixedTestRole, FixedAccount>();

beforeAll(async () => {
  const outputs = await stackOutputs();
  for (const role of FIXED_ROLES) accounts.set(role, await fixedAccount(outputs, role));
  await resetAll();
});

/** A fixed account for this file (signed in and wiped before the file starts). */
export function account(role: FixedTestRole): FixedAccount {
  const found = accounts.get(role);
  if (!found)
    throw new Error(`Fixed account ${role} is not signed in yet (use it inside a hook or test)`);
  return found;
}

/**
 * Wipes every fixed account's data. All at once, so the waits for earlier files' crawls
 * (`settleCrawls`, at most 90 s each) overlap instead of adding up past the hook's limit.
 */
export async function resetAll(): Promise<void> {
  await Promise.all([...accounts.values()].map((found) => found.reset()));
}
