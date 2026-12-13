import {
  CATALOG_BOARD_STATUSES,
  type CatalogAdapterId,
  type CatalogSwitches,
  type CostMode,
} from '@jobdeputy/shared';
import { atsJobKey } from '@jobdeputy/shared/job-id';
import { type BoardRef, isCatalogOnly, type SourceAdapter } from './adapter.js';
import { hashId } from './job.js';
import { isNeverRead } from './never-read.js';
import { adapterOwning, ownedByOtherAdapter } from './owned-hosts.js';
import { adapterFor, adapterForUrl } from './registry.js';
import { DNS_NAME } from './sitemap-adapter.js';
import { visitBlockedBy } from './visit-gate.js';

/**
 * #374 (docs/flows/catalog.md, "Jobs people bring themselves"): a pasted link is checked against
 * the catalog before anything reads the site. Two pure steps around the caller's reads:
 * `linkTarget` (which board and job a link names, from its address alone), then `resolveLink`
 * (what to do, given the board's row and whether the catalog holds the job).
 */

/** The board (and posting) a link names, as the catalog keys them. */
export interface LinkTarget {
  adapter: SourceAdapter;
  ref: BoardRef;
  /** The catalog's key for the board (`adapter.boardKey`). */
  boardKey: string;
  /** The link names one posting (its board ref has a `job`), whether or not it has an ID. */
  posting: boolean;
  /** The catalog's ID of the posting the link names, when one can be read from the link. */
  jobId?: string;
}

/**
 * The catalog's ID of the posting a board ref names: the hash of `ats:<boardKey>:<externalId>`,
 * as a visit makes it. The ref's `job` is the external ID, except Workday's, which is the
 * posting's path with the requisition ID after its last `_` (`…/Senior-Engineer_JR2022268`);
 * a path with no `_` is the ID as the list gives it (`/job/<path>`).
 */
export function catalogJobId(boardKey: string, ref: BoardRef): string | undefined {
  const job = ref.job;
  if (job === undefined || job === '') return undefined;
  let externalId = job;
  if (ref.ats === 'workday') {
    // As feeds.ts reads the list's `externalPath` (`/job/<path>`): the part after the last `_`,
    // or, with none, the whole path. The apply pages after it (`/apply`, `/applyManually`,
    // `/apply/autofillWithResume`, …) are not part of the posting's path.
    const segments = job.split('/');
    const apply = segments.findIndex((segment, i) => i > 0 && /^apply[a-z]*$/i.test(segment));
    const path = (apply === -1 ? segments : segments.slice(0, apply)).join('/');
    externalId = `/job/${path}`.split('_').pop() ?? '';
  }
  return externalId !== '' ? hashId(atsJobKey(boardKey, externalId)) : undefined;
}

/**
 * What a link is: on the never-read list (no request may be made), on a board an adapter reads,
 * or neither (today's per-person crawl, the catalog has nothing to say).
 */
export function linkTarget(url: URL): LinkTarget | 'never_read' | undefined {
  if (isNeverRead(url.hostname)) return 'never_read';
  const found = adapterForUrl(url);
  return found === undefined ? undefined : boardTarget(found.ref);
}

/**
 * #498 part 2 (the maintainer's decision, 2026-12-12): platforms whose pasted links are not read
 * at all while their catalog adapter is off, until a permission request is granted. Workday's
 * waits on #503. The person gets the employer's own search link instead (a bridge gated on the
 * same adapter, `packages/shared/src/bridges.ts`), so "These sites don't let JobDeputy read their
 * jobs yet" stays true. Lifted by switching the adapter on: no deploy.
 */
export const PASTE_HELD_ADAPTERS: readonly CatalogAdapterId[] = Object.freeze(['workday']);

/**
 * Whether a person's pasted link (Find jobs, `find_jobs`) is held: it names a board of a
 * platform in `PASTE_HELD_ADAPTERS` whose adapter is not on in `adaptersOn`. Pure: the caller
 * reads the switches, and counts switches it can't read as all off (held: no read on a guess).
 */
export function pasteHeld(
  target: ReturnType<typeof linkTarget>,
  adaptersOn: readonly string[],
): boolean {
  if (target === undefined || target === 'never_read') return false;
  const id = target.adapter.id as CatalogAdapterId;
  return PASTE_HELD_ADAPTERS.includes(id) && !adaptersOn.includes(id);
}

/**
 * #498 (the maintainer's decision, 2026-12-12): whether a request to this host is held, on any
 * path a crawl reaches it (a redirect hop, a board a page embeds, a list's company): the host
 * belongs to a platform in `PASTE_HELD_ADAPTERS` whose adapter is not on in `adaptersOn`
 * (every host the Workday adapter owns, `adapterOwning`, until #503). Pure, as `pasteHeld`:
 * the caller counts switches it can't read as all off.
 */
export function hostHeld(host: string, adaptersOn: readonly string[]): boolean {
  const owner = adapterOwning(host) as CatalogAdapterId | undefined;
  return owner !== undefined && PASTE_HELD_ADAPTERS.includes(owner) && !adaptersOn.includes(owner);
}

/**
 * #462: the key of the sitemap board on a link's host (`sitemap:<host>`, as the sitemap adapter
 * keys its boards), for a link no adapter names. A sitemap board covers its whole host: an
 * `opted_out` or `paused` row refuses every person's read of a page there (`catalogOnlyRefusal`),
 * whatever the switches say. Undefined for a host no sitemap board can have, so no row is read.
 */
export function sitemapHostKey(url: URL): string | undefined {
  // `Acme.com.` and `acme.com` are one host: the URL parser lowercases, the dot is dropped here.
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  // A host a sitemap board may have: the sitemap adapter's own check (`sitemapRef`), which
  // refuses a host another adapter owns.
  return DNS_NAME.test(host) && !ownedByOtherAdapter(host) ? `sitemap:${host}` : undefined;
}

/**
 * #374: the same for a board the crawl worker reached some other way: a list run's company, a
 * page that redirects to the board, or one that embeds it.
 */
export function boardTarget(ref: BoardRef): LinkTarget {
  const adapter = adapterFor(ref);
  const boardKey = adapter.boardKey(ref);
  const jobId = catalogJobId(boardKey, ref);
  const posting = ref.job !== undefined && ref.job !== '';
  return { adapter, ref, boardKey, posting, ...(jobId !== undefined ? { jobId } : {}) };
}

/** What the resolver reads of the board's row. */
export interface ResolverBoard {
  status: 'new' | 'ok' | 'failing' | 'blocked' | 'opted_out' | 'paused' | 'removed';
  visit: { state: 'idle' | 'queued' | 'running' };
  lastVisitAt?: string;
  lastCompleteAt?: string;
  revivedAt?: string;
}

/** A visit the paste asks for: a board's first (`new`), a stale `ok` board's, or a revive. */
export type PasteVisit = 'first' | 'refresh' | 'revive';

/** What to do with a pasted link. */
export type LinkAnswer =
  /** Today's per-person crawl, unchanged (and, with `visit`, a visit queued as well). */
  | { kind: 'crawl'; visit?: PasteVisit }
  /**
   * Answered from the catalog: the board's open jobs, or the one job, read by the crawl worker
   * from `catalog-jobs` with no request to the site.
   */
  | {
      kind: 'catalog';
      boardKey: string;
      jobId?: string;
      visit?: PasteVisit;
      /** A `failing` or `blocked` board: only what the catalog last read (and when). */
      held?: true;
      readAt?: string;
    }
  /** No request is made, by any path: ask for the job's text. */
  | {
      kind: 'not_read';
      why:
        | 'never_read'
        | 'opted_out'
        | 'paused'
        | 'adapter_off'
        | 'not_seen'
        | 'unknown_status'
        // #374: a held board the catalog never read whole: it has no list to give.
        | 'never_complete';
    };

/** Why no person's crawl may read a board, by any path; undefined when one may. */
export type BoardRefusal = 'opted_out' | 'paused' | 'adapter_off' | 'unknown_status';

/**
 * #392: a board only the catalog reads (Gem): a person's crawl reads its links as pages, exactly as
 * before the catalog had an adapter for it. The catalog only ever refuses it for an employer's
 * opt-out or the maintainer's pause, whatever the switches say; it never answers for it, never
 * queues its visit, and never refuses it because its adapter is off.
 */
export function catalogOnlyRefusal(
  board: Pick<ResolverBoard, 'status'> | undefined,
): 'opted_out' | 'paused' | undefined {
  return board?.status === 'opted_out' || board?.status === 'paused' ? board.status : undefined;
}

function refusalOf(
  board: Pick<ResolverBoard, 'status'> | undefined,
  blocked: ReturnType<typeof visitBlockedBy>,
): BoardRefusal | undefined {
  // An employer's opt-out, or the maintainer's pause: whatever the switches say.
  if (board?.status === 'opted_out' || board?.status === 'paused') return board.status;
  // With the catalog off or paused, it has nothing to say about a board; nor about one it lacks.
  if (board === undefined || blocked === 'catalog_off' || blocked === 'cost_paused') return;
  if (blocked === 'adapter_off') return 'adapter_off';
  // A status this code does not know (the planner reports such a row): read nothing.
  if (!(CATALOG_BOARD_STATUSES as readonly string[]).includes(board.status)) {
    return 'unknown_status';
  }
  return undefined;
}

/**
 * #374: whether the crawl worker may read a board it reached without a pasted link (a list run's
 * company, a redirect, an embed): the same rules `resolveLink` gives a pasted link.
 */
export function boardRefusal(input: {
  target: LinkTarget;
  board: Pick<ResolverBoard, 'status'> | undefined;
  switches: CatalogSwitches;
  costMode: CostMode;
  tripped: boolean;
}): BoardRefusal | undefined {
  const { target, board, switches, costMode, tripped } = input;
  if (isCatalogOnly(target.ref)) return catalogOnlyRefusal(board);
  const host = target.adapter.host(target.ref);
  return refusalOf(board, visitBlockedBy(switches, costMode, target.adapter, host, tripped));
}

/** An `ok` board visited within this long is answered as it is; older, a visit is queued too. */
export const PASTE_FRESH_MS = 12 * 3_600_000;
/** A `removed` board is set back to `new` by a paste at most this often. */
export const REVIVE_EVERY_MS = 30 * 24 * 3_600_000;

export interface ResolveInput {
  target: LinkTarget;
  /** The board's row, or undefined when the catalog has none. */
  board: ResolverBoard | undefined;
  /** The catalog holds the posting the link names, open; false when closed or it has no ID. */
  jobKnown: boolean;
  switches: CatalogSwitches;
  costMode: CostMode;
  /** The adapter's own trip (`ADAPTER#<id>`). */
  tripped: boolean;
  now: Date;
}

/**
 * flows/catalog.md's table, in order. While the catalog, the cost mode, or the adapter keeps
 * visits from running, the catalog neither answers nor queues; a board the catalog has stopped
 * reading (opted out, paused, adapter off) is never read by a person's crawl either.
 */
export function resolveLink(input: ResolveInput): LinkAnswer {
  const { target, board, jobKnown, switches, costMode, tripped, now } = input;
  // #392: only an opt-out or a pause; otherwise today's crawl, with no visit.
  if (isCatalogOnly(target.ref)) {
    const why = catalogOnlyRefusal(board);
    return why !== undefined ? { kind: 'not_read', why } : { kind: 'crawl' };
  }
  const blocked = visitBlockedBy(
    switches,
    costMode,
    target.adapter,
    target.adapter.host(target.ref),
    tripped,
  );
  const refused = refusalOf(board, blocked);
  // An employer's opt-out, or the maintainer's pause, holds whatever the switches say.
  if (refused === 'opted_out' || refused === 'paused') return { kind: 'not_read', why: refused };
  // The catalog is off (or paused): it has nothing to say, and today's crawl goes on as before.
  if (blocked === 'catalog_off' || blocked === 'cost_paused') return { kind: 'crawl' };
  if (blocked === 'never_read') return { kind: 'not_read', why: 'never_read' };
  // A new board on a supported platform: the person's crawl reads it, as before the catalog
  // (whatever its adapter's switch says: the switch is the catalog's own reading); the worker
  // may add it. Once the catalog holds the board, its adapter's switch holds for pasted links too.
  if (board === undefined) return { kind: 'crawl' };
  // A board the catalog holds whose adapter is switched off: a pasted link never reads it.
  if (refused === 'adapter_off') return { kind: 'not_read', why: 'adapter_off' };
  // A posting the catalog cannot be found to hold (no ID in the link, or not in the table).
  const unknownPosting = target.posting && (target.jobId === undefined || !jobKnown);
  const answer = (
    extra: { visit?: PasteVisit; held?: true; readAt?: string } = {},
  ): LinkAnswer => ({
    kind: 'catalog',
    boardKey: target.boardKey,
    ...(target.jobId !== undefined ? { jobId: target.jobId } : {}),
    ...extra,
  });
  // A tripped adapter (its failures passed the threshold) queues nothing, but what it read stands.
  const canQueue = blocked === undefined && board.visit.state === 'idle';
  switch (board.status) {
    case 'failing':
    case 'blocked': {
      // #374: the catalog does not answer yet: the person's crawl reads the site, as before it.
      if (!switches.answers) return { kind: 'crawl' };
      // Never read on demand: what the catalog last read, and when, or ask for the text.
      if (unknownPosting) return { kind: 'not_read', why: 'not_seen' };
      // As of its last whole read only (a failed visit's time is not when it read the jobs); a
      // board it never read whole has no list to give (a posting it holds still has its job).
      const readAt = board.lastCompleteAt;
      if (readAt === undefined && !target.posting)
        return { kind: 'not_read', why: 'never_complete' };
      return answer({ held: true, ...(readAt !== undefined ? { readAt } : {}) });
    }
    case 'removed': {
      const revived = board.revivedAt ? Date.parse(board.revivedAt) : Number.NaN;
      const may = Number.isNaN(revived) || now.getTime() - revived >= REVIVE_EVERY_MS;
      // Revived within the last 30 days: the person's own crawl only, the board stays removed.
      if (!may) return { kind: 'crawl' };
      return { kind: 'crawl', ...(canQueue ? { visit: 'revive' as const } : {}) };
    }
    case 'new': {
      // Not read yet: the person's crawl reads it, and its first visit is queued. #380: a board
      // a read kept `new` (most of its jobs unread) only after `PASTE_FRESH_MS`, as a refresh.
      const last = board.lastVisitAt ? Date.parse(board.lastVisitAt) : Number.NaN;
      const stale = Number.isNaN(last) || now.getTime() - last >= PASTE_FRESH_MS;
      return { kind: 'crawl', ...(canQueue && stale ? { visit: 'first' as const } : {}) };
    }
    case 'ok': {
      // A posting the catalog does not have yet: the person's crawl reads that one posting.
      if (unknownPosting) return { kind: 'crawl' };
      const last = board.lastVisitAt ? Date.parse(board.lastVisitAt) : Number.NaN;
      const stale = Number.isNaN(last) || now.getTime() - last >= PASTE_FRESH_MS;
      const visit = canQueue && stale ? { visit: 'refresh' as const } : {};
      // #374: the catalog does not answer yet: the person's crawl reads the site, and the paste
      // still queues the catalog's own visit.
      if (!switches.answers) return { kind: 'crawl', ...visit };
      return answer(visit);
    }
    default:
      // A status this code does not know (the planner reports such a row): read nothing.
      return { kind: 'not_read', why: 'unknown_status' };
  }
}
