import { appendFile, readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  adapterById,
  adapterGapMs,
  type BoardCandidate,
  type ListDrop,
  readBoardList,
  WORKDAY_SITES_LIMITS,
  workday,
  workdaySeedHosts,
} from '@jobdeputy/catalog';
import {
  CatalogBoardRepository,
  CatalogRobotsCache,
  CatalogSitesMemory,
  CatalogVisitStore,
  documentClient,
  ssmCatalogSwitchesOrThrow,
  ssmCostMode,
} from '@jobdeputy/db';
import { CATALOG_ADAPTER_IDS, type CatalogAdapterId } from '@jobdeputy/shared';
import { checkBoard } from './catalog-check.js';
import {
  type ClockSample,
  checkClock,
  clockLimitMs,
  HOSTS_AT_ONCE,
  ImportRefused,
  parseResults,
  RECHECK_AFTER_MS,
  refuseProdWrite,
  runImport,
  takeLock,
} from './catalog-import.js';
import {
  findWorkdaySites,
  refuseProdSites,
  refuseUnreadableWorkday,
  sitesRunMs,
} from './catalog-sites.js';
import { COST_MODE_CACHE_MS, catalogFetcher, keptFor } from './catalog-visit-worker.js';

/**
 * #387: the board import, run by the maintainer with their own role (docs/runbooks/catalog.md,
 * "A stage's boards"):
 *
 *   pnpm --filter @jobdeputy/worker catalog-import --stack jobdeputy-dev-iad \
 *     --list greenhouse.csv --list lever.csv --results checks.jsonl [--sample 5] [--limit 500] [--write]
 *
 * #388: with `--workday-sites`, the boards checked are not the lists' but the other public sites
 * of the Workday companies the lists and the catalog hold, as their own robots.txt names them
 * (`catalog-sites.ts`); the lists are then optional.
 *
 * A dry run unless `--write` (a prod stack also needs `--write-prod`); a dry run adds no board
 * but its checks write the stack's `LANE#` and `ROBOTS#` items. One run at a time (a lock file
 * next to the results); beside the stack's visits too, as each request claims its slot on the
 * host's lane (#452). AWS credentials and Region come from the environment
 * (`AWS_PROFILE=jobdeputy-dev-iad`).
 */

const USAGE = `Usage: catalog-import --stack <stack> --list <file.csv> [--list ...] --results <file.jsonl>
  [--platform <id> ...] [--sample <n per platform>] [--limit <boards>] [--hosts <1-5>]
  [--recheck-days <days>] [--write [--write-prod]]
  [--workday-sites [--sites-hosts <hosts>]]  (with --workday-sites, --list is optional)`;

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
      'write-prod': { type: 'boolean', default: false },
      'workday-sites': { type: 'boolean', default: false },
      'sites-hosts': { type: 'string' },
    },
    strict: true,
  });
  const { stack, list: given, results: resultsPath } = values;
  const sites = values['workday-sites'];
  const lists = given ?? [];
  if (!stack || !STACK.test(stack) || (!sites && lists.length === 0) || !resultsPath) {
    throw new ImportRefused(USAGE);
  }
  if (!sites && values['sites-hosts'] !== undefined) throw new ImportRefused(USAGE);
  refuseProdWrite(stack, values.write, values['write-prod']);
  refuseProdSites(stack, sites, values['write-prod']);
  const sample = count(values.sample, 'sample', 10_000);
  const limit = count(values.limit, 'limit', 100_000);
  const hostsAtOnce = count(values.hosts, 'hosts', 5) ?? HOSTS_AT_ONCE;
  const recheckDays = count(values['recheck-days'], 'recheck-days', 90);
  const sitesHosts =
    count(values['sites-hosts'], 'sites-hosts', WORKDAY_SITES_LIMITS.maxHostsPerRun) ??
    WORKDAY_SITES_LIMITS.hostsPerRun;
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
  // One run at a time: two runs would read one host each at its own pace.
  const lock = await takeLock(`${resultsPath}.lock`);
  // Ctrl-C: the lock goes with the run.
  process.once('SIGINT', () => {
    void lock.release().finally(() => process.exit(130));
  });
  try {
    await run(values, stack, candidates, resultsPath, {
      sample,
      limit,
      hostsAtOnce,
      recheckDays,
      sitesHosts: sites ? sitesHosts : undefined,
    });
  } finally {
    await lock.release();
  }
}

/** The account the parameter is in: the switches' ARN names it, so no other call is needed. */
async function accountOf(parameter: string): Promise<string> {
  const { Parameter } = await new SSMClient({}).send(new GetParameterCommand({ Name: parameter }));
  return Parameter?.ARN?.split(':')[4] ?? 'unknown';
}

/**
 * #452: AWS answers for the clock check: the switches' parameter read again (SSM, no charge)
 * through one client, so after the first call (which `checkClock` throws away) credentials and
 * the connection are warm. The send time is taken in the last `finalizeRequest` middleware, after
 * signing and just before the request goes; the receive time and the `Date` header as the HTTP
 * answer comes back, before it is parsed. No retry: a retry's time would count as the round trip.
 */
function ssmClockSampler(parameter: string): () => Promise<ClockSample> {
  const client = new SSMClient({ maxAttempts: 1 });
  let sentAt = Number.NaN;
  let receivedAt = Number.NaN;
  let serverDate = '';
  client.middlewareStack.add(
    (next) => async (args) => {
      sentAt = Date.now();
      return next(args);
    },
    { step: 'finalizeRequest', priority: 'low', name: 'jobdeputyClockSent' },
  );
  client.middlewareStack.add(
    (next) => async (args) => {
      const result = await next(args);
      receivedAt = Date.now();
      const headers = (result.response as { headers?: Record<string, string> } | undefined)
        ?.headers;
      serverDate = headers?.date ?? '';
      return result;
    },
    { step: 'deserialize', priority: 'low', name: 'jobdeputyClockReceived' },
  );
  return async () => {
    sentAt = Number.NaN;
    receivedAt = Number.NaN;
    serverDate = '';
    await client.send(new GetParameterCommand({ Name: parameter }));
    return { sentAt, receivedAt, serverDate };
  };
}

async function run(
  values: { write: boolean },
  stack: string,
  candidates: BoardCandidate[],
  resultsPath: string,
  counts: {
    sample: number | undefined;
    limit: number | undefined;
    hostsAtOnce: number;
    recheckDays: number | undefined;
    /** #388: look for the Workday companies' other sites, reading at most this many hosts. */
    sitesHosts: number | undefined;
  },
) {
  const { sample, limit, hostsAtOnce, recheckDays, sitesHosts } = counts;
  const client = documentClient();
  const table = `${stack}-catalog-boards`;
  const parameter = `/jobdeputy/${stack}/catalog-switches`;
  const switches = await ssmCatalogSwitchesOrThrow(parameter)();
  // Where this run writes: its checks write the stack's lanes and robots.txt cache even in a dry
  // run, and `--write` adds boards.
  console.log(
    `Account ${await accountOf(parameter)}, stack ${stack}, table ${table}: ` +
      (values.write ? 'adds boards, ' : 'a dry run (adds no board), ') +
      'writes the LANE# and ROBOTS# items of the hosts it reads.',
  );
  // #452: the lanes' slots are times that the stack's visits read on AWS's clock: this
  // machine's must be within 2 s of it (the shortest lane gap the run uses, if shorter).
  const gaps = [...new Set(candidates.map((candidate) => candidate.adapter))].flatMap((id) => {
    const adapter = adapterById(id);
    return adapter ? [adapterGapMs(switches, adapter)] : [];
  });
  if (sitesHosts !== undefined) gaps.push(adapterGapMs(switches, workday));
  const clock = await checkClock(ssmClockSampler(parameter), clockLimitMs(gaps));
  console.log(
    `Clock: ${(clock.lowMs / 1000).toFixed(1)} to ${(clock.highMs / 1000).toFixed(1)} s from ` +
      "AWS's, checked once now (keep network time on).",
  );
  const visits = new CatalogVisitStore(client, table);
  const boards = new CatalogBoardRepository(client, table);
  const robots = new CatalogRobotsCache(client, table);
  // Read at most once a minute, as a visit does.
  const costMode = keptFor(ssmCostMode(`/jobdeputy/${stack}/crawl-limits`), COST_MODE_CACHE_MS);
  const adapterOn = (adapter: string) =>
    (CATALOG_ADAPTER_IDS as readonly string[]).includes(adapter) &&
    switches.adapters[adapter as CatalogAdapterId]?.enabled === true;
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  let toCheck = candidates;
  if (sitesHosts !== undefined) {
    // #388: the lists' and the catalog's Workday companies. A host where the catalog holds a
    // board that is not `new` or `ok` (an opt-out among them) is left out before any request.
    const scan = await boards.scanBoards();
    // An opt-out typed by hand in mixed case would not be seen: refuse rather than miss it.
    refuseUnreadableWorkday(scan.unreadable);
    const seeds = workdaySeedHosts(candidates, scan.boards);
    const heldKeys = new Set(scan.boards.map((board) => board.boardKey));
    const gapMs = adapterGapMs(switches, workday);
    const minutes = Math.ceil(sitesRunMs(Math.min(seeds.hosts.length, sitesHosts), gapMs) / 60_000);
    console.log(
      `Workday companies: ${seeds.hosts.length} hosts; left out: ${JSON.stringify(seeds.skipped)}. ` +
        `This run reads at most ${sitesHosts} of them, one request at least every ` +
        `${Math.max(gapMs, WORKDAY_SITES_LIMITS.minGapMs) / 1000} s: at least ${minutes} minutes ` +
        '(a host that does not answer takes up to its timeout; hosts read within the week are ' +
        'skipped), then the checks of the sites found.',
    );
    const found = await findWorkdaySites(
      {
        lanes: visits,
        robots,
        memory: new CatalogSitesMemory(client, table),
        fetcher: catalogFetcher,
        adapterOn: adapterOn('workday'),
        tripped: () => visits.adapterTripped('workday'),
        costMode,
        gapMs,
        now: () => new Date(),
        sleep,
        log: (line) => console.log(line),
      },
      seeds.hosts,
      {
        maxHosts: sitesHosts,
        maxSites: WORKDAY_SITES_LIMITS.sitesPerRun,
        // Only a --write run remembers the hosts it read (a dry run adds nothing).
        write: values.write,
        isHeld: (key) => heldKeys.has(key),
      },
    );
    console.log(JSON.stringify({ workdaySites: found.report }, null, 2));
    toCheck = found.sites;
  }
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
            sleep,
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
      costMode,
      tripped: (adapter) => visits.adapterTripped(adapter),
      adapterOn,
      now: () => new Date(),
      log: (line) => console.log(line),
    },
    toCheck,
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
      `Dry run: no board was added. It would add ${planned.length} boards` +
        (report.full > 0 ? `, ${report.full} of them past maxBoards (${switches.maxBoards})` : '') +
        '. Run again with --write to add them.',
    );
  } else if (sitesHosts !== undefined) {
    console.log(`Workday sites: ${report.added} boards added.`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof ImportRefused ? error.message : error);
  process.exitCode = 1;
});
