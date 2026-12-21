/**
 * #623: boards whose employer files under a name the board does not give, reviewed by hand
 * against the sources (USCIS H-1B Employer Data Hub FY2023; the UK register of licensed sponsors,
 * 2026-12-11). By the board's key, so an entry speaks for that employer alone, never for another
 * with the same brand ("Motive", "Planet").
 *
 * Two kinds:
 * - A board with no name: Ashby's and Lever's feeds give none, so a visit knows the employer only
 *   by the board's key (`ashby:snowflake`). The address is not taken as a name: `ashby:zip` is
 *   not "ZIP CO US INC", and `ashby:applied` is Applied Intuition.
 * - A board whose name is a brand, a new name, or a product of the employer.
 *
 * A country's entry decides there: its first name the source holds, or no match. A country with
 * no entry goes by the name rules. Only employers whose legal name is certain; when in doubt,
 * no entry (unknown).
 */

import type { SponsorBoards } from './sponsors.js';

export const SPONSOR_BOARDS: SponsorBoards = {
  // No name in the feed.
  'ashby:airwallex': { US: ['Airwallex US LLC'], GB: ['Airwallex (UK) Limited'] },
  'ashby:applied': { US: ['Applied Intuition Inc'], GB: ['Applied Intuition UK Ltd'] },
  'ashby:baseten': { US: ['Baseten Labs Inc'] },
  'ashby:cerebras': { US: ['Cerebras Systems Inc'] },
  'ashby:clickhouse': { US: ['ClickHouse Inc'] },
  'ashby:cohere': { US: ['Cohere US Inc'], GB: ['Cohere UK Ltd'] },
  'ashby:fluidstack': { GB: ['Fluidstack Ltd'] },
  'ashby:formenergy': { US: ['Form Energy Inc'] },
  'ashby:harvey': { GB: ['Harvey AI UK Ltd'] },
  'ashby:hims-and-hers': { US: ['Hims Inc'] },
  // Not the UK register's bare "Kong".
  'ashby:kong': { US: ['Kong Inc'] },
  'ashby:maintainx': { US: ['MaintainX Inc'] },
  'ashby:mistral.ai': { GB: ['Mistral AI UK Limited'] },
  'ashby:monday.com': { GB: ['monday.com 2020 UK Ltd'] },
  'ashby:neko-health': { GB: ['Neko Health UK Limited'] },
  'ashby:notion': { US: ['Notion Labs Inc'] },
  'ashby:openai': { GB: ['OpenAI UK Ltd'] },
  'ashby:perplexity': { GB: ['Perplexity AI Ltd'] },
  'ashby:plaid': { US: ['Plaid Inc'] },
  'ashby:ramp': { US: ['Ramp Business Corporation'], GB: ['Ramp Business UK Ltd'] },
  'ashby:skydio': { US: ['Skydio Inc'] },
  'ashby:snowflake': { US: ['Snowflake Inc'] },
  'ashby:temporal': { US: ['Temporal Technologies Inc'] },
  'ashby:trm-labs': { US: ['TRM Labs Inc'], GB: ['TRM Labs UK Ltd'] },
  'ashby:uipath': { US: ['UiPath Inc'], GB: ['UiPath UK Limited'] },
  'ashby:wayve': { GB: ['Wayve Technologies Ltd'] },
  'ashby:whoop': { US: ['Whoop Inc'] },
  'lever:palantir': {
    US: ['Palantir Technologies Inc'],
    GB: ['Palantir Technologies UK Limited'],
  },

  // Named by a brand, a new name or a product.
  'greenhouse:anthropic': { US: ['Anthropic PBC D B A Anthropic Inc', 'Anthropic PBC'] },
  'greenhouse:axon': { US: ['Axon Enterprise Inc'], GB: ['Axon Public Safety UK Limited'] },
  'greenhouse:cannondesign': { US: ['Cannon Design Inc'] },
  'greenhouse:coupang': { US: ['Coupang Global LLC'] },
  'greenhouse:drweng': { US: ['DRW Holdings LLC'], GB: ['DRW Investments (UK) Ltd'] },
  'greenhouse:esri': { US: ['Environmental Systems Research Institute Inc ESRI'] },
  'greenhouse:figureai': { US: ['Figure AI Inc'] },
  'greenhouse:flyzipline': { US: ['Zipline Intl Inc'] },
  'greenhouse:gleanwork': { US: ['Glean Technologies Inc'] },
  'greenhouse:gomotive': { US: ['Motive Technologies Inc'] },
  'greenhouse:guidepoint': {
    US: ['Guidepoint Global LLC'],
    GB: ['Guidepoint Global UK Limited'],
  },
  // Named "Fin", its product.
  'greenhouse:intercom': { US: ['Intercom Inc'], GB: ['Intercom Software UK Limited'] },
  'greenhouse:lucidmotors': { US: ['Lucid USA Inc'] },
  'greenhouse:nice': { US: ['NICE Systems Inc'], GB: ['NICE Systems UK Limited'] },
  'greenhouse:optiverus': { US: ['Optiver Services US LLC'] },
  'greenhouse:oscar': { US: ['Oscar Management Corporation'] },
  'greenhouse:planetlabs': { US: ['Planet Labs PBC'] },
  // Named "Everpure", its new name.
  'greenhouse:purestorage': { US: ['Pure Storage Inc'], GB: ['Pure Storage UK Limited'] },
  'greenhouse:robinhood': { US: ['Robinhood Markets Inc'] },
  'greenhouse:sharkninjaoperatingllc': {
    US: ['SharkNinja Operating LLC'],
    GB: ['SharkNinja Europe Ltd'],
  },
  'greenhouse:sonyinteractiveentertainmentglobal': {
    US: ['Sony Interactive Entertainment LLC'],
    GB: ['Sony Interactive Entertainment Europe Limited'],
  },
  'greenhouse:sonymusicentertainment': {
    US: ['Sony Music Entertainment'],
    GB: ['Sony Music Entertainment UK Limited'],
  },
  // Named "Navan", its new name.
  'greenhouse:tripactions': { US: ['TripActions Inc'] },
  'greenhouse:twitch': { US: ['Twitch Interactive Inc'] },
  'greenhouse:via': { US: ['Via Transportation Inc'], GB: ['Via Transportation UK Ltd.'] },
  'greenhouse:welbehealth': { US: ['Welbe Health LLC'] },
};
