import { FetchError } from '../src/fetch/fetcher.js';

/**
 * #373: a 429 or 503, as a catalog visit reads it: "not now", not a fault of the board or the
 * adapter. The list page's answer carries `http` (classified `blocked`, not retriable); robots.txt's
 * is a retriable `http_error` whose message names the status.
 */
export function notNow(error: unknown): boolean {
  if (!(error instanceof FetchError)) return false;
  if (error.http) return error.http.status === 429 || error.http.status === 503;
  return error.retriable && /robots\.txt: HTTP (429|503)$/.test(error.message);
}
