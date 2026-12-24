/**
 * #857 (decision 0036): the read tools both the MCP server and the in-app chat offer: their
 * names, words, inputs and answers, in one place. Each reads only the caller's own data, through the
 * app's own GET routes (`ReadToolContext.read`), and can change nothing: there is no write here.
 *
 * Nothing in this file checks who may call a tool. The MCP server registers each behind its grant
 * check (`toolsFor` in mcp.ts); the chat offers only `CHAT_READ_TOOLS` (chat-tools.ts).
 */
import {
  type createLogger,
  type HttpResponse,
  json,
  type MissingKeywords,
  openAnswers,
  problem,
  type SkillAnswer,
  SPONSOR_FILTERS,
  sortMissing,
  type Tier,
  tailoringId as tailoringIdSchema,
  tailoringsQuery,
} from '@jobdeputy/shared';
import { type AgentScope, ROUTE_ACTIONS } from '@jobdeputy/shared/grants';
import { z } from 'zod';
import {
  type CatalogSearch,
  type CatalogSearchAnswer,
  CatalogUnavailableError,
  SEARCH_FAMILIES,
  SEARCH_PAGE_MAX,
} from './catalog-search.js';
import { type OverviewReads, overview, type Page } from './mcp-overview.js';
import { readPreferences, SEARCH_SETTINGS_READ } from './preference-tools.js';
import { readSaved, SAVED_SEARCH_INPUT, type SavedWants, searchWith } from './saved-search.js';

/** The app's own routes these tools read, and which of its APIs has each. GET routes only. */
export const READ_ROUTES = {
  'GET /me/profile': 'profile',
  'GET /me/preferences/search': 'profile',
  'GET /me/roles': 'profile',
  'GET /me/matches': 'jobs',
  'GET /me/applications': 'jobs',
  'GET /me/documents': 'documents',
  'GET /me/crawls': 'crawls',
  'GET /me/tailorings': 'tailoring',
  'GET /me/tailorings/{documentId}': 'tailoring',
} as const satisfies Record<`GET ${string}`, string>;
export type ReadRoute = keyof typeof READ_ROUTES;

/** The scopes a read tool can have: never one that writes. */
export type ReadScope = Extract<AgentScope, `${string}:read`>;

/** One caller, and how a tool reads for them. */
export interface ReadToolContext {
  tier: Tier;
  requestId: string;
  /** The web app's origin, for links to its pages (none where the stack has no site). */
  site?: string;
  /** Milliseconds now. */
  now: () => number;
  logger: Pick<ReturnType<typeof createLogger>, 'warn'>;
  /**
   * Whether this caller may also read what the scope covers: a tool's answer leaves out what they
   * may not. It does not say whether they may call the tool: that is checked before `run`.
   */
  may: (scope: AgentScope) => boolean;
  /** Told when an answer reads the profile beyond the tool's own scope (#274: the audit's note). */
  noteProfileRead: () => void;
  /** One of the app's own reads, in-process, as this caller. */
  read: (
    routeKey: ReadRoute,
    query?: Record<string, string>,
    path?: Record<string, string>,
  ) => Promise<HttpResponse>;
  /** #608: the shared catalog's open jobs. Absent: `search_jobs` answers that it can't search. */
  searchCatalog?: (search: CatalogSearch) => Promise<CatalogSearchAnswer>;
  /** #614: the person's answers to missing skills, and the skills their profile has. */
  skillContext?: () => Promise<SkillContext>;
}

interface SkillContext {
  answers: SkillAnswer[];
  held: string[];
}

/** A route's answer; `unread`: the parts of it that could not be read, and why (never values). */
export type ReadAnswer = HttpResponse & { unread?: string[] };

export interface ReadTool<Input extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  /** None: the tool takes no input. */
  inputSchema?: Input;
  scope: ReadScope;
  /** The one route its answer is, where there is one: a fault's log line names it. */
  route?: ReadRoute;
  /** The app page that shows the same. */
  page?: Page;
  /** `input` must have passed `inputSchema` (the MCP server's SDK, or `runChat`, checks it). */
  run(input: z.infer<z.ZodObject<Input>>, ctx: ReadToolContext): Promise<ReadAnswer>;
}

/** Types a tool's `run` by its own `inputSchema`. */
const tool = <Input extends z.ZodRawShape>(t: ReadTool<Input>): ReadTool<Input> => t;

/**
 * #399: the `sponsor` filter's and the `sponsorship` field's descriptions, the maintainer's
 * approved words (exact).
 */
const SPONSOR_FILTER_WORDS =
  "Optional visa-sponsorship filter. 'sponsors' keeps only jobs whose listing offers sponsorship, or, for jobs JobDeputy's shared catalog holds, whose employer is on a government record of visa sponsors (US: USCIS H-1B approvals; UK: the Home Office register of licensed sponsors). 'not_wont' hides only jobs whose listing says it won't sponsor. Leave it out to see every job.";
export const SPONSORSHIP_FIELD =
  "A job's `sponsorship`, where something is known: `from: 'job_text'` is what its listing says (`value` `sponsors` or `wont_sponsor`); otherwise its employer's government record (`uscis_h1b`: approved H-1B petitions, `approvals`, in `fiscalYear`; `uk_sponsor_register`: a licensed UK visa sponsor, as of `asOf`), naming the employer as the record spells it (`matchedName`). An employer's record shows it has sponsored before; it doesn't promise sponsorship for this role.";

/** #551: the daily top 3, as list_matches gives it. */
export const PICKS_FIELD =
  'JobDeputy may also pick up to 3 jobs a day for the person, each from another employer, from the open jobs it holds, without AI; such a match has `pickedOn`, its day. `picks: "latest"` gives only the newest day’s, best first: `picks.day`, `picks.isToday` (false: say which day they are from), `picks.picked` (how many were made; fewer than 3 means no more fitted, 0 that none did; `stoppedEarly`: more may have fitted), and on each job `pick.role` (the target role it matches) and `pick.pay` (`meets`: its stated pay meets their minimum; `not_stated`: it states none; `not_compared`: it could not be compared, such as another currency). `picks: null` means none was ever made: the person may not get daily picks, so don’t promise any. A pick has no description here (`hasDescription: false`): its employer’s page has it (`jobUrl`).';

/** What the skill answers change in an answer's body (undefined: as it was). */
export type SkillAnswersChange = (
  body: Record<string, unknown>,
  context: SkillContext,
) => Promise<Record<string, unknown> | undefined> | Record<string, unknown> | undefined;

/**
 * #614: an answer's JSON with the person's skill answers worked in, where the caller may read the
 * profile (`profile:read`). A failed read never fails the call (a write may already be done): the
 * answer goes as it was.
 */
export async function workInSkillAnswers(
  text: string,
  ctx: ReadToolContext,
  change: SkillAnswersChange,
): Promise<string> {
  if (!ctx.skillContext || !ctx.may('profile:read')) return text;
  try {
    const context = await ctx.skillContext();
    const body = await change(JSON.parse(text) as Record<string, unknown>, context);
    if (!body) return text;
    ctx.noteProfileRead();
    return JSON.stringify(body);
  } catch (error) {
    ctx.logger.warn('Skill answers left out', { error: error as Error });
    return text;
  }
}

/** The same for a route's answer; a refusal goes as it was. */
async function withSkillAnswers(
  res: HttpResponse,
  ctx: ReadToolContext,
  change: SkillAnswersChange,
): Promise<HttpResponse> {
  if (res.statusCode < 200 || res.statusCode >= 300) return res;
  return { ...res, body: await workInSkillAnswers(res.body, ctx, change) };
}

/** A tailored version with each score's missing keywords sorted by the person's answers. */
const sortedScores = (version: Record<string, unknown>, { answers, held }: SkillContext) =>
  Array.isArray(version.scores)
    ? {
        ...version,
        scores: (version.scores as MissingKeywords[]).map((s) => sortMissing(s, answers, held)),
      }
    : version;

const catalogUnavailable = (requestId: string) =>
  problem(503, 'Try again in a moment', {
    detail: 'JobDeputy could not search its jobs just now. Try again in a moment.',
    code: 'catalog-unavailable',
    requestId,
  });

/** Every shared read tool, by its name. */
export const READ_TOOLS = {
  get_overview: tool({
    name: 'get_overview',
    title: 'Where you stand',
    description:
      'Start here. The person’s JobDeputy at a glance: plan, what the profile is missing, résumés, how many matches, applications by stage, searches running, suggested next steps, and links to each page in the app.',
    scope: 'profile:read',
    run: async (_input, ctx) => {
      // Each read as the app's own route; one that can't be read is said, never a guess.
      const unread: string[] = [];
      const read = async (routeKey: ReadRoute, query?: Record<string, string>) => {
        // #237: a caller sees only the parts they may read (each route's own scope).
        const needs = ROUTE_ACTIONS[routeKey];
        if (!(needs && 'scope' in needs && (needs.scope === null || ctx.may(needs.scope)))) {
          unread.push(`${routeKey} not granted`);
          return undefined;
        }
        const res = await ctx.read(routeKey, query);
        if (res.statusCode >= 500) throw new Error(`${routeKey} answered ${res.statusCode}`);
        if (res.statusCode >= 200 && res.statusCode < 300) return JSON.parse(res.body);
        unread.push(`${routeKey} ${res.statusCode}`);
        return undefined;
      };
      const [profile, matches, applications, documents, crawls] = await Promise.all([
        read('GET /me/profile'),
        read('GET /me/matches'),
        read('GET /me/applications', { limit: '50' }),
        read('GET /me/documents'),
        read('GET /me/crawls', { limit: '10' }),
      ]);
      const reads: OverviewReads = { profile, matches, applications, documents, crawls };
      return { ...json(200, overview(reads, ctx.tier, ctx.site, ctx.now())), unread };
    },
  }),
  get_profile: tool({
    name: 'get_profile',
    title: 'Your profile',
    description:
      'The person’s JobDeputy profile: name, contact details, links, skills, languages, experience and education. `skillAnswers`: skills jobs asked for that they don’t have: `learning`, the ones they said they will learn (with the jobIds that asked), and `notForMe`. Neither is a skill they have: never say or write that it is, and don’t ask about them again.',
    scope: 'profile:read',
    route: 'GET /me/profile',
    page: 'profile',
    run: async (_input, ctx) =>
      withSkillAnswers(await ctx.read('GET /me/profile'), ctx, (body, { answers, held }) => {
        const open = openAnswers(answers, held);
        return {
          ...body,
          skillAnswers: {
            learning: open
              .filter((a) => a.answer === 'learning')
              .map(({ skill, jobIds, at }) => ({ skill, jobIds: jobIds ?? [], at })),
            notForMe: open.filter((a) => a.answer === 'not_for_me').map((a) => a.skill),
          },
        };
      }),
  }),
  // #615: what the person is looking for, as saved (preference-tools.ts).
  get_search_settings: tool({
    name: 'get_search_settings',
    title: 'What you are looking for',
    description: SEARCH_SETTINGS_READ,
    scope: 'profile:read',
    page: 'profile',
    run: (_input, ctx) => readPreferences(ctx.read),
  }),
  list_matches: tool({
    name: 'list_matches',
    title: 'Your matches',
    description: `Jobs JobDeputy found that fit the person, the best few per company, with each job’s stage and its match score where an AI scored it (a search an assistant started has none), and \`agentRating\` where an assistant saved its own (save_ratings); a job whose cover letter is ready has \`materials.coverLetterDocumentId\`. \`fit.reasons\` says why it was kept: \`pay_not_stated\` (they set a minimum pay and the job states none), \`posted_not_stated\` (they want only recent jobs and it states no date), and, while they see only known sponsors, \`sponsor_in_text\` (its text offers sponsorship) or \`sponsor_record\` (its employer is on a government record). ${SPONSORSHIP_FIELD} ${PICKS_FIELD}`,
    inputSchema: {
      sponsor: z.enum(SPONSOR_FILTERS).optional().describe(SPONSOR_FILTER_WORDS),
      picks: z
        .literal('latest')
        .optional()
        .describe('`latest`: only the newest day’s daily top 3. Leave it out for all matches.'),
    },
    scope: 'jobs:read',
    route: 'GET /me/matches',
    page: 'matches',
    run: ({ sponsor, picks }, ctx) =>
      ctx.read(
        'GET /me/matches',
        sponsor !== undefined || picks !== undefined
          ? { ...(sponsor ? { sponsor } : {}), ...(picks ? { picks } : {}) }
          : undefined,
      ),
  }),
  search_jobs: tool({
    name: 'search_jobs',
    title: 'Search jobs',
    description: `Searches the open jobs JobDeputy already holds, read from employers’ own careers boards and shared by everyone: for jobs the person hasn’t searched for yet (list_matches gives the ones already on their list). It covers IT jobs (software, data, cloud, security, QA, IT support, product, design, technical program management) in the countries the answer’s \`countries\` names; an empty \`countries\` means JobDeputy has none to show yet. Each job has its title, company, places, links and, where known, pay, level and visa sponsorship; its full description is on the employer’s page (\`jobUrl\`). \`total\` counts every job that fits; pass \`nextOffset\` as \`offset\` for more; \`partial\` means some jobs could not be read just now. What the person saved (get_search_settings) fills in what the call leaves out; what the call gives wins. \`savedFilters\` names the saved ones this search used: tell the person, and search without some or all of them with \`ignoreSaved\`. \`leftOut\` counts, for some filters, the jobs only that one left out. No \`savedFilters\` means none was used: none is saved, or this app may not read them. It saves nothing and doesn’t count toward the daily searches: once the person confirms one, find_jobs with its \`jobUrl\` reads it (one of their daily searches), and it shows in Jobs for you only if it fits their profile and target roles, so check get_search and never say it is saved before. Show a job’s \`credit\` where it has one. ${SPONSORSHIP_FIELD}`,
    inputSchema: {
      ...SAVED_SEARCH_INPUT,
      family: z.enum(SEARCH_FAMILIES).optional().describe('One kind of job.'),
      remote: z.boolean().optional().describe('true: only remote jobs.'),
      sponsor: z.enum(SPONSOR_FILTERS).optional().describe(SPONSOR_FILTER_WORDS),
      offset: z.number().int().min(0).max(100_000).optional(),
      limit: z.number().int().min(1).max(SEARCH_PAGE_MAX).optional(),
    },
    scope: 'jobs:read',
    run: async (asked, ctx) => {
      const { requestId } = ctx;
      if (!ctx.searchCatalog) return catalogUnavailable(requestId);
      // #619: the saved settings and roles, only where the caller may read them.
      let saved: SavedWants | undefined;
      if (ctx.may('profile:read') && !asked.ignoreSaved?.includes('all')) {
        ctx.noteProfileRead();
        const read = await readSaved(ctx.read);
        // Never a search that silently leaves out what the person saved.
        if ('statusCode' in read) return read;
        saved = read;
      }
      const { search, savedFilters } = searchWith(asked, saved);
      if (!search) {
        return problem(400, 'No country to search in', {
          detail:
            'Give a country (a two-letter code): no saved place of the person’s says where to search, or this app may not read them.',
          requestId,
        });
      }
      try {
        const found = await ctx.searchCatalog(search);
        return json(200, savedFilters ? { savedFilters, ...found } : found);
      } catch (error) {
        if (!(error instanceof CatalogUnavailableError)) throw error;
        ctx.logger.warn('Catalog search unavailable', { error });
        return catalogUnavailable(requestId);
      }
    },
  }),
  list_applications: tool({
    name: 'list_applications',
    title: 'Your applications',
    description:
      'Jobs the person has applied to, newest first, with each one’s stage (Applied, Interviewing, Offer, Rejected, Withdrawn). Pass `cursor` from a previous answer’s `nextCursor` for more.',
    inputSchema: { cursor: z.string().min(1).max(2048).optional() },
    scope: 'applications:read',
    route: 'GET /me/applications',
    page: 'applications',
    run: ({ cursor }, ctx) =>
      ctx.read('GET /me/applications', cursor !== undefined ? { cursor } : undefined),
  }),
  list_resumes: tool({
    name: 'list_resumes',
    title: 'Your résumés',
    description:
      'The person’s uploaded résumés (title, status, which one is the default), newest first. No file contents.',
    scope: 'documents:read',
    route: 'GET /me/documents',
    page: 'resumes',
    run: (_input, ctx) => ctx.read('GET /me/documents'),
  }),
  list_tailorings: tool({
    name: 'list_tailorings',
    title: 'A company’s tailored résumés',
    description:
      'The tailored versions of the person’s résumé for one company (`companyKey`, as list_matches shows it), newest first, each with its status and match scores (how much of what each job asks for the résumé covers), and how many of the month’s free tailored résumés and cover letters they have used. Drafts saved with save_drafts are listed too, marked with `draftedBy`: they are for the person to review, not résumés they chose, unless marked `usedAt` (the person chose it in JobDeputy).',
    inputSchema: {
      companyKey: tailoringsQuery.shape.companyKey.describe(
        'The company, as list_matches shows it (its companyKey).',
      ),
    },
    scope: 'documents:read',
    route: 'GET /me/tailorings',
    page: 'matches',
    run: async ({ companyKey }, ctx) =>
      withSkillAnswers(
        // #273: with the assistants' drafts (the app's own list leaves them out).
        await ctx.read('GET /me/tailorings', { companyKey, drafts: 'include' }),
        ctx,
        (body, context) =>
          Array.isArray(body.tailorings)
            ? {
                ...body,
                tailorings: (body.tailorings as Record<string, unknown>[]).map((v) =>
                  sortedScores(v, context),
                ),
              }
            : undefined,
      ),
  }),
  get_tailoring: tool({
    name: 'get_tailoring',
    title: 'A tailored résumé',
    description:
      'One tailored version, asked for by the person in the app (list_tailorings gives its documentId): its status, and when ready its match score for each job (before and after tailoring, and the job’s keywords the résumé still lacks, with `keywordSource`: `ai`, the full match score from the keywords an AI run found; `word_list`, an assistant’s draft scored against the technical skills JobDeputy found in code because no AI run has read the job, a skills match only, not the full match score: say so to the person; `missingUnproven` are the ones to ask the person about, once each; `missingLearning` are ones they said they will learn, which they do NOT have: don’t ask again; ones they answered “Not for me” are left out), the tailored résumé itself, and links to download it as PDF and DOCX. The links work for 5 minutes: give them to the person as they are; for fresh ones call this again and use only its `downloads`.',
    inputSchema: {
      documentId: tailoringIdSchema.describe(
        'The version’s documentId, as list_tailorings gives it.',
      ),
    },
    scope: 'documents:read',
    route: 'GET /me/tailorings/{documentId}',
    page: 'matches',
    run: async ({ documentId }, ctx) =>
      withSkillAnswers(
        await ctx.read('GET /me/tailorings/{documentId}', undefined, { documentId }),
        ctx,
        (body, context) => (Array.isArray(body.scores) ? sortedScores(body, context) : undefined),
      ),
  }),
};

/**
 * #857 (decision 0036): the only tools the in-app chat's model may call. A fixed list of its own:
 * a tool added above, or to the MCP server, never reaches the chat by itself, and the chat never
 * uses the MCP server's `toolsFor`, which checks no grant when it has no platform. Adding a name
 * needs a decision; `chat-read-tools.test.ts` pins the list, and that nothing in it can write.
 */
export const CHAT_READ_TOOLS = [
  'get_overview',
  'get_profile',
  'get_search_settings',
  'list_matches',
  'search_jobs',
  'list_applications',
  'list_resumes',
  'list_tailorings',
  'get_tailoring',
] as const satisfies readonly (keyof typeof READ_TOOLS)[];
