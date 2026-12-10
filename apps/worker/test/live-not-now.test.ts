import { describe, expect, it } from 'vitest';
import { FetchError } from '../src/fetch/fetcher.js';
import { notNow } from '../test-live/not-now.js';

const answered = (status: number, error = new FetchError('blocked', false)) => {
  error.http = { status, retryAfter: null, challenge: false, host: 'x.example.test' };
  return error;
};

describe('the nightly real-board check: "not now" (#373)', () => {
  it('reads a 429 or 503 on the list page as not now, though it is classified blocked', () => {
    expect(notNow(answered(429))).toBe(true);
    expect(notNow(answered(503, new FetchError('http_error', true)))).toBe(true);
    expect(notNow(answered(403))).toBe(false);
    expect(notNow(answered(500, new FetchError('http_error', true)))).toBe(false);
  });

  it('reads robots.txt’s 429 or 503 as not now', () => {
    expect(notNow(new FetchError('http_error', true, 'robots.txt: HTTP 429'))).toBe(true);
    expect(notNow(new FetchError('http_error', true, 'robots.txt: HTTP 503'))).toBe(true);
    expect(notNow(new FetchError('http_error', true, 'robots.txt: HTTP 500'))).toBe(false);
    expect(notNow(new Error('HTTP 429'))).toBe(false);
  });
});
