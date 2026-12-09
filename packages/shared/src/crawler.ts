/**
 * #384: JobDeputyBot's public page, which says what the crawler reads, how often, and how an
 * employer asks us to stop. Its address is in the user agent of every request the crawler makes.
 * Every stage links to prod's page: there is one crawler, and one page describes it (an infra test
 * keeps the host the same as prod's site, `infra/config/web.ts`).
 */
export const CRAWLER_PAGE_PATH = '/bot';

/** The page's full address, as the user agent carries it. */
export const CRAWLER_PAGE_URL = `https://jobdeputy.com${CRAWLER_PAGE_PATH}`;

/** Honest, with a link to the page that says who we are (decision 0007). */
export const CRAWLER_USER_AGENT = `JobDeputyBot/0.1 (+${CRAWLER_PAGE_URL})`;
