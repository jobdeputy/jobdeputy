import { workdayCompanyName } from './workday-board.js';

/**
 * #1173: companies whose board gives no name (Ashby's and Lever's feeds never do) and whose address
 * does not say how the name is written. From each board's own job page, read on
 * 2026-12-24, as the company is commonly called: without a legal form or a parent company. For showing and searching only: the
 * sponsor records have their own reviewed names (`SPONSOR_BOARDS`).
 */
const BOARD_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    'ashby:1x': '1X',
    'ashby:airapps': 'Air Apps',
    'ashby:allarahealth': 'Allara Health',
    'ashby:alpacahealth': 'Alpaca Health',
    'ashby:anyone-ai': 'Anyone AI',
    'ashby:apex-technology-inc': 'Apex Technology',
    'ashby:applied': 'Applied Intuition',
    'ashby:barnes': 'Barnes & Thornburg',
    'ashby:bjakcareer': 'BJAK',
    'ashby:checkout.com': 'Checkout.com',
    'ashby:clickhouse': 'ClickHouse',
    'ashby:current-advisors': 'Current',
    'ashby:eliseai': 'EliseAI',
    'ashby:formenergy': 'Form Energy',
    'ashby:harmattan-ai': 'Harmattan AI',
    'ashby:hims-and-hers': 'Hims & Hers',
    'ashby:hirehangar': 'Hire Hangar',
    'ashby:horizon3ai': 'Horizon3.ai',
    'ashby:langchain': 'LangChain',
    'ashby:legionhealth': 'Legion Health',
    'ashby:lightspeedhq': 'Lightspeed Commerce',
    'ashby:maintainx': 'MaintainX',
    'ashby:mistral.ai': 'Mistral AI',
    'ashby:monday.com': 'monday.com',
    'ashby:openai': 'OpenAI',
    'ashby:pear-vc': 'Pear VC',
    'ashby:rivianvw.tech': 'Rivian and Volkswagen Group Technologies',
    'ashby:sailorhealth': 'Sailor Health',
    'ashby:trm-labs': 'TRM Labs',
    'ashby:uipath': 'UiPath',
  }),
);

/** An address in plain words: "acme-robotics". Not "acme.com" or "acme/jobs". */
const PLAIN_ADDRESS = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

/** A board's address in its key: "acme" of "ashby:acme", and of "lever:eu:acme". */
export const boardAddress = (boardKey: string): string =>
  boardKey.replace(/^lever:eu:/i, 'lever:').replace(/^[^:]*:/, '');

/**
 * The company a board's key names, as people write it, for a job with no `companyName`
 * ("ashby:openai" is OpenAI): its known name, a Workday board's tenant, else its address, tidied.
 * None when the address is not plain words ("oracle:acme.example.com/cx_1").
 */
export function boardCompany(boardKey: string): string | undefined {
  const known = BOARD_NAMES.get(boardKey.toLowerCase()) ?? workdayCompanyName(boardKey);
  if (known !== undefined) return known;
  const address = boardAddress(boardKey);
  if (!PLAIN_ADDRESS.test(address)) return undefined;
  return address
    .split(/[-_]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/** The same, for where something must be shown: else the board's address as it is. */
export const boardCompanyName = (boardKey: string): string =>
  boardCompany(boardKey) ?? boardAddress(boardKey);
