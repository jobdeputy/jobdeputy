import { appendFile, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import {
  adapterGapMs,
  type BoardCandidate,
  type ListDrop,
  readBoardList,
} from '@jobdeputy/catalog';
import {
  CatalogBoardRepository,
  CatalogRobotsCache,
  CatalogVisitStore,
  documentClient,
  ssmCatalogSwitchesOrThrow,
  ssmCostMode,
} from '@jobdeputy/db';
import { checkBoard } from './catalog-check.js';
import {
  HOSTS_AT_ONCE,
  ImportRefused,
  parseResults,
  RECHECK_AFTER_MS,
  runImport,
} from './catalog-import.js';
import { COST_MODE_CACHE_MS, catalogFetcher, keptFor } from './catalog-visit-worker.js';

/**
 * #387: the board import, run by the maintainer with their own role (docs/runbooks/catalog.md,
 * "A stage's boards"):
 *
 *   pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
 *     --list greenhouse.csv --list lever.csv --results checks.jsonl [--sample 5] [--limit 500] [--write]
 *
 * A dry run unless `--write`. AWS credentials and Region come from the environment
 * (`AWS_PROFILE=jobdeputy-dev-iad`).
 */

const USAGE = `Usage: catalog-import --stack <stack> --list <file.csv> [--list ...] --results <file.jsonl>
  [--platform <id> ...] [--sample <n per platform>] [--limit <boards>] [--hosts <1-5>]
  [--recheck-days <days>] [--write]`;

const STACK = /^jobdeputy-[a-z0-9-]{1,60}$/;

function count(value: string | undefined, name: string, max: number): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new ImportRefused(`--${name}: 1 to ${max}`);
  return n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      stack: { type: 'string' },
      list: { type: 'string', multiple: true },
      results: { type: 'string' },
      platform: { type: 'string', multiple: true },
      sample: { type: 'string' },
      limit: { type: 'string' },
      hosts: { type: 'string' },
      'recheck-days': { type: 'string' },
      write: { type: 'boolean', default: false },
    },
    strict: true,
  });
  const { stack, list: lists, results: resultsPath } = values;
  if (!stack || !STACK.test(stack) || !lists?.length || !resultsPath) {
    throw new ImportRefused(USAGE);
  }
  const sample = count(values.sample, 'sample', 10_000);
  const limit = count(values.limit, 'limit', 100_000);
  const hostsAtOnce = count(values.hosts, 'hosts', 5) ?? HOSTS_AT_ONCE;
  const recheckDays = count(values['recheck-days'], 'recheck-days', 90);
  process.env.AWS_REGION ??= 'us-east-1';

  // The list: addresses only.
  let candidates: BoardCandidate[] = [];
  const dropped: Record<ListDrop, number> = {
    bad_row: 0,
    not_a_board: 0,
    posting: 0,
    never_read: 0,
    duplicate: 0,
  };
  let seen = new Set<string>();
  for (const path of lists) {
    const reading = readBoardList(await readFile(path, 'utf8'), seen);
    seen = reading.seen;
    candidates.push(...reading.candidates);
    for (const [why, n] of Object.entries(reading.dropped)) dropped[why as ListDrop] += n;
  }
  if (values.platform?.length) {
    const wanted = new Set(values.platform);
    candidates = candidates.filter((candidate) => wanted.has(candidate.adapter));
  }
  console.log(`Read ${candidates.length} boards; left out: ${JSON.stringify(dropped)}`);

  // The results file can be written (made if it is not there), before any site is read.
  await appendFile(resultsPath, '');

  const client = documentClient();
  const table = `${stack}-catalog-boards`;
  const switches = await ssmCatalogSwitchesOrThrow(`/jobdeputy/${stack}/catalog-switches`)();
  const visits = new CatalogVisitStore(client, table);
  const boards = new CatalogBoardRepository(client, table);
  const robots = new CatalogRobotsCache(client, table);
  const report = await runImport(
    {
      check: (candidate) =>
        checkBoard(
          {
            lanes: visits,
            robots,
            fetcher: catalogFetcher,
            gapMs: (adapter) => adapterGapMs(switches, adapter),
            now: () => new Date(),
            sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
          },
          candidate,
        ),
      results: {
        read: async () =>
          parseResults(
            await readFile(resultsPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
              if (error.code === 'ENOENT') return '';
              throw error;
            }),
          ),
        append: (record) => appendFile(resultsPath, `${JSON.stringify(record)}\n`),
      },
      boards,
      maxBoards: switches.maxBoards,
      // Read at most once a minute, as a visit does.
      costMode: keptFor(ssmCostMode(`/jobdeputy/${stack}/crawl-limits`), COST_MODE_CACHE_MS),
      tripped: (adapter) => visits.adapterTripped(adapter),
      now: () => new Date(),
      log: (line) => console.log(line),
    },
    candidates,
    {
      write: values.write,
      hostsAtOnce,
      recheckAfterMs: recheckDays !== undefined ? recheckDays * 24 * 3_600_000 : RECHECK_AFTER_MS,
      ...(sample !== undefined ? { sample } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  );
  const { planned, ...summary } = report;
  console.log(JSON.stringify(summary, null, 2));
  if (!values.write) {
    console.log(
      `Dry run: nothing was added. It would add ${planned.length} boards` +
        (report.full > 0 ? `, ${report.full} of them past maxBoards (${switches.maxBoards})` : '') +
        '. Run again with --write to add them.',
    );
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof ImportRefused ? error.message : error);
  process.exitCode = 1;
});
