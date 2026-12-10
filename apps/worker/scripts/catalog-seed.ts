/**
 * #373 (decision on #373): adds a stage's first catalog boards, from a file of board addresses
 * (one per line; `#` starts a comment). Maintainers only, with their own role:
 *
 *   AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker seed:catalog \
 *     jobdeputy-dev-iad scripts/catalog-seed-dev.txt [--dry-run]
 *
 * Each board is added `new` and `seed`, through the repository's own add (the board cap in the
 * stack's switches, one at a time). Adding visits nothing: the planner queues a board only while
 * the catalog and its adapter are switched on (scripts/catalog-switch.sh), which stays the
 * maintainer's call. Safe to repeat: a board already there is left as it is.
 */
import { readFileSync } from 'node:fs';
import { adapterForUrl, isNeverRead } from '@jobdeputy/catalog';
import { CatalogBoardRepository, documentClient, ssmCatalogSwitchesOrThrow } from '@jobdeputy/db';
import { isCatalogLane, TEST_BOARD_PREFIX } from '@jobdeputy/shared';

const [stack, file, ...rest] = process.argv.slice(2);
const dryRun = rest.includes('--dry-run');
if (!stack || !file) {
  console.error('Usage: catalog-seed.ts <stack> <file> [--dry-run]');
  process.exit(1);
}
// Dev stacks only: prod's first boards are their own decision (#389).
if (!/^jobdeputy-dev-[a-z0-9-]+$/.test(stack)) {
  console.error(`Refusing ${stack}: dev stacks only.`);
  process.exit(1);
}

const urls = readFileSync(file, 'utf8')
  .split('\n')
  .map((line) => line.replace(/#.*/, '').trim())
  .filter(Boolean);

const boards = urls.map((url) => {
  const parsed = new URL(url);
  if (isNeverRead(parsed.hostname)) throw new Error(`Never read: ${url}`);
  const found = adapterForUrl(parsed);
  if (!found) throw new Error(`No adapter reads ${url}`);
  const { adapter, ref } = found;
  // The add's own checks, before anything is written (and in a dry run).
  const lane = adapter.host(ref);
  if (!isCatalogLane(lane)) throw new Error(`Not a lane: ${lane} (${url})`);
  if (adapter.boardKey(ref).startsWith(TEST_BOARD_PREFIX)) throw new Error(`A test board: ${url}`);
  return {
    boardKey: adapter.boardKey(ref),
    adapter: adapter.id,
    ref,
    lane,
    discoveredBy: 'seed' as const,
  };
});

if (dryRun) {
  for (const board of boards) console.log(`would add ${board.boardKey} (lane ${board.lane})`);
  process.exit(0);
}

const { maxBoards } = await ssmCatalogSwitchesOrThrow(`/jobdeputy/${stack}/catalog-switches`)();
console.log(`${boards.length} boards; the stack's cap is ${maxBoards}.`);
const repo = new CatalogBoardRepository(documentClient(), `${stack}-catalog-boards`);
const counts = { added: 0, exists: 0, full: 0 };
for (const board of boards) {
  const result = await repo.addBoard(board, maxBoards);
  counts[result] += 1;
  console.log(`${result} ${board.boardKey}`);
}
console.log(JSON.stringify(counts));
if (counts.full > 0) {
  console.error('The cap was reached: raise maxBoards in the switches first (runbook).');
  process.exit(2);
}
