import { INTEGRATION_LANES } from '@jobdeputy/shared';
import { checkGroups, ensureFixedAccount, FIXED_ROLES, signInFixed } from './fixed-accounts.js';
import { stackOutputs } from './stack.js';

/**
 * #232, once per run: makes sure the stack's user pool has the fixed accounts (made once, then
 * kept), and that each is on the plan the tests expect. #622: four for every lane, since
 * `INTEGRATION_LANES` test files run at once, each with accounts of its own. The lanes are set
 * up side by side; one lane's accounts one after another, as before.
 */
export async function setup(): Promise<void> {
  const outputs = await stackOutputs();
  const lanes = Array.from({ length: INTEGRATION_LANES }, (_, index) => index + 1);
  await Promise.all(
    lanes.map(async (lane) => {
      for (const role of FIXED_ROLES) {
        await ensureFixedAccount(outputs, role, undefined, lane);
        checkGroups(role, await signInFixed(outputs, role, undefined, undefined, lane), lane);
      }
    }),
  );
}
