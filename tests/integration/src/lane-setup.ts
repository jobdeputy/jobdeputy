/**
 * #622, first in every test file's worker (vitest.config.ts): gives the file its lane. The suite
 * runs `INTEGRATION_LANES` files at once, and Vitest numbers the workers that run at the same
 * time from 1 (`VITEST_POOL_ID`): no two files running together share a number, so no two share
 * a lane's fixed accounts (`testLane`, fixed-accounts.ts). A number past the lanes fails the
 * file there, rather than share another file's accounts.
 */
process.env.JD_LANE = process.env.VITEST_POOL_ID ?? '';
