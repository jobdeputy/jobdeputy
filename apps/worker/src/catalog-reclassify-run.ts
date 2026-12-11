import { parseArgs } from 'node:util';
import { CLASSIFIER_VERSION } from '@jobdeputy/catalog/classify';
import { CatalogBoardRepository, documentClient } from '@jobdeputy/db';
import { boardsToReclassify, reclassifyVersion } from './catalog-reclassify.js';

/**
 * #380: the reclassify run, started by the maintainer with their own role once a PR that raised
 * `CLASSIFIER_VERSION` is deployed on the stack (docs/runbooks/catalog.md, "Classifying the
 * stored jobs again"):
 *
 *   AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-reclassify \
 *     --stack jobdeputy-dev-iad --version <n> [--limit 200] [--adapter <id>] [--again] \
 *     [--write [--write-prod]]
 *
 * `--version` is the classifier version deployed on the stack: nothing there reports it, so it
 * is named, and must be this checkout's `CLASSIFIER_VERSION` (run from the deployed commit).
 *
 * It only queues boards: one scan of `catalog-boards` (never of `catalog-jobs`), then, with
 * `--write`, a conditional write of a `reclassify` visit on each board due (the planner's path:
 * the stream, the Pipe, the board's lane), recording `reclassifyQueuedFor` and when. The visit
 * worker does the rest, with no request to the site. It keeps no "done" state: boards not yet
 * queued for this version come first, in key order; `--again` queues those queued for it
 * already, the one queued longest ago first (after a rollback, or a visit that ended without
 * running); `--adapter` keeps one adapter's boards. A dry run (the default) writes nothing and
 * says how many readable boards are not yet queued for this version, busy ones too (zero is the
 * end of the queueing), and how many idle boards of each group the limit leaves for the next run.
 * Nothing in SSM is read or changed; a reclassify visit checks the catalog's switch itself.
 */

const USAGE =
  'Usage: catalog-reclassify --stack <stack> --version <n> [--limit <boards>] [--adapter <id>] [--again] [--write [--write-prod]]';
const STACK = /^jobdeputy-[a-z0-9-]{1,60}$/;
const ADAPTER = /^[a-z][a-z0-9-]{0,40}$/;
const DEFAULT_LIMIT = 200;

async function main() {
  const { values } = parseArgs({
    options: {
      stack: { type: 'string' },
      version: { type: 'string' },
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
  const version = reclassifyVersion(values.version, CLASSIFIER_VERSION);
  console.warn(
    `Queueing for classifier version ${version}: this checkout must be the commit ${stack} was deployed from.`,
  );
  process.env.AWS_REGION ??= 'us-east-1';
  const table = `${stack}-catalog-boards`;
  const boards = new CatalogBoardRepository(documentClient(), table);
  const { due, pending, queuedBefore, busy, left, againOldest } = boardsToReclassify(
    await boards.reclassifyScan(),
    version,
    { limit, again: values.again, ...(adapter !== undefined ? { adapter } : {}) },
  );
  console.log(
    `${table}, classifier version ${version}${adapter ? `, adapter ${adapter}` : ''}: ${pending} readable board(s) with open jobs not yet queued for it, ${queuedBefore} already queued for it, ${busy} busy with a visit (skipped, next run). ${due.length} to queue now; left for the next run: ${left.fresh} idle, not yet queued${values.again ? `, ${left.again} to queue again` : ''}.`,
  );
  if (values.again) {
    // The runs with --again are done once this passes the time the first of them began.
    console.log(
      `Oldest queue time left in the again group: ${againOldest === undefined ? 'none (all queued)' : againOldest === '' ? 'none recorded' : againOldest}.`,
    );
  }
  if (!values.write) {
    for (const board of due) console.log(`  would queue ${board.boardKey} (${board.open} open)`);
    console.log('A dry run: nothing written. Add --write to queue them.');
    return;
  }
  let queued = 0;
  for (const board of due) {
    const visit = await boards.requestReclassify(board.boardKey, board.visit, version);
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
