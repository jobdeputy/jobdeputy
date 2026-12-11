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
 *     --stack jobdeputy-dev-iad [--limit 200] [--adapter <id>] [--again] [--write [--write-prod]]
 *
 * It only queues boards: one scan of `catalog-boards` (never of `catalog-jobs`), then, with
 * `--write`, a conditional write of a `reclassify` visit on each board due (the planner's path:
 * the stream, the Pipe, the board's lane), recording `reclassifyQueuedFor` and when. The visit
 * worker does the rest, with no request to the site. It keeps no "done" state: boards not yet
 * queued for this version come first, in key order; `--again` queues those queued for it
 * already (after a rollback, or a visit that ended without running); `--adapter` keeps one
 * adapter's boards. A dry run (the default) writes nothing and says how many readable boards
 * are not yet queued for this version: zero is the end of the queueing. Nothing in SSM is read
 * or changed; a reclassify visit checks the catalog's switch itself.
 */

const USAGE =
  'Usage: catalog-reclassify --stack <stack> [--limit <boards>] [--adapter <id>] [--again] [--write [--write-prod]]';
const STACK = /^jobdeputy-[a-z0-9-]{1,60}$/;
const ADAPTER = /^[a-z][a-z0-9-]{0,40}$/;
const DEFAULT_LIMIT = 200;

async function main() {
  const { values } = parseArgs({
    options: {
      stack: { type: 'string' },
      limit: { type: 'string' },
      adapter: { type: 'string' },
      again: { type: 'boolean', default: false },
      write: { type: 'boolean', default: false },
      'write-prod': { type: 'boolean', default: false },
    },
    strict: true,
  });
  const { stack, adapter } = values;
  if (!stack || !STACK.test(stack)) throw new Error(USAGE);
  if (adapter !== undefined && !ADAPTER.test(adapter)) throw new Error(USAGE);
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
  const { due, pending, queuedBefore, busy } = boardsToReclassify(
    await boards.reclassifyScan(),
    CLASSIFIER_VERSION,
    { limit, again: values.again, ...(adapter !== undefined ? { adapter } : {}) },
  );
  console.log(
    `${table}, classifier version ${CLASSIFIER_VERSION}${adapter ? `, adapter ${adapter}` : ''}: ${pending} readable board(s) with open jobs not yet queued for it, ${queuedBefore} already queued for it, ${busy} busy with a visit (skipped, next run). ${due.length} to queue now.`,
  );
  if (!values.write) {
    for (const board of due) console.log(`  would queue ${board.boardKey} (${board.open} open)`);
    console.log('A dry run: nothing written. Add --write to queue them.');
    return;
  }
  let queued = 0;
  for (const board of due) {
    const visit = await boards.requestReclassify(board.boardKey, board.visit, CLASSIFIER_VERSION);
    if (visit) queued++;
    console.log(
      `  ${board.boardKey}: ${visit ? 'queued' : 'changed meanwhile, skipped (next run)'}`,
    );
  }
  console.log(`Queued ${queued}; skipped ${due.length - queued} that changed meanwhile.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
