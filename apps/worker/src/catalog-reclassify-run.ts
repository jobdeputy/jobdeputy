import { parseArgs } from 'node:util';
import { CLASSIFIER_VERSION } from '@jobdeputy/catalog/classify';
import { CatalogBoardRepository, documentClient } from '@jobdeputy/db';
import { boardsToReclassify } from './catalog-reclassify.js';

/**
 * #380: the reclassify run, started by the maintainer with their own role once a PR that raised
 * `CLASSIFIER_VERSION` is deployed on the stack (docs/runbooks/catalog.md, "Classifying the
 * stored jobs again"):
 *
 *   AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-reclassify \
 *     --stack jobdeputy-dev-iad [--limit 200] [--write [--write-prod]]
 *
 * It only queues boards: one scan of `catalog-boards` (never of `catalog-jobs`), then, with
 * `--write`, a conditional write of a `reclassify` visit on each board due (the planner's path:
 * the stream, the Pipe, the board's lane). The visit worker does the rest, with no request to
 * the site. A dry run (the default) writes nothing. Run it again until no board is due: a board
 * busy with another visit is left for the next run, and one a reclassify visit already ran for
 * (`reclassifyRanFor`) is not queued again, marked or not, so each run takes new boards. Nothing
 * in SSM is read or changed; a reclassify visit checks the catalog's switch itself, and while the
 * catalog is off it ends without writing a job (and the board stays due).
 */

const USAGE =
  'Usage: catalog-reclassify --stack <stack> [--limit <boards>] [--write [--write-prod]]';
const STACK = /^jobdeputy-[a-z0-9-]{1,60}$/;
const DEFAULT_LIMIT = 200;

async function main() {
  const { values } = parseArgs({
    options: {
      stack: { type: 'string' },
      limit: { type: 'string' },
      write: { type: 'boolean', default: false },
      'write-prod': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const { stack } = values;
  if (!stack || !STACK.test(stack)) throw new Error(USAGE);
  if (stack.includes('-prod-') && values.write && !values['write-prod']) {
    throw new Error(`${stack} is a prod stack: queueing its boards needs --write-prod as well.`);
  }
  // At most 200 boards a run unless told otherwise: each queues a visit in its host's lane.
  const limit = values.limit === undefined ? DEFAULT_LIMIT : Number(values.limit);
  if (!(Number.isInteger(limit) && limit >= 1 && limit <= 100_000)) {
    throw new Error('--limit: 1 to 100000');
  }
  process.env.AWS_REGION ??= 'us-east-1';
  const table = `${stack}-catalog-boards`;
  const boards = new CatalogBoardRepository(documentClient(), table);
  const { due, busy, done, ran } = boardsToReclassify(
    await boards.reclassifyScan(),
    CLASSIFIER_VERSION,
    limit,
  );
  console.log(
    `${table}, classifier version ${CLASSIFIER_VERSION}: ${due.length} board(s) due, ${busy} busy with a visit (next run), ${done} done, ${ran} ran but left to their list visits.`,
  );
  if (!values.write) {
    for (const board of due) console.log(`  would queue ${board.boardKey} (${board.open} open)`);
    console.log('A dry run: nothing written. Add --write to queue them.');
    return;
  }
  let queued = 0;
  for (const board of due) {
    const visit = await boards.requestReclassify(board.boardKey, board.visit);
    if (visit) queued++;
    console.log(
      `  ${board.boardKey}: ${visit ? 'queued' : 'changed meanwhile, left for the next run'}`,
    );
  }
  console.log(`Queued ${queued} of ${due.length}.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
