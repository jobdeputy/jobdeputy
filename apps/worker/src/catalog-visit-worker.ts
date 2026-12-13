import { S3Client } from '@aws-sdk/client-s3';
import { ChangeMessageVisibilityCommand, SQSClient } from '@aws-sdk/client-sqs';
import { fixtureAdapter, isNeverRead, ownedByOtherAdapter } from '@jobdeputy/catalog';
import { createJobReaders } from '@jobdeputy/catalog/classify';
import {
  CatalogBoardRepository,
  CatalogDescriptions,
  CatalogJobRepository,
  CatalogRobotsCache,
  CatalogSponsorFiles,
  CatalogVisitFiles,
  CatalogVisitStore,
  documentClient,
  ssmCatalogSwitches,
  ssmCostMode,
} from '@jobdeputy/db';
import {
  CATALOG_UNCLASSIFIED_LOGGED,
  CATALOG_VISIT_LOGGED,
  type CatalogSwitches,
  type CostMode,
  createLogger,
} from '@jobdeputy/shared';
import type { Context, SQSEvent, SQSRecord } from 'aws-lambda';
import { SponsorMaps } from './catalog-sponsors.js';
import {
  newVisitReport,
  runVisit,
  SettingsUnreadableError,
  type VisitDeps,
  type VisitFetcher,
  type VisitFetchHooks,
  type VisitReport,
} from './catalog-visit.js';
import {
  createFetcher,
  decodeBody,
  type FetcherOptions,
  type FetchLimits,
} from './fetch/fetcher.js';
import { LIST_FETCH_LIMITS } from './lists/read-list.js';

const logger = createLogger('catalog-visit');

/**
 * How long a message that failed waits before the queue delivers it again: a minute after
 * its first failure, five after a later one, so a fault of a few minutes (DynamoDB or S3 not
 * answering) is outlasted before the message's last delivery. Without this it would wait the
 * queue's whole visibility timeout (15 minutes), and its lane with it: the queue hands out
 * nothing else for that host meanwhile.
 */
export const RETRY_AFTER_SECONDS = [60, 300] as const;

/**
 * The wait after the delivery with this receive count (1 for the first) failed. None after
 * the last of `deliveries`: no delivery follows, and the message should reach the dead-letter
 * queue (and its lane go on) at once.
 */
export function retryAfterSeconds(receives: number, deliveries: number): number {
  if (receives >= deliveries) return 0;
  return receives > 1 ? RETRY_AFTER_SECONDS[1] : RETRY_AFTER_SECONDS[0];
}
/**
 * A visit's limits for one answer. Some platforms send a board's whole list in one answer,
 * descriptions included (Ashby), and a large employer's is well past a page's 5 MB and 20
 * seconds: the limits of a list file (25 MB, a minute), which the worker's memory holds.
 */
export const VISIT_FETCH_LIMITS: FetchLimits = LIST_FETCH_LIMITS;
/** The cost mode is read from SSM at most this often: a lane told to wait drains fast. */
export const COST_MODE_CACHE_MS = 60_000;

/** Keeps an answer for a while. A read that threw is not kept: the next call reads again. */
export function keptFor<T>(read: () => Promise<T>, ms: number, now: () => number = Date.now) {
  let kept: { value: Promise<T>; at: number } | undefined;
  return () => {
    if (kept === undefined || now() - kept.at >= ms) {
      const mine = { value: read(), at: now() };
      kept = mine;
      mine.value.catch(() => {
        if (kept === mine) kept = undefined;
      });
    }
    return kept.value;
  };
}

/**
 * The cost mode for a visit. The reader answers `paused` when its read fails or times out,
 * which would end every visit of the next minute as skipped until the next wave; a visit
 * throws instead, and its message is delivered again. A setting that was read and is missing
 * or broken stays `paused`: no later delivery would read it differently.
 */
export function costModeOrThrow(
  make: (onReadFailure: (why: 'unread' | 'unusable') => void) => () => Promise<CostMode>,
): () => Promise<CostMode> {
  let unread = false;
  const read = make((why) => {
    if (why === 'unread') unread = true;
  });
  return async () => {
    unread = false;
    const mode = await read();
    if (unread) throw new SettingsUnreadableError('The cost mode could not be read');
    return mode;
  };
}

/**
 * The switches for a visit. After a failed read the reader answers the last setting it read
 * (for 10 minutes, then all off: switching off holds while SSM cannot be read) and does not
 * read again for 30 seconds. Both are settings, and used as they are. Only a
 * container that has never read the switches has nothing but a guess: its answer throws, and
 * the visit comes back. The reader says when a read answered (a missing parameter is an
 * answer too).
 */
export function switchesOrThrow(
  make: (onReadFailure: () => void, onReadSuccess: () => void) => () => Promise<CatalogSwitches>,
): () => Promise<CatalogSwitches> {
  let everRead = false;
  const read = make(
    () => {},
    () => {
      everRead = true;
    },
  );
  return async () => {
    const switches = await read();
    if (!everRead) throw new SettingsUnreadableError('The catalog switches could not be read');
    return switches;
  };
}

/**
 * One fetcher a visit, with the visit's hooks. It never calls a host on the never-read list, on
 * any hop, nor (#572) a host another platform adapter owns than the one reading (`adapter`): a
 * site that redirects to Workday's while its adapter is off (#503) gets no request there. #387:
 * the board import's check reads through it too.
 */
export function catalogFetcher(
  { adapter, ...hooks }: VisitFetchHooks,
  /** Tests only: a mock dispatcher. */
  test: Pick<FetcherOptions, 'dispatcher'> = {},
): VisitFetcher {
  const fetcher = createFetcher({
    limits: VISIT_FETCH_LIMITS,
    refuseHost: (host) => isNeverRead(host) || ownedByOtherAdapter(host, adapter),
    ...hooks,
    ...test,
  });
  return {
    fetch: async (url, options) => {
      const page = await fetcher.fetch(url, options);
      return { url: page.url, text: decodeBody(page) };
    },
    fetchRobots: fetcher.fetchRobots,
  };
}

let cached: VisitDeps | undefined;
/** #399: the sponsor sources the readers match employers with, loaded before each visit. */
let sponsorMaps: SponsorMaps | undefined;

/** Built once per container: the switches and the cost mode are kept between visits. */
function visitDeps(): VisitDeps {
  if (cached) return cached;
  const {
    CATALOG_BOARDS_TABLE_NAME: boardsTable,
    CATALOG_JOBS_TABLE_NAME: jobsTable,
    DOCUMENTS_BUCKET_NAME: bucket,
    CATALOG_SWITCHES_PARAMETER: switches,
    CRAWL_LIMITS_PARAMETER: limits,
    TEST_SITE_URL: testSite,
  } = process.env;
  if (!boardsTable || !jobsTable || !bucket || !switches || !limits) {
    throw new Error(
      'CATALOG_BOARDS_TABLE_NAME, CATALOG_JOBS_TABLE_NAME, DOCUMENTS_BUCKET_NAME, CATALOG_SWITCHES_PARAMETER and CRAWL_LIMITS_PARAMETER must be set',
    );
  }
  const client = documentClient();
  const s3 = new S3Client({});
  const log: VisitDeps['log'] = (level, message, detail) => logger[level](message, detail ?? {});
  const sponsors = new SponsorMaps(new CatalogSponsorFiles(s3, bucket), log);
  sponsorMaps = sponsors;
  cached = {
    boards: new CatalogBoardRepository(client, boardsTable),
    visits: new CatalogVisitStore(client, boardsTable),
    jobs: new CatalogJobRepository(client, jobsTable),
    files: new CatalogVisitFiles(s3, bucket),
    descriptions: new CatalogDescriptions(s3, bucket),
    robots: new CatalogRobotsCache(client, boardsTable),
    // #373, personal and PR stacks only (infra tests keep it off the shared stacks and prod): the end-to-end test's fake
    // board, on the stack's own test site.
    ...(testSite ? { fixture: fixtureAdapter(new URL(testSite)) } : {}),
    // A missing or broken setting reads as all off, and `paused`; a read that failed throws.
    switches: switchesOrThrow((failed, answered) => ssmCatalogSwitches(switches, failed, answered)),
    costMode: keptFor(
      costModeOrThrow((failed) => ssmCostMode(limits, failed)),
      COST_MODE_CACHE_MS,
    ),
    // #380: the title table is parsed here, once a container (not when another script imports
    // this file).
    // #399: and each job's employer matched with the sponsor sources as last loaded (`handler`
    // loads them before each visit, a list visit and a `reclassify` one alike).
    readers: createJobReaders({ sponsors: () => sponsors.current() }),
    fetcher: catalogFetcher,
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log,
  };
  return cached;
}

function queueUrlFromArn(arn: string): string {
  const [, , , region, account, name] = arn.split(':');
  return `https://sqs.${region}.amazonaws.com/${account}/${name}`;
}

/** How often the queue delivers one message (its `maxReceiveCount`), from the stack. */
const deliveries = () => Number(process.env.CATALOG_VISIT_DELIVERIES ?? 3);

/** How long the queue hides a message it has delivered (its visibility timeout), from the stack. */
const hiddenSeconds = () => Number(process.env.CATALOG_VISIT_HIDDEN_SECONDS ?? 900);

let sqs: SQSClient | undefined;
const hideFor = async (record: SQSRecord, seconds: number) => {
  sqs ??= new SQSClient({});
  await sqs.send(
    new ChangeMessageVisibilityCommand({
      QueueUrl: queueUrlFromArn(record.eventSourceARN),
      ReceiptHandle: record.receiptHandle,
      VisibilityTimeout: seconds,
    }),
  );
};

/** What the handler does with the message itself. */
export interface MessageActions {
  /**
   * Hides the message for the queue's whole visibility timeout again, counted from now. The
   * queue's clock started when the message was received, which can be minutes before this
   * run did (an invocation that had to wait); the run could then still be going when the
   * message comes back, and the same visit would run twice at once.
   */
  hold: () => Promise<void>;
  /** Shortens a failed message's wait. A failure of its own is only logged. */
  retry: () => Promise<void>;
}

/**
 * #383: the visit's one line; #380: then one line a title the run left `unclassified` (the
 * daily report counts them by title), at most `UNCLASSIFIED_TITLES.perRun` a run.
 */
export function logVisit(
  report: VisitReport,
  log: (message: string, detail: Record<string, unknown>) => void = (message, detail) =>
    logger.info(message, detail),
) {
  const { unclassifiedTitles, ...line } = report;
  log(CATALOG_VISIT_LOGGED, { ...line });
  for (const [title, jobs] of unclassifiedTitles) {
    log(CATALOG_UNCLASSIFIED_LOGGED, { boardKey: report.boardKey, title, jobs });
  }
}

/** One record. */
export async function visitRecord(
  record: Pick<SQSRecord, 'body' | 'attributes' | 'messageId'>,
  deps: VisitDeps,
  { hold, retry }: MessageActions,
) {
  // The queue moves a message to its dead-letter queue after this many deliveries.
  const last = Number(record.attributes.ApproximateReceiveCount) >= deliveries();
  // #383: what the run wrote, logged even when it throws (see the catch).
  const partial = newVisitReport();
  let running = false;
  try {
    // First: a message that can no longer be held has been, or is about to be, delivered
    // again, and that delivery makes the visit. So a failure is thrown. Not on the last
    // delivery, which no other follows: there the visit is given back without a request to
    // the site (its lane may already be handing out the next message), so the board is
    // visited at the next wave and not two days later, when the planner would take it back.
    // The failure is thrown after that, so the message still reaches the dead-letter queue
    // and its alarm: a hold that fails for good (a permission taken away) must not go unseen.
    let unheld: unknown;
    await hold().catch((error: unknown) => {
      if (!last) throw error;
      unheld = error;
      logger.warn('Could not hold a visit message on its last delivery; its visit moves on', {
        messageId: record.messageId,
      });
    });
    running = true;
    const report = await runVisit(deps, record.body, {
      group: record.attributes.MessageGroupId,
      lastTry: last,
      ...(unheld === undefined ? {} : { release: 'not_held' }),
      report: partial,
    });
    running = false;
    logVisit(report);
    if (unheld !== undefined) throw unheld;
    return report;
  } catch (error) {
    // #383: the visit's line all the same, with what this run wrote: the next delivery finds
    // those jobs stored and does not count them again, so the dashboard and the daily report
    // would otherwise miss them. Not for a hold that failed after the visit was logged. A hold
    // of the mass-close guard is left to the delivery that ends the visit, so it counts once.
    if (running) logVisit({ ...partial, held: 0, outcome: 'error' });
    // On its last delivery the queue moves the message to its dead-letter queue, and the
    // board stays as it is until the planner takes the visit back.
    logger.error(
      last
        ? 'A catalog visit failed on its last delivery'
        : 'A catalog visit failed and will be delivered again',
      { messageId: record.messageId, error: error as Error },
    );
    // This run is over, so the message may come back soon: it finds its own visit `running`
    // and goes on.
    await retry().catch((failure: unknown) => {
      logger.warn('Could not shorten a failed visit message’s wait', { error: failure as Error });
    });
    throw error;
  }
}

/**
 * #372 (docs/flows/catalog.md, "Visits"): the visit queue's consumer. One message at a time
 * (the queue hands out one per lane; the event source takes one per invocation). An error is
 * thrown, so the queue delivers the message again, a minute later (then five): it then finds its own visit
 * `running` and goes on from the saved place. After the queue's retries the message goes to
 * the dead-letter queue, which alarms.
 */
export async function handler(event: SQSEvent, context: Context) {
  logger.addContext(context);
  const deps = visitDeps();
  for (const record of event.Records) {
    // #399: at most once an hour; a failed read keeps the last maps and never fails the visit.
    await sponsorMaps?.refresh();
    await visitRecord(record, deps, {
      hold: () => hideFor(record, hiddenSeconds()),
      retry: () =>
        hideFor(
          record,
          retryAfterSeconds(Number(record.attributes.ApproximateReceiveCount), deliveries()),
        ),
    });
  }
}
