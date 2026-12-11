import {
  type AdapterContext,
  type AdapterResponse,
  type BoardRef,
  hostChecked,
  jobsValidator,
  type ListedJob,
  type ListFrom,
  type ListResult,
  listValidator,
  type SourceAdapter,
} from './adapter.js';
import {
  type Board,
  boardFromUrl,
  boardKey,
  type FeedRequest,
  feedRequest,
  WORKDAY_HOST,
  WORKDAY_SITE_HOST,
} from './boards.js';
import { FeedFormatError, type FeedPage, parseFeed } from './feeds.js';
import type { ExtractedJob } from './job.js';

/**
 * The five job-board feeds the crawl has read since T07a (decision 0008, #64 for Workable),
 * behind the source adapter interface. Each one's requests and parsing stay in boards.ts and
 * feeds.ts; an adapter adds its hosts, its lane, the catalog's key and the validator. A
 * platform only the catalog reads (#392: gem.ts, rippling.ts) brings its own links, requests
 * and reader to the same `feedAdapter`.
 */

type Ats = BoardRef['ats'];
type RefOf<A extends Ats> = Extract<BoardRef, { ats: A }>;

/** A cursor is the number of jobs already read (the feed's own offset). */
const CURSOR = /^\d{1,7}$/;

function offsetOf(from: ListFrom): number {
  if (from.cursor === undefined) return 0;
  if (!CURSOR.test(from.cursor)) throw new RangeError(`Not a cursor: ${from.cursor}`);
  return Number(from.cursor);
}

export interface FeedConfig<A extends Ats> {
  id: A;
  hosts: RegExp[];
  termsUrl: string;
  reviewedOn: string;
  supports: SourceAdapter['supports'];
  /**
   * One request reads the whole list, and the answer changes whenever a posting does (its
   * description included), so a validator can tell an unchanged board.
   */
  validates: boolean;
  /**
   * #397 review: the validator hashes the jobs the answer gave, not the answer itself, for a
   * feed whose answer moves with no job changing (Zoho Recruit's channel time, Keka's days since
   * posting). Absent: the whole answer, as for every adapter before #397.
   */
  validatesJobs?: true;
  host(ref: RefOf<A>): string;
  catalogKey?(ref: RefOf<A>): string;
  /** The posting a listed job is read from, when the board has an endpoint for one. */
  posting?(ref: RefOf<A>, job: ListedJob): string | undefined;
  /**
   * #392: a platform the per-person crawl does not read brings its own links, requests and
   * reader. Without them, boards.ts and feeds.ts (the crawl's five platforms) are used.
   */
  own?: {
    boardFromUrl(url: URL): RefOf<A> | undefined;
    request(ref: RefOf<A>, offset: number): FeedRequest;
    parse(ref: RefOf<A>, body: string, offset: number, now: Date, companyKey: string): FeedPage;
    /**
     * #397 review: a look at the answer before it is parsed (its final address, after any
     * redirect), to throw a board-level error for an answer that says the board is gone. Absent:
     * every answer is parsed.
     */
    refuse?(ref: RefOf<A>, response: AdapterResponse): void;
  };
}

/** One feed adapter: hosts, lane, key, validator and paging around a platform's reader. */
export function feedAdapter<A extends Ats>(config: FeedConfig<A>): SourceAdapter {
  const request = (ref: RefOf<A>, offset = 0): FeedRequest =>
    config.own ? config.own.request(ref, offset) : feedRequest(ref as Board, offset);
  const parse = (ref: RefOf<A>, body: string, offset: number, now: Date, key: string) =>
    config.own
      ? config.own.parse(ref, body, offset, now, key)
      : parseFeed(ref as Board, body, offset, now, key);
  const own = (ref: BoardRef): RefOf<A> => {
    if (ref.ats !== config.id) throw new TypeError(`${config.id} cannot read a ${ref.ats} board`);
    return ref as RefOf<A>;
  };
  const adapter: SourceAdapter = {
    id: config.id,
    family: 'feed',
    hosts: config.hosts,
    policy: { minGapMs: 1_000, termsUrl: config.termsUrl, reviewedOn: config.reviewedOn },
    supports: config.supports,
    boardFromUrl(url: URL) {
      const found = config.own ? config.own.boardFromUrl(url) : boardFromUrl(url);
      return found?.ats === config.id ? found : undefined;
    },
    boardKey(ref: BoardRef) {
      const board = own(ref);
      return config.catalogKey ? config.catalogKey(board) : boardKey(board as Board);
    },
    host(ref: BoardRef) {
      return config.host(own(ref)).toLowerCase();
    },
    async listJobs(ref: BoardRef, from: ListFrom, ctx: AdapterContext): Promise<ListResult> {
      const board = own(ref);
      const offset = offsetOf(from);
      const fetch = hostChecked(adapter, ctx.fetch);
      const sent = request(board, offset);
      const response = await fetch(
        sent.url,
        sent.json !== undefined ? { json: sent.json } : undefined,
      );
      config.own?.refuse?.(board, response);
      const page = parse(
        board,
        response.text,
        offset,
        ctx.now,
        ctx.companyKey ?? adapter.boardKey(board),
      );
      const more = page.nextOffset !== undefined;
      // A feed that says there is more but does not move forward stops here, and that read is
      // not complete: the jobs it never reached are not gone.
      const next =
        more && (page.nextOffset as number) > offset ? String(page.nextOffset) : undefined;
      // A ref that names one posting never reads the whole list, so nothing may be closed after it.
      const complete = !more && board.job === undefined;
      const result = {
        jobs: page.jobs,
        skipped: page.skipped,
        ...(next !== undefined ? { next } : {}),
        complete,
        ...(page.total !== undefined ? { total: page.total } : {}),
        ...(page.unsure ? { unsure: true } : {}),
        ...(page.overCap ? { overCap: page.overCap } : {}),
      };
      // Only a whole list read in one call has a validator (not one posting, not a paged feed).
      // #395: a feed with pages (Teamtailor) validates only a board that fits its first page: the
      // last page of a longer one is not the whole list.
      // A read cut at a cap is not the whole list either.
      if (!config.validates || !complete || offset !== 0 || page.overCap) return result;
      const validator = config.validatesJobs
        ? jobsValidator(page.jobs, page.skipped)
        : listValidator(response.text);
      return from.validator === validator ? { unchanged: true } : { ...result, validator };
    },
  };
  const { posting } = config;
  if (posting !== undefined) {
    adapter.readJob = async (
      ref: BoardRef,
      job: ListedJob,
      ctx: AdapterContext,
    ): Promise<ExtractedJob | undefined> => {
      const board = own(ref);
      const id = posting(board, job);
      // No ID, or an empty one: an empty `job` would make feedRequest ask for the whole list.
      if (!id) return undefined;
      const target = { ...board, job: id } as RefOf<A>;
      const fetch = hostChecked(adapter, ctx.fetch);
      const response = await fetch(request(target).url);
      config.own?.refuse?.(target, response);
      try {
        return parse(target, response.text, 0, ctx.now, ctx.companyKey ?? adapter.boardKey(board))
          .jobs[0];
      } catch (error) {
        // #381: a body this posting's reader cannot use is that posting's fault, named as such,
        // so the visit tells it from a bug of its own.
        if (error instanceof SyntaxError || error instanceof TypeError) {
          throw new FeedFormatError(`The posting could not be read: ${error.message}`);
        }
        throw error;
      }
    };
  }
  return adapter;
}

const byExternalId = (_ref: unknown, job: ListedJob) => job.externalId;

export const greenhouse = feedAdapter({
  id: 'greenhouse',
  hosts: [/^boards-api\.greenhouse\.io$/],
  termsUrl: 'https://developers.greenhouse.io/job-board.html',
  reviewedOn: '2026-09-29',
  // The list goes without descriptions: with them, a large board passes the fetcher's 5 MB.
  supports: { descriptionInList: false, etag: false, postedAt: 'exact' },
  // Each posting's `updated_at` moves when it is edited, its description included.
  validates: true,
  host: () => 'boards-api.greenhouse.io',
  posting: byExternalId,
});

export const lever = feedAdapter({
  id: 'lever',
  hosts: [/^api\.lever\.co$/, /^api\.eu\.lever\.co$/],
  termsUrl: 'https://github.com/lever/postings-api',
  reviewedOn: '2026-09-29',
  // Paged (50 jobs, about 1 MB, with descriptions), so no "unchanged" shortcut.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  validates: false,
  host: (ref) => (ref.eu ? 'api.eu.lever.co' : 'api.lever.co'),
  posting: byExternalId,
});

export const ashby = feedAdapter({
  id: 'ashby',
  hosts: [/^api\.ashbyhq\.com$/],
  termsUrl: 'https://developers.ashbyhq.com/docs/public-job-posting-api',
  reviewedOn: '2026-09-29',
  // No endpoint for one posting; its list has the descriptions.
  supports: { descriptionInList: true, etag: false, postedAt: 'exact' },
  // The list carries the descriptions themselves.
  validates: true,
  host: () => 'api.ashbyhq.com',
});

export const workable = feedAdapter({
  id: 'workable',
  hosts: [/^apply\.workable\.com$/],
  termsUrl: 'https://apply.workable.com/robots.txt',
  reviewedOn: '2026-11-29',
  supports: { descriptionInList: false, etag: false, postedAt: 'date' },
  // Read in one call, but its list has no descriptions and no revision of each posting: an
  // edited description would look unchanged, so no validator.
  validates: false,
  host: () => 'apply.workable.com',
  posting: byExternalId,
});

export const workday = feedAdapter({
  id: 'workday',
  hosts: [WORKDAY_HOST, WORKDAY_SITE_HOST],
  termsUrl: 'https://www.workday.com/en-us/legal.html',
  reviewedOn: '2026-09-29',
  // Lists say only "Posted 3 Days Ago"; one posting has its start date.
  supports: { descriptionInList: false, etag: false, postedAt: 'date' },
  validates: false,
  host: (ref) => ref.host,
  // On the shared host the tenant is what names the employer (0034). Elsewhere the host does,
  // and the key is today's.
  catalogKey: (ref) =>
    WORKDAY_SITE_HOST.test(ref.host.toLowerCase())
      ? `workday:${ref.host}/${ref.tenant}/${ref.site}`.toLowerCase()
      : boardKey(ref),
  // The list's link is the posting's page, `https://<host>/<site>/job/<path>`: the path is
  // what Workday reads a posting by.
  posting: (ref, job) => {
    let url: URL;
    try {
      url = new URL(job.jobUrl);
    } catch {
      return undefined;
    }
    const found = boardFromUrl(url);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    // The same host, tenant and site: on the shared host, the tenant is what names the employer.
    return found?.ats === 'workday' &&
      found.job !== undefined &&
      same(found.host, ref.host) &&
      same(found.tenant, ref.tenant) &&
      same(found.site, ref.site)
      ? found.job
      : undefined;
  },
});
