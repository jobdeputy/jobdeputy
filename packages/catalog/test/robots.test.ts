import { describe, expect, it } from 'vitest';
import {
  decodeRules,
  encodeRules,
  parseRobots,
  robotsAllows,
  robotsRules,
  robotsWithinLimit,
  ruleMatches,
  rulesAllow,
} from '../src/robots.js';

const allows = (robots: string, url: string) => robotsAllows(robots, new URL(url));

describe('ruleMatches (RFC 9309 §2.2.3)', () => {
  it.each([
    ['/', '/anything', true],
    ['/jobs', '/jobs', true],
    ['/jobs', '/jobs/123', true],
    ['/jobs', '/jobsearch', true],
    ['/jobs/', '/jobs', false],
    ['/jobs$', '/jobs', true],
    ['/jobs$', '/jobs/1', false],
    ['/*.pdf$', '/files/cv.pdf', true],
    ['/*.pdf$', '/files/cv.pdf?x=1', false],
    ['/*/apply', '/jobs/1/apply', true],
    ['/*/apply', '/apply', false],
    ['*', '/x', true],
    ['/a*b*c', '/aXXbYYc', true],
    ['/a*b*c', '/aXXcYYb', false],
    ['/search?q=', '/search?q=engineer', true],
  ])('%s matches %s: %s', (rule, path, expected) => {
    expect(ruleMatches(rule, path)).toBe(expected);
  });

  it('stays fast on a hostile pattern', () => {
    const rule = `/${'*a'.repeat(200)}$`;
    const path = `/${'a'.repeat(20_000)}b`;
    const started = performance.now();
    expect(ruleMatches(rule, path)).toBe(false);
    // Generous bound: a backtracking regex would take far longer than this.
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});

describe('robotsAllows', () => {
  it('allows everything for an empty or missing file', () => {
    expect(allows('', 'https://example.com/jobs')).toBe(true);
  });

  it('uses * rules when nothing names us', () => {
    const robots = 'User-agent: *\nDisallow: /private\n';
    expect(allows(robots, 'https://example.com/private/x')).toBe(false);
    expect(allows(robots, 'https://example.com/jobs')).toBe(true);
  });

  it('uses our own group instead of *, case-insensitively and ignoring versions', () => {
    const robots = [
      'User-agent: *',
      'Disallow: /',
      '',
      'User-agent: JobDeputyBot/1.0',
      'Disallow: /admin',
    ].join('\n');
    expect(allows(robots, 'https://example.com/jobs')).toBe(true);
    expect(allows(robots, 'https://example.com/admin')).toBe(false);
  });

  it('merges several groups that name us', () => {
    const robots =
      'User-agent: jobdeputybot\nDisallow: /a\n\nUser-agent: JOBDEPUTYBOT\nDisallow: /b\n';
    expect(allows(robots, 'https://example.com/a')).toBe(false);
    expect(allows(robots, 'https://example.com/b')).toBe(false);
    expect(allows(robots, 'https://example.com/c')).toBe(true);
  });

  it('applies a group listing several agents to each of them', () => {
    const robots = 'User-agent: Googlebot\nUser-agent: JobDeputyBot\nDisallow: /jobs\n';
    expect(allows(robots, 'https://example.com/jobs')).toBe(false);
  });

  it('does not treat another bot as us', () => {
    const robots = 'User-agent: JobDeputyBotX\nDisallow: /\n';
    expect(allows(robots, 'https://example.com/jobs')).toBe(true);
  });

  it('refuses everything with Disallow: /', () => {
    expect(allows('User-agent: *\nDisallow: /', 'https://example.com/')).toBe(false);
  });

  it('treats an empty Disallow as allowing everything', () => {
    expect(allows('User-agent: *\nDisallow:\n', 'https://example.com/jobs')).toBe(true);
  });

  it('lets the longest rule win, and allow win a tie', () => {
    const robots =
      'User-agent: *\nDisallow: /careers\nAllow: /careers/jobs\nDisallow: /same\nAllow: /same\n';
    expect(allows(robots, 'https://example.com/careers/jobs/1')).toBe(true);
    expect(allows(robots, 'https://example.com/careers/about')).toBe(false);
    expect(allows(robots, 'https://example.com/same')).toBe(true);
  });

  it('matches against the path and query', () => {
    const robots = 'User-agent: *\nDisallow: /*?page=\n';
    expect(allows(robots, 'https://example.com/jobs?page=2')).toBe(false);
    expect(allows(robots, 'https://example.com/jobs')).toBe(true);
  });

  it('matches percent-encoded paths against unencoded rules', () => {
    const robots = 'User-agent: *\nDisallow: /café\n';
    expect(allows(robots, 'https://example.com/café/jobs')).toBe(false);
  });

  it('always allows robots.txt itself', () => {
    expect(allows('User-agent: *\nDisallow: /', 'https://example.com/robots.txt')).toBe(true);
  });

  it('ignores comments, other fields, odd spacing, and CRLF', () => {
    const robots =
      '# hello\r\nUSER-AGENT : * # all\r\nCrawl-delay: 10\r\nSitemap: https://example.com/s.xml\r\n  disallow :  /x  # no\r\n';
    expect(allows(robots, 'https://example.com/x')).toBe(false);
    expect(allows(robots, 'https://example.com/y')).toBe(true);
  });

  it('ignores rules before any User-agent line', () => {
    expect(allows('Disallow: /\n', 'https://example.com/jobs')).toBe(true);
  });

  it('starts a new group only when a User-agent follows rules', () => {
    const groups = parseRobots(
      'User-agent: a\nUser-agent: b\nDisallow: /x\nUser-agent: c\nDisallow: /y\n',
    );
    expect(groups.map((g) => g.agents)).toEqual([['a', 'b'], ['c']]);
  });
});

describe('the rules that apply to us, and their encoding (#370)', () => {
  const text = [
    'User-agent: *',
    'Disallow: /private',
    '',
    'User-agent: JobDeputyBot',
    'Allow: /jobs$',
    'Disallow: /',
    'Disallow: /a b',
  ].join('\n');

  it('keeps only our groups when we are named, else the * group', () => {
    expect(robotsRules(text)).toEqual([
      { allow: true, path: '/jobs$' },
      { allow: false, path: '/' },
      { allow: false, path: '/a%20b' },
    ]);
    expect(robotsRules('User-agent: *\nDisallow: /x')).toEqual([{ allow: false, path: '/x' }]);
    expect(robotsRules('')).toEqual([]);
  });

  it('round-trips through one line per rule, and obeys the decoded rules as the text', () => {
    const rules = robotsRules(text);
    const encoded = encodeRules(rules);
    expect(encoded).toBe('A /jobs$\nD /\nD /a%20b');
    expect(decodeRules(encoded)).toEqual(rules);
    for (const url of ['https://x.test/jobs', 'https://x.test/jobs/1', 'https://x.test/']) {
      expect(rulesAllow(decodeRules(encoded) ?? [], new URL(url))).toBe(
        robotsAllows(text, new URL(url)),
      );
    }
    expect(encodeRules([])).toBe('');
    expect(decodeRules('')).toEqual([]);
    // A damaged line makes the whole entry untrusted.
    expect(decodeRules('X /a\nD\nA /b')).toBeUndefined();
  });
});

describe('robots.txt edge cases (#370 review)', () => {
  it('encodes a character outside the BMP instead of throwing', () => {
    expect(() => robotsRules('User-agent: *\nDisallow: /🚀')).not.toThrow();
    expect(allows('User-agent: *\nDisallow: /🚀', 'https://x.test/🚀/launch')).toBe(false);
    expect(allows('User-agent: *\nDisallow: /🚀', 'https://x.test/other')).toBe(true);
  });

  it("never lets another group's many rules crowd out ours", () => {
    const many = Array.from({ length: 10_001 }, (_, i) => `Disallow: /p${i}`).join('\n');
    const text = `User-agent: *\n${many}\n\nUser-agent: JobDeputyBot\nDisallow: /`;
    expect(robotsRules(text)).toEqual([{ allow: false, path: '/' }]);
    expect(allows(text, 'https://x.test/jobs')).toBe(false);
  });
});

describe('robotsWithinLimit (#370 review)', () => {
  it('leaves a file the caller read whole alone, whatever its characters re-encode to', () => {
    // A Latin-1 file decodes to many U+FFFD (3 bytes each): never measured again.
    const text = `User-agent: *\n# ${'\uFFFD'.repeat(200_000)}\nDisallow: /`;
    expect(robotsWithinLimit(text, false)).toBe(text);
  });

  it('refuses everything when the open group at the cut applies to us', () => {
    const refuseAll = 'User-agent: jobdeputybot\nDisallow: /\n';
    expect(robotsWithinLimit('User-agent: *\nAllow: /jobs\nDisallow: /jo', true)).toBe(refuseAll);
    expect(robotsWithinLimit('User-agent: *\nDisallow: /a\n', true)).toBe(refuseAll);
    expect(robotsWithinLimit('User-agent: *\nDisallow: /a\nUser-agent: JobDeputyBot\n', true)).toBe(
      refuseAll,
    );
    // No line break before the cut: nothing can be read.
    expect(robotsWithinLimit(`# ${'x'.repeat(100)}`, true)).toBe(refuseAll);
    // Cut as `Disallow:` (empty) under our agent line: still refused.
    expect(robotsWithinLimit('User-agent: JobDeputyBot\nAllow: /jobs\nDisallow:', true)).toBe(
      refuseAll,
    );
    expect(
      allows(robotsWithinLimit('User-agent: *\nAllow: /jobs\n', true), 'https://x.test/jobs'),
    ).toBe(false);
  });

  it("keeps the text up to its last whole line when the cut is in another bot's group", () => {
    const text =
      'User-agent: JobDeputyBot\nDisallow: /a\n\nUser-agent: other\nDisallow: /b\nAllow: /c';
    expect(robotsWithinLimit(text, true)).toBe(
      'User-agent: JobDeputyBot\nDisallow: /a\n\nUser-agent: other\nDisallow: /b\n',
    );
  });

  it('caps the merged rules of the groups that apply', () => {
    const group = (n: number) =>
      `User-agent: *\n${Array.from({ length: n }, (_, i) => `Disallow: /g${n}-${i}`).join('\n')}`;
    expect(robotsRules(`${group(9_000)}\n\n${group(9_001)}`)).toHaveLength(10_000);
  });
});
