import { planVisits } from '@jobdeputy/catalog';
import {
  CatalogBoardRepository,
  documentClient,
  ssmCatalogSwitches,
  ssmCrawlLimits,
} from '@jobdeputy/db';
import { createLogger } from '@jobdeputy/shared';

const logger = createLogger('catalog-planner');

/**
 * #371 (docs/flows/catalog.md, "Planner"): once an hour on the shared stacks, queues the boards
 * that are due. Each write sets `visit.state = queued`, and the table's stream and Pipe send it
 * to the visit queue in the board's lane. It reads the switches and the cost mode on every run
 * (fails closed), so a stopped catalog queues nothing but an opted-out board's closing visit.
 */
export async function handler() {
  const { CATALOG_BOARDS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER, CRAWL_LIMITS_PARAMETER } =
    process.env;
  if (!CATALOG_BOARDS_TABLE_NAME || !CATALOG_SWITCHES_PARAMETER || !CRAWL_LIMITS_PARAMETER) {
    throw new Error(
      'CATALOG_BOARDS_TABLE_NAME, CATALOG_SWITCHES_PARAMETER and CRAWL_LIMITS_PARAMETER must be set',
    );
  }
  const boards = new CatalogBoardRepository(documentClient(), CATALOG_BOARDS_TABLE_NAME);
  const switches = ssmCatalogSwitches(CATALOG_SWITCHES_PARAMETER);
  const limits = ssmCrawlLimits(CRAWL_LIMITS_PARAMETER);
  const result = await planVisits(
    {
      switches,
      costMode: async () => (await limits()).costMode,
      scan: () => boards.scanBoards(),
      requestVisit: (boardKey, request) => boards.requestVisit(boardKey, request),
      now: () => new Date(),
    },
    (message, detail) => logger.warn(message, detail),
  );
  logger.info('Planned catalog visits', { ...result });
  return result;
}
