import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { robotsAllows } from '../src/robots.js';

/**
 * #384: the crawler's page (`/bot`) tells a site owner to add two lines to their robots.txt to
 * stop every read. They are read here from the page's words (`apps/web/src/copy/en.ts`, which
 * this package does not import) and run through the crawler's own robots.txt rules.
 */
function pageLines(): string {
  const copy = readFileSync(new URL('../../../apps/web/src/copy/en.ts', import.meta.url), 'utf8');
  const page = copy.slice(copy.indexOf('botPage: {'));
  const code = /\{ code: '((?:[^'\\]|\\.)*)' \}/.exec(page)?.[1];
  if (code === undefined) throw new Error('No robots.txt lines on the crawler’s page');
  return code.replace(/\\n/g, '\n');
}

describe('the crawler’s page’s robots.txt lines (#384)', () => {
  const lines = pageLines();

  it('are the two lines the page shows', () => {
    expect(lines).toBe('User-agent: JobDeputyBot\nDisallow: /');
  });

  it('stop every path of the site for JobDeputyBot', () => {
    for (const path of ['/', '/careers', '/jobs/123?gh_jid=1', '/a/b.json', '/%E2%9C%93', '/*']) {
      expect(robotsAllows(lines, new URL(`https://jobs.example.com${path}`)), path).toBe(false);
    }
  });

  it('hold above a site’s rules for every crawler, and leave other crawlers alone', () => {
    const site = `User-agent: *\nAllow: /\n\n${lines}\n`;
    expect(robotsAllows(site, new URL('https://jobs.example.com/careers'))).toBe(false);
    expect(robotsAllows(site, new URL('https://jobs.example.com/careers'), 'otherbot')).toBe(true);
  });
});
