import { S3Client } from '@aws-sdk/client-s3';
import { isNeverRead } from '@jobdeputy/catalog';
import {
  CatalogBoardRepository,
  CatalogJobRepository,
  CatalogRobotsCache,
  CatalogVisitFiles,
  CatalogVisitStore,
  documentClient,
  ssmCatalogSwitches,
  ssmCostMode,
} from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';
import type { Context, SQSEvent } from 'aws-lambda';
import { runVisit, type VisitDeps } from './catalog-visit.js';
import { createFetcher, decodeBody } from './fetch/fetcher.js';

const logger = createLogger('catalog-visit');

let cached: VisitDeps | undefined;

/** Built once per container: the switches and the cost mode are cached between visits. */
function visitDeps(): VisitDeps {
  if (cached) return cached;
  const {
    CATALOG_BOARDS_TABLE_NAME: boardsTable,
    CATALOG_JOBS_TABLE_NAME: jobsTable,
    DOCUMENTS_BUCKET_NAME: bucket,
    CATALOG_SWITCHES_PARAMETER: switches,
    CRAWL_LIMITS_PARAMETER: limits,
  } = process.env;
  if (!boardsTable || !jobsTable || !bucket || !switches || !limits) {
    throw new Error(
      'CATALOG_BOARDS_TABLE_NAME, CATALOG_JOBS_TABLE_NAME, DOCUMENTS_BUCKET_NAME, CATALOG_SWITCHES_PARAMETER and CRAWL_LIMITS_PARAMETER must be set',
    );
  }
  const client = documentClient();
  cached = {
    boards: new CatalogBoardRepository(client, boardsTable),
    visits: new CatalogVisitStore(client, boardsTable),
    jobs: new CatalogJobRepository(client, jobsTable),
    files: new CatalogVisitFiles(new S3Client({}), bucket),
    robots: new CatalogRobotsCache(client, boardsTable),
    // Both fail closed: switches that cannot be read are all off, and the cost mode `paused`.
    switches: ssmCatalogSwitches(switches),
    costMode: ssmCostMode(limits),
    fetcher: (hooks) => {
      // One fetcher a visit. It never calls a host on the never-read list, on any hop.
      const fetcher = createFetcher({ refuseHost: isNeverRead, ...hooks });
      return {
        fetch: async (url, options) => {
          const page = await fetcher.fetch(url, options);
          return { url: page.url, text: decodeBody(page) };
        },
        fetchRobots: fetcher.fetchRobots,
      };
    },
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (level, message, detail) => logger[level](message, detail ?? {}),
  };
  return cached;
}

/**
 * #372 (docs/flows/catalog.md, "Visits"): the visit queue's consumer. One message at a time
 * (the queue hands out one per lane; the event source takes one per invocation). An error is
 * thrown, so the queue delivers the message again: it then finds its own visit `running` and
 * goes on from the saved place. After the queue's retries the message goes to the dead-letter
 * queue, which alarms.
 */
export async function handler(event: SQSEvent, context: Context) {
  logger.addContext(context);
  const deps = visitDeps();
  for (const record of event.Records) {
    const report = await runVisit(deps, record.body);
    logger.info('Catalog visit', { ...report });
  }
}
