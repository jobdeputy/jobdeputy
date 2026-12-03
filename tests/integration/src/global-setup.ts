import { checkGroups, ensureFixedAccount, FIXED_ROLES, signInFixed } from './fixed-accounts.js';
import { stackOutputs } from './stack.js';

/**
 * #232, once per run: makes sure the stack's user pool has the four fixed accounts (made once,
 * then kept), and that each is on the plan the tests expect.
 */
export async function setup(): Promise<void> {
  const outputs = await stackOutputs();
  for (const role of FIXED_ROLES) {
    await ensureFixedAccount(outputs, role);
    checkGroups(role, await signInFixed(outputs, role));
  }
}
