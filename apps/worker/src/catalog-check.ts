import {
  type AdapterFetch,
  adapterById,
  BACKOFF,
  type BoardCandidate,
  type BoardCheck,
  BoardGoneError,
  BoardMovedError,
  type BoardRef,
  backoffUntil,
  FeedFormatError,
  ForeignHostError,
  hostChecked,
  hostTimedOut,
  judgeRead,
  NeverReadError,
  OffHostSitemapError,
  type RobotsAnswer,
  type RobotsCache,
  RobotsUnreachable,
  robotsVerdict,
  type SourceAdapter,
} from '@jobdeputy/catalog';
import type { CatalogVisitStore } from '@jobdeputy/db';
import { LaneRefusedError, takeLaneSlot } from './catalog-lane.js';
import type { VisitFetcher, VisitFetchHooks } from './catalog-visit.js';
import { FetchError, RefusedHostError } from './fetch/fetcher.js';

/**
 * #387 (docs/runbooks/catalog.md, "A stage's boards"): the checking tool's one read of a board,
 * before the board joins the catalog. It goes through what a visit goes through
 * (`catalog-visit.ts`): the same safe fetcher (the honest user agent, the never-read list on
 * every hop), robots.txt with the stack's `ROBOTS#` cache, and the stack's lane for the host
 * (`LANE#<host>`): a slot claimed there before each request, so the adapter's gap holds from
 * the last request to that host whoever made it, a visit or another check running at the same
 * time (#452), and a 429's back-off. It reads the first page of the board's list, once, and
 * writes no job.
 */

export interface CheckDeps {
  lanes: Pick<
    CatalogVisitStore,
    'lane' | 'claimRequest' | 'backOff' | 'noteTimeout' | 'clearTimeout'
  >;
  /** The stack's robots.txt cache (`ROBOTS#<host>`). */
  robots: RobotsCache;
  /** The visits' fetcher (`catalogFetcher`), with this check's hooks. */
  fetcher: (hooks: VisitFetchHooks) => VisitFetcher;
  /** The gap between two requests to one of this adapter's hosts (`adapterGapMs`). */
  gapMs: (adapter: SourceAdapter) => number;
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
}

export interface CheckOutcome {
  check: BoardCheck;
  /** Requests sent: robots.txt and redirects included. */
  requests: number;
  /**
   * The host asked us to wait or did not answer (a 429 or a 5xx, a timeout, an address not
   * reachable, robots.txt not reachable, or a lane already waiting): no other board in its lane
   * is checked in this run.
   */
  stopLane?: true;
}

/** A site's answer, or a rule of ours, that ends the check. */
class Stop extends Error {
  constructor(
    readonly verdict: 'blocked' | 'not_now',
    readonly code: string,
  ) {
    super(code);
  }
}

/** Reads the board's list once and judges it. Only a fault of ours (the stack's table) throws. */
export async function checkBoard(
  deps: CheckDeps,
  candidate: BoardCandidate,
): Promise<CheckOutcome> {
  let requests = 0;
  const adapter = adapterById(candidate.adapter);
  if (adapter === undefined) return { check: { verdict: 'failed', code: 'no_adapter' }, requests };
  const ref: BoardRef = candidate.ref;
  const host = candidate.lane;
  // The lane must be where the board's requests go, or the gap would be kept on another host.
  try {
    if (adapter.host(ref) !== host || ref.job !== undefined) throw new TypeError(host);
  } catch {
    return { check: { verdict: 'failed', code: 'invalid_board' }, requests };
  }
  const gapMs = deps.gapMs(adapter);

  // A host that asked the stack to wait is not asked again by a check either.
  const lane = await deps.lanes.lane(host);
  const start = deps.now();
  const until = Date.parse(lane?.waitUntil ?? '');
  if (until > start.getTime() && until <= start.getTime() + BACKOFF.maxMs) {
    return { check: { verdict: 'not_now', code: 'lane_waiting' }, requests, stopLane: true };
  }
  // A timeout marked on the lane, with no answer since: a second one is the host's (as a visit).
  const timedOut = hostTimedOut(lane, start);
  const marked = lane?.timedOutAt !== undefined;
  let robotsRetryAfter: string | null = null;
  /** The host the last robots.txt answer, or failure to answer, came from (as a visit). */
  let robotsBy: string | undefined;
  const backOff = (retryAfter: string | null) =>
    deps.lanes.backOff(host, backoffUntil(deps.now(), retryAfter));

  const allows = async (url: URL) => {
    const verdict = await robotsVerdict(url, deps.robots, fetchRobots);
    if (verdict === 'disallowed') throw new Stop('blocked', 'blocked_by_robots');
    if (verdict === 'not_now') {
      // Only the lane's own host makes the lane wait: a host a redirect led to never does.
      if (robotsBy === host) await backOff(robotsRetryAfter);
      throw new Stop('not_now', 'robots_not_now');
    }
  };
  const fetcher = deps.fetcher({
    adapter: adapter.id,
    // The lane's next slot before every request, a redirect's hops and robots.txt too.
    beforeRequest: async () => {
      await takeLaneSlot(deps, host, gapMs);
      requests += 1;
    },
    allows,
  });
  const fetchRobots = async (robotsUrl: string): Promise<RobotsAnswer> => {
    try {
      const answer = await fetcher.fetchRobots(robotsUrl);
      robotsRetryAfter = answer.retryAfter;
      robotsBy = answer.host;
      return answer;
    } catch (error) {
      if (error instanceof RefusedHostError) throw new NeverReadError(error.message);
      if (
        error instanceof FetchError &&
        ['timeout', 'unreachable', 'tls_error'].includes(error.code)
      ) {
        robotsRetryAfter = null;
        robotsBy = error.host;
        throw new RobotsUnreachable(error.message);
      }
      throw error;
    }
  };
  const fetchPage: AdapterFetch = async (url, options) => {
    await allows(new URL(url));
    return fetcher.fetch(url, options);
  };

  try {
    const page = await adapter.listJobs(
      ref,
      {},
      { fetch: hostChecked(adapter, fetchPage), now: deps.now() },
    );
    // The host answered: a timeout marked on its lane was one board's.
    if (marked) await deps.lanes.clearTimeout(host);
    // No validator was sent, so no feed can answer "unchanged".
    if ('unchanged' in page) return { check: { verdict: 'failed', code: 'unexpected' }, requests };
    return { check: judgeRead(page, deps.now()), requests };
  } catch (error) {
    const stopped = await stoppedBy(error);
    return {
      check: { verdict: stopped.verdict, code: stopped.code },
      requests,
      ...(stopped.verdict === 'not_now' ? { stopLane: true as const } : {}),
    };
  }

  /** What ended the read: a site's answer or a rule of ours. Anything else is thrown again. */
  async function stoppedBy(
    error: unknown,
  ): Promise<{ verdict: 'failed' | 'blocked' | 'not_now'; code: string }> {
    if (error instanceof Stop) return { verdict: error.verdict, code: error.code };
    // The lane is backing off (another runner's 429 too), or other runners kept claiming first.
    if (error instanceof LaneRefusedError) return { verdict: 'not_now', code: error.code };
    if (error instanceof NeverReadError || error instanceof RefusedHostError) {
      return { verdict: 'blocked', code: 'never_read' };
    }
    // The site says so in its body (Gem) or by where it sends us (Keka): as a 404 is.
    if (error instanceof BoardGoneError) return { verdict: 'failed', code: 'not_found' };
    if (error instanceof BoardMovedError) return { verdict: 'blocked', code: 'moved' };
    if (error instanceof FeedFormatError) return { verdict: 'failed', code: 'unreadable_feed' };
    if (error instanceof OffHostSitemapError) return { verdict: 'failed', code: 'invalid_board' };
    if (error instanceof ForeignHostError) return { verdict: 'failed', code: 'invalid_url' };
    if (error instanceof FetchError) {
      const http = error.http;
      if (http?.challenge) return { verdict: 'blocked', code: 'blocked' };
      if (http?.status === 429 || http?.status === 503) {
        if (http.host === host) await backOff(http.retryAfter);
        return { verdict: 'not_now', code: `http_${http.status}` };
      }
      // A slow host is not judged: the check stops for its lane and tries again next run. As a
      // visit: the first timeout is marked on the lane, and a second in a row makes it wait.
      if (error.code === 'timeout') {
        if (error.host === host) {
          if (timedOut) await backOff(null);
          await deps.lanes.noteTimeout(host, deps.now());
        }
        return { verdict: 'not_now', code: 'timeout' };
      }
      // A server error or no connection says nothing of the board (an outage of the platform
      // would fail every board of it): not judged, and its lane stops for this run.
      if (http !== undefined && http.status >= 500) {
        return { verdict: 'not_now', code: `http_${http.status}` };
      }
      if (error.code === 'unreachable' || error.code === 'tls_error') {
        return { verdict: 'not_now', code: error.code };
      }
      if (error.code === 'blocked' || error.code === 'blocked_by_robots') {
        return { verdict: 'blocked', code: error.code };
      }
      // A definite answer: a 404, a page that is not the feed.
      return { verdict: 'failed', code: error.code };
    }
    throw error;
  }
}
