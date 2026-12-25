import { workdayCompanyName } from './workday-board.js';

/**
 * #1173: companies whose board gives no name: Ashby's and Lever's feeds never do. From each board's
 * own job page, read on 2026-12-24, as the company is commonly called: without a legal form or a
 * parent company. Every such board read is listed, also where the address already reads well: a
 * letter uses only a name from here (`knownCompanyName`). The sponsor records have their own
 * reviewed names (`SPONSOR_BOARDS`).
 */
const BOARD_NAMES: ReadonlyMap<string, string> = new Map(
  Object.entries({
    'ashby:1x': '1X',
    'ashby:42dot': '42dot',
    'ashby:airapps': 'Air Apps',
    'ashby:airwallex': 'Airwallex',
    'ashby:allarahealth': 'Allara Health',
    'ashby:alpacahealth': 'Alpaca Health',
    'ashby:anyone-ai': 'Anyone AI',
    'ashby:apex-technology-inc': 'Apex Technology',
    'ashby:applied': 'Applied Intuition',
    'ashby:barnes': 'Barnes & Thornburg',
    'ashby:base-power': 'Base Power',
    'ashby:baseten': 'Baseten',
    'ashby:bjakcareer': 'BJAK',
    'ashby:cerebras': 'Cerebras',
    'ashby:checkout.com': 'Checkout.com',
    'ashby:clera': 'Clera',
    'ashby:clickhouse': 'ClickHouse',
    'ashby:cognition': 'Cognition',
    'ashby:cohere': 'Cohere',
    'ashby:crusoe': 'Crusoe',
    'ashby:current-advisors': 'Current',
    'ashby:eliseai': 'EliseAI',
    'ashby:etched': 'Etched',
    'ashby:finni-health': 'Finni Health',
    'ashby:fireworks': 'Fireworks',
    'ashby:fluidstack': 'Fluidstack',
    'ashby:formenergy': 'Form Energy',
    'ashby:hadrian-automation': 'Hadrian Automation',
    'ashby:harmattan-ai': 'Harmattan AI',
    'ashby:harvey': 'Harvey',
    'ashby:hims-and-hers': 'Hims & Hers',
    'ashby:hirehangar': 'Hire Hangar',
    'ashby:horizon3ai': 'Horizon3.ai',
    'ashby:kong': 'Kong',
    'ashby:lambda': 'Lambda',
    'ashby:langchain': 'LangChain',
    'ashby:legionhealth': 'Legion Health',
    'ashby:legora': 'Legora',
    'ashby:leland': 'Leland',
    'ashby:lightspeedhq': 'Lightspeed Commerce',
    'ashby:lumilens': 'Lumilens',
    'ashby:maintainx': 'MaintainX',
    'ashby:mercor': 'Mercor',
    'ashby:mistral.ai': 'Mistral AI',
    'ashby:monday.com': 'monday.com',
    'ashby:neko-health': 'Neko Health',
    'ashby:notion': 'Notion',
    'ashby:openai': 'OpenAI',
    'ashby:pear-vc': 'Pear VC',
    'ashby:pennylane': 'Pennylane',
    'ashby:perk': 'Perk',
    'ashby:perplexity': 'Perplexity',
    'ashby:plaid': 'Plaid',
    'ashby:preply': 'Preply',
    'ashby:profound': 'Profound',
    'ashby:radiant-industries': 'Radiant Industries',
    'ashby:ramp': 'Ramp',
    'ashby:renuity': 'Renuity',
    'ashby:rivianvw.tech': 'Rivian and Volkswagen Group Technologies',
    'ashby:rogo': 'Rogo',
    'ashby:sailorhealth': 'Sailor Health',
    'ashby:saronic': 'Saronic',
    'ashby:sierra': 'Sierra',
    'ashby:skydio': 'Skydio',
    'ashby:snowflake': 'Snowflake',
    'ashby:talkiatry': 'Talkiatry',
    'ashby:temporal': 'Temporal',
    'ashby:teya': 'Teya',
    'ashby:the-exploration-company': 'The Exploration Company',
    'ashby:trm-labs': 'TRM Labs',
    'ashby:uipath': 'UiPath',
    'ashby:wayve': 'Wayve',
    'ashby:whoop': 'Whoop',
    'ashby:wonderful': 'Wonderful',
    'ashby:zip': 'Zip',
    'lever:palantir': 'Palantir',
  }),
);

/** An address in plain words: "acme-robotics". Not "acme.com" or "acme/jobs". */
const PLAIN_ADDRESS = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

/** A board's address in its key: "acme" of "ashby:acme", and of "lever:eu:acme". */
export const boardAddress = (boardKey: string): string =>
  boardKey.replace(/^lever:eu:/i, 'lever:').replace(/^[^:]*:/, '');

/**
 * #1175: the company's name where it is checked, for what is sent in the person's name (a letter).
 * Never one made from an address, which is a guess.
 */
export const knownCompanyName = (boardKey: string): string | undefined =>
  BOARD_NAMES.get(boardKey.toLowerCase());

/**
 * The company a board's key names, as people write it, for a job with no `companyName`
 * ("ashby:openai" is OpenAI): its known name, a Workday board's tenant, else its address, tidied.
 * None when the address is not plain words ("oracle:acme.example.com/cx_1").
 */
export function boardCompany(boardKey: string): string | undefined {
  const known = knownCompanyName(boardKey) ?? workdayCompanyName(boardKey);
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
