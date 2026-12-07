/**
 * robots.txt rules per RFC 9309 (0007: respected for every crawl, including URLs a
 * user submits). A site's robots.txt is untrusted input, so matching uses a linear
 * wildcard matcher, never a regular expression built from the file.
 */

/** The product token sites write in `User-agent:` lines to address us. */
export const ROBOTS_TOKEN = 'jobdeputybot';

/** RFC 9309 §2.5: crawlers must parse at least 500 KiB; anything after it is ignored. */
export const MAX_ROBOTS_BYTES = 500 * 1024;

/** Per group: another group's many rules can never crowd out ours. */
const MAX_RULES = 10_000;

export interface RobotsRule {
  allow: boolean;
  path: string;
}
type Rule = RobotsRule;

interface Group {
  agents: string[];
  rules: Rule[];
}

/** Percent-encodes characters outside printable ASCII, as the URL we compare with is. */
function encodePath(path: string): string {
  // `u`: a character outside the BMP (an emoji) is one match, never two halves that throw.
  return path.replace(/[^\x21-\x7e]/gu, (c) => encodeURIComponent(c));
}

/** The token part of a `User-agent:` value (`JobDeputyBot/1.0` → `jobdeputybot`). */
function agentToken(value: string): string {
  return (/^[a-z_-]+|^\*/i.exec(value)?.[0] ?? '').toLowerCase();
}

export function parseRobots(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | undefined;
  let collectingAgents = false;

  for (const raw of text.split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (key === 'user-agent') {
      if (current === undefined || !collectingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(agentToken(value));
      collectingAgents = true;
    } else if ((key === 'allow' || key === 'disallow') && current !== undefined) {
      collectingAgents = false;
      // An empty `Disallow:` allows everything, which is the default anyway.
      if (value !== '' && current.rules.length < MAX_RULES) {
        current.rules.push({ allow: key === 'allow', path: encodePath(value) });
      }
    }
    // Other lines (Sitemap, Crawl-delay, unknown) are ignored and do not end a group.
  }
  return groups;
}

/**
 * RFC 9309 §2.2.3: `*` matches any sequence and a trailing `$` anchors the end;
 * otherwise a rule matches any path it is a prefix of. Greedy with backtracking to the
 * last `*`: O(pattern × path) at worst.
 */
export function ruleMatches(rulePath: string, path: string): boolean {
  const anchored = rulePath.endsWith('$');
  const pattern = anchored ? rulePath.slice(0, -1) : `${rulePath}*`;
  let p = 0;
  let s = 0;
  let star = -1;
  let mark = 0;
  while (s < path.length) {
    if (p < pattern.length && pattern[p] !== '*' && pattern[p] === path[s]) {
      p += 1;
      s += 1;
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p;
      mark = s;
      p += 1;
    } else if (star !== -1) {
      p = star + 1;
      mark += 1;
      s = mark;
    } else {
      return false;
    }
  }
  while (p < pattern.length && pattern[p] === '*') p += 1;
  return p === pattern.length;
}

/**
 * The rules that apply to us: our own groups win over `*` (groups naming the same agent are
 * merged). #370: what the catalog caches for a host, so the cache holds only what we obey.
 */
export function robotsRules(robotsTxt: string, token = ROBOTS_TOKEN): RobotsRule[] {
  const groups = parseRobots(robotsTxt);
  const ours = groups.filter((g) => g.agents.includes(token));
  const applicable = ours.length > 0 ? ours : groups.filter((g) => g.agents.includes('*'));
  // The groups that apply are merged; their rules together are capped too.
  return applicable.flatMap((g) => g.rules).slice(0, MAX_RULES);
}

/**
 * Whether `url` may be fetched. Our own groups win over `*` (groups naming the same
 * agent are merged); the longest matching rule wins, and `allow` wins a tie. No
 * matching group or rule means allowed.
 */
export function robotsAllows(robotsTxt: string, url: URL, token = ROBOTS_TOKEN): boolean {
  return rulesAllow(robotsRules(robotsTxt, token), url);
}

/** Whether `url` may be fetched under rules `robotsRules` gave. */
export function rulesAllow(rules: readonly RobotsRule[], url: URL): boolean {
  if (url.pathname === '/robots.txt') return true;
  const path = encodePath(url.pathname + url.search);

  let best: Rule | undefined;
  for (const rule of rules) {
    if (!ruleMatches(rule.path, path)) continue;
    const longer = best === undefined || rule.path.length > best.path.length;
    const tieToAllow = best !== undefined && rule.path.length === best.path.length && rule.allow;
    if (longer || tieToAllow) best = rule;
  }
  return best?.allow ?? true;
}

/**
 * #370: rules as one line each (`A /path` or `D /path`). A rule's path is percent-encoded,
 * so it has no space or line break. No rules is the empty string.
 */
export function encodeRules(rules: readonly RobotsRule[]): string {
  return rules.map((r) => `${r.allow ? 'A' : 'D'} ${r.path}`).join('\n');
}

export function decodeRules(encoded: string): RobotsRule[] {
  if (encoded === '') return [];
  return encoded.split('\n').flatMap((line) => {
    const kind = line[0];
    const path = line.slice(2);
    if ((kind !== 'A' && kind !== 'D') || line[1] !== ' ' || path === '') return [];
    return [{ allow: kind === 'A', path }];
  });
}

/**
 * RFC 9309 §2.5: only the first 500 KiB counts (#370). When the file was cut there (`truncated`,
 * or longer than the limit), its last line may be cut too, unless the next byte ends it. A cut
 * `Allow` would allow more than the site meant (`Allow: /jobs/rss` read as `Allow: /j`), so it is
 * dropped; a cut `Disallow` only refuses more, so it is kept. Whatever follows the last rule is
 * dropped too: a `User-agent: JobDeputyBot` whose rules the cut removed would otherwise be an
 * empty group of ours that outranks the `*` group's rules.
 */
export function robotsWithinLimit(text: string, truncated?: boolean): string {
  // Whether the file was cut is known from its raw bytes, so a caller that read them says so;
  // re-encoding the text would count a non-UTF-8 file's replacement characters as 3 bytes each.
  if (truncated === false) return text;
  let cut = text;
  let lastLineCut: boolean;
  if (truncated === true) {
    // The text is what the first 500 KiB decoded to: the last line is whole only if it ended.
    const end = text.at(-1);
    lastLineCut = end !== '\n' && end !== '\r';
  } else {
    const bytes = new TextEncoder().encode(text);
    if (bytes.length <= MAX_ROBOTS_BYTES) return text;
    cut = new TextDecoder('utf-8').decode(bytes.subarray(0, MAX_ROBOTS_BYTES));
    const next = bytes[MAX_ROBOTS_BYTES];
    lastLineCut = next !== 0x0a && next !== 0x0d;
  }
  if (lastLineCut) {
    // After the last line break (lastIndexOf: a regular expression on a 500 KiB line is
    // quadratic). A Disallow cut inside a character (it ends in U+FFFD) is no prefix of the
    // site's rule, so it is dropped as well.
    const start = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('\r')) + 1;
    const last = cut.slice(start);
    if (!/^\s*disallow\s*:/i.test(last) || last.endsWith('\uFFFD')) cut = cut.slice(0, start);
  }
  const lines = cut.split(/\r\n|\r|\n/);
  let last = lines.length - 1;
  while (last >= 0 && !/^\s*(?:allow|disallow)\s*:/i.test(lines[last] ?? '')) last -= 1;
  return lines.slice(0, last + 1).join('\n');
}
