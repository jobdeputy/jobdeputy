import { TEST_BOARD_PREFIX } from '@jobdeputy/shared';
import { hostChecked, type ListResult, type SourceAdapter } from './adapter.js';
import { greenhouse } from './adapters.js';
import type { Board } from './boards.js';
import { parseFeed } from './feeds.js';

/** #373: the fixture adapter's ID: its visits are counted apart from any real adapter's. */
export const FIXTURE_ADAPTER_ID = 'fixture';

/** The test site's page that serves a test board's list: `/test-site/catalog-<slug>`. */
export const FIXTURE_PAGE_PREFIX = 'catalog-';

/** The slug every test board has (`greenhouse:jd-test-…`). */
const TEST_SLUG_PREFIX = TEST_BOARD_PREFIX.slice('greenhouse:'.length);

/**
 * #373 (decision on #373): a fake board for the visit worker's end-to-end test on dev and PR
 * stacks. It reads a test board's list in Greenhouse's feed format from the stack's own test
 * site (`<base>/test-site/catalog-<slug>`), so a visit goes through the real fetcher, the lane,
 * the diff and the close rule without calling anyone else's site. Not in the registry: never
 * planned, with no switch, and only ever given test boards (`greenhouse:jd-test-…`).
 */
export function fixtureAdapter(base: URL): SourceAdapter {
  const host = base.host.toLowerCase();
  const adapter: SourceAdapter = {
    id: FIXTURE_ADAPTER_ID,
    family: 'feed',
    hosts: [new RegExp(`^${host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)],
    policy: { ...greenhouse.policy, termsUrl: base.href, reviewedOn: '2026-12-09' },
    // Greenhouse's: the list has no descriptions, and is read in one request.
    supports: greenhouse.supports,
    boardFromUrl: () => undefined,
    boardKey: (ref) => greenhouse.boardKey(ref),
    host: () => host,
    async listJobs(ref, _from, ctx): Promise<ListResult> {
      if (ref.ats !== 'greenhouse' || !ref.slug.startsWith(TEST_SLUG_PREFIX) || ref.job) {
        throw new TypeError('The fixture adapter reads test boards only');
      }
      const fetch = hostChecked(adapter, ctx.fetch);
      const url = new URL(`test-site/${FIXTURE_PAGE_PREFIX}${ref.slug}`, base);
      const response = await fetch(url.href);
      const page = parseFeed(
        ref as Board,
        response.text,
        0,
        ctx.now,
        ctx.companyKey ?? adapter.boardKey(ref),
      );
      return { jobs: page.jobs, skipped: page.skipped, complete: true };
    },
  };
  return adapter;
}
