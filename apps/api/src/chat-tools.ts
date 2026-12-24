import { CHAT_LIMITS, type ChatTool } from '@jobdeputy/llm';
import {
  callerFromEvent,
  type createLogger,
  type HttpResponse,
  type SkillAnswer,
} from '@jobdeputy/shared';
import { type ChatEvent, webAddress } from '@jobdeputy/shared/chat';
import type { AgentScope } from '@jobdeputy/shared/grants';
import { apiEvent, type ReadApis, readAs } from './app-reads.js';
import { changeTools } from './chat-changes.js';
import { pageUrl } from './mcp-overview.js';
import {
  CHAT_READ_TOOLS,
  PICKS_FIELD,
  READ_TOOLS,
  type ReadTool,
  type ReadToolContext,
  SPONSORSHIP_FIELD,
} from './read-tools.js';

/**
 * #857 (decision 0036): the shared read tools as the in-app chat's model gets them: only
 * `CHAT_READ_TOOLS`, each reading as the person who sent the message; and beside them the changes it
 * may suggest (chat-changes.ts). Nothing here can write.
 */

/** What a chat may read, and no more: no write, and nothing a new scope would add by itself. */
const CHAT_SCOPES: ReadonlySet<AgentScope> = new Set([
  'profile:read',
  'jobs:read',
  'documents:read',
  'applications:read',
]);

export interface ChatToolDeps {
  apis: ReadApis;
  searchCatalog?: ReadToolContext['searchCatalog'];
  skillContext: (userId: string) => Promise<{ answers: SkillAnswer[]; held: string[] }>;
  /** The web app's origin, for links to its pages. */
  site: string;
  now: () => number;
  logger: Pick<ReturnType<typeof createLogger>, 'info' | 'warn'>;
}

/** Who sent the message, as their verified sign-in says. */
export interface ChatCaller {
  claims: Record<string, unknown>;
  requestId: string;
}

/**
 * How the chat reads: as this person, through the app's own GET routes. It is no assistant (0036):
 * no grant, no platform, no agent limit, and no line in the person's activity saying one read.
 */
export function chatContext(
  { claims, requestId }: ChatCaller,
  deps: ChatToolDeps,
): ReadToolContext {
  // As the MCP server's reads, without the web app's scope: with it, Matches is put in an order
  // that depends on the person's right-to-work answers, which are not to reach their provider.
  const asChat = { ...claims, scope: '' };
  const caller = callerFromEvent(apiEvent('GET /me/profile', asChat, requestId));
  if (!caller) throw new Error('A chat needs a signed-in person');
  return {
    tier: caller.tier,
    requestId,
    site: deps.site,
    now: deps.now,
    logger: deps.logger,
    may: (scope) => CHAT_SCOPES.has(scope),
    // Only the MCP server notes an assistant's reads.
    noteProfileRead: () => {},
    read: readAs(deps.apis, asChat, requestId),
    ...(deps.searchCatalog ? { searchCatalog: deps.searchCatalog } : {}),
    skillContext: () => deps.skillContext(caller.userId),
  };
}

type ChatToolName = (typeof CHAT_READ_TOOLS)[number];

/**
 * The chat's own words for a tool whose shared ones name a tool the chat doesn't have, or promise
 * what it leaves out (`chat-tools.test.ts` checks both). The others are told as they are.
 */
const DESCRIPTIONS: Partial<Record<ChatToolName, string>> = {
  get_search_settings:
    'What the person is looking for, as saved in JobDeputy: `search` (places, workplace, job types, minimum pay, levels, excluded words, `sponsorsOnly`: only employers known to sponsor, `excludeCompanies`: companies left out, `postedWithin`: only jobs posted that recently, and `payStatedOnly`: only jobs that state pay) and `roles` (their target roles).',
  list_matches: `Jobs JobDeputy found that fit the person, the best few per company, with each job’s stage and its match score where an AI scored it, and \`agentRating\` where an assistant they connected rated it; a job whose cover letter is ready has \`materials.coverLetterDocumentId\`. \`fit.reasons\` says why it was kept: \`pay_not_stated\` (they set a minimum pay and the job states none), \`posted_not_stated\` (they want only recent jobs and it states no date), and, while they see only known sponsors, \`sponsor_in_text\` (its text offers sponsorship) or \`sponsor_record\` (its employer is on a government record). ${SPONSORSHIP_FIELD} ${PICKS_FIELD}`,
  search_jobs: `Searches the open jobs JobDeputy already holds, read from employers’ own careers boards and shared by everyone: for jobs the person hasn’t searched for yet (list_matches gives the ones already on their list). It covers IT jobs (software, data, cloud, security, QA, IT support, product, design, technical program management) in the countries the answer’s \`countries\` names; an empty \`countries\` means JobDeputy has none to show yet. Each job has its title, company, places, links and, where known, pay, level and visa sponsorship; its full description is on the employer’s page (\`jobUrl\`). \`total\` counts every job that fits; pass \`nextOffset\` as \`offset\` for more; \`partial\` means some jobs could not be read just now. What the person saved (get_search_settings) fills in what the call leaves out; what the call gives wins. \`savedFilters\` names the saved ones this search used: tell the person, and search without some or all of them with \`ignoreSaved\`. \`leftOut\` counts, for some filters, the jobs only that one left out. It saves nothing: a job found here is not on the person’s list. Show a job’s \`credit\` where it has one. ${SPONSORSHIP_FIELD}`,
  list_tailorings:
    'The tailored versions of the person’s résumé for one company (`companyKey`, as list_matches shows it), newest first, each with its status and match scores (how much of what each job asks for the résumé covers), and how many of the month’s free tailored résumés and cover letters they have used. One marked with `draftedBy` is a draft an assistant they connected wrote for them to review, not a résumé they chose, unless marked `usedAt` (the person chose it in JobDeputy).',
  get_tailoring:
    'One tailored version (list_tailorings gives its documentId): its status, and when ready the tailored résumé itself and its match score for each job (before and after tailoring, and the job’s keywords the résumé still lacks, with `keywordSource`: `ai`, the full match score from the keywords an AI run found; `word_list`, an assistant’s draft scored against the technical skills JobDeputy found in code because no AI run has read the job, a skills match only, not the full match score: say so to the person; `missingUnproven` are ones the person may or may not have; `missingLearning` are ones they said they will learn, which they do NOT have). It has no files: the person downloads the PDF and DOCX on the JobDeputy page the answer names.',
};

/** Drops what a chat may not show (0036, Safety): the 5-minute links to a tailored résumé's files. */
function withoutDownloads(body: string): string {
  const { downloads: _links, ...rest } = JSON.parse(body) as Record<string, unknown>;
  return JSON.stringify(rest);
}

const isOk = (res: HttpResponse) => res.statusCode >= 200 && res.statusCode < 300;

/** The catalog can't be read just now: said to the model, as the MCP server does, not a fault. */
const isCatalogDown = (res: HttpResponse) =>
  res.statusCode === 503 && JSON.parse(res.body).code === 'catalog-unavailable';

/** The lookups whose answer lists jobs (`jobs`), each with its addresses in the fields below. */
const JOB_LISTS: ReadonlySet<ChatToolName> = new Set([
  'list_matches',
  'search_jobs',
  'list_applications',
]);

/**
 * The jobs' addresses in a lookup's answer: from those two fields alone, never from a text that
 * someone wrote (a title, a description). `text` is what the model gets: one past the size it reads
 * is left out, so the list stays short.
 */
function jobLinks(name: ChatToolName, body: string, text: string): string[] {
  if (!JOB_LISTS.has(name)) return [];
  const { jobs } = JSON.parse(body) as { jobs?: { jobUrl?: unknown; applyUrl?: unknown }[] };
  const read = text.slice(0, CHAT_LIMITS.toolResultChars);
  const links = (jobs ?? [])
    .flatMap(({ jobUrl, applyUrl }) => [jobUrl, applyUrl])
    .filter((link): link is string => typeof link === 'string' && webAddress(link) !== undefined)
    .filter((link) => read.includes(JSON.stringify(link)));
  return [...new Set(links)];
}

/** What a tool gives the person's browser, beside its answer to the model. */
export type ToolEvent = Extract<ChatEvent, { type: 'links' | 'change' }>;

/** The chat's tools for one message, for `runChat`. `tell` hears what goes to the browser. */
export function chatTools(
  caller: ChatCaller,
  deps: ChatToolDeps,
  tell: (event: ToolEvent) => void,
): ChatTool[] {
  const ctx = chatContext(caller, deps);
  const changes = changeTools(ctx, (change) => tell({ type: 'change', change }));
  return [...readTools(ctx, deps, tell), ...changes.map((tool) => logged(tool, deps))];
}

/** One log line for a suggestion: which tool, how long. Never what was suggested. */
function logged(tool: ChatTool, deps: ChatToolDeps): ChatTool {
  return {
    ...tool,
    run: async (input) => {
      const started = deps.now();
      let outcome = 'error';
      try {
        const answer = await tool.run(input);
        outcome = 'answered';
        return answer;
      } finally {
        deps.logger.info('Chat suggestion', {
          tool: tool.name,
          outcome,
          ms: deps.now() - started,
        });
      }
    },
  };
}

function readTools(
  ctx: ReadToolContext,
  deps: ChatToolDeps,
  tell: (event: ToolEvent) => void,
): ChatTool[] {
  return CHAT_READ_TOOLS.map((name): ChatTool => {
    const tool: ReadTool = READ_TOOLS[name];
    const page = tool.page && pageUrl(deps.site, tool.page);
    return {
      name,
      description: DESCRIPTIONS[name] ?? tool.description,
      inputSchema: tool.inputSchema ?? {},
      run: async (input) => {
        const started = deps.now();
        let outcome = 'error';
        try {
          const res = await tool.run(input, ctx);
          outcome = String(res.statusCode);
          if (res.statusCode >= 500 && !isCatalogDown(res)) {
            throw new Error(`${name} answered ${res.statusCode}`);
          }
          // The person's own problem (nothing with that ID, say): the app's safe words for it.
          if (!isOk(res)) return res.body;
          if (res.unread?.length) outcome = `${outcome} partial: ${res.unread.join(', ')}`;
          const body = name === 'get_tailoring' ? withoutDownloads(res.body) : res.body;
          // First, so that a long answer cut to size keeps it.
          const text = page ? `Open in JobDeputy: ${page}\n${body}` : body;
          const links = jobLinks(name, body, text);
          if (links.length > 0) tell({ type: 'links', links });
          return text;
        } finally {
          // Which tool, how it went, how long: never who, what was asked or what was found.
          deps.logger.info('Chat lookup', { tool: name, outcome, ms: deps.now() - started });
        }
      },
    };
  });
}
