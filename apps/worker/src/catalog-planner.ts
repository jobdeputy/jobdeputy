import { planVisits } from '@jobdeputy/catalog';
import {
  CatalogBoardRepository,
  documentClient,
  ssmCatalogSwitches,
  ssmCostMode,
} from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';
import type { Context } from 'aws-lambda';

const logger = createLogger('catalog-planner');

/**
 * #371 (docs/flows/catalog.md, "Planner"): twice an hour (:05, :35) on the shared stacks, queues the boards
 * that are due. Each write sets `visit.state = queued`, and the table's stream and Pipe send it
 * to the visit queue in the board's lane. It reads the switches and the cost mode on every run
 * (fails closed), so a stopped catalog queues nothing but an opted-out board's closing visit.
 */
export async function handler(_event: unknown, context: Context) {
  logger.addContext(context);
  const { CATALOG_BOARDS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER, CRAWL_LIMITS_PARAMETER } =
    process.env;
  if (!CATALOG_BOARDS_TABLE_NAME || !CATALOG_SWITCHES_PARAMETER || !CRAWL_LIMITS_PARAMETER) {
    throw new Error(
      'CATALOG_BOARDS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER and CRAWL_LIMITS_PARAMETER must be set',
    );
  }
  const boards = new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME);
  // A setting that cannot be read queues nothing (fails closed), and the run then fails, so the
  // alarm tells someone. Switches that are missing or invalid read as off, a choice: the run
  // succeeds. Crawl limits that are missing or broken fail it, like a failed read.
  let readFailed = false;
  const failed = () => {
    readFailed = true;
  };
  const switches = ssmCatalogSwitches(CATALOG_SWITCHES_PARAMETER, failed);
  const result = await planVisits(
    {
      switches,
      // Fails closed: a setting it cannot read is `paused`.
      costMode: ssmCostMode(CRAWL_LIMITS_PARAMETER, failed),
      scan: () => boards.scanBoards(),
      requestVisit: (boardKey, request) => boards.requestVisit(boardKey, request),
      releaseVisit: (key, seen) => boards.releaseVisit(key, seen),
      now: () => new Date(),
    },
    (level, message, detail) =>
      level === 'error' ? logger.error(message, detail) : logger.info(message, detail),
  );
  logger.info('Planned catalog visits', { ...result });
  if (readFailed) throw new Error('Could not read the catalog switches or the cost mode');
  return result;
}
