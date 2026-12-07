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
    // Up to a `#` (indexOf, not a regular expression: the file is untrusted).
    const hash = raw.indexOf('#');
    const line = (hash === -1 ? raw : raw.slice(0, hash)).trim();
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

/** The rules, or undefined when any line is damaged: then the cache entry is not trusted. */
export function decodeRules(encoded: string): RobotsRule[] | undefined {
  if (encoded === '') return [];
  const rules: RobotsRule[] = [];
  for (const line of encoded.split('\n')) {
    const kind = line[0];
    const path = line.slice(2);
    if ((kind !== 'A' && kind !== 'D') || line[1] !== ' ' || path === '') return undefined;
    rules.push({ allow: kind === 'A', path });
  }
  return rules;
}

/**
 * #370: the catalog's reading of a robots.txt and the 500 KiB limit (RFC 9309 §2.5). A file
 * longer than the limit cannot be read with confidence: a group open at the cut, an agent line
 * just past it, or a later group of ours could each change what applies to us. So the catalog
 * reads nothing on such a site; such files are rare. (The per-person fetcher reads the first
 * 500 KiB, as it always has.)
 *
 * `truncated`: a caller that read the raw bytes says whether more than the limit arrived.
 * Without it, the text is measured; re-encoding would count a non-UTF-8 file's replacement
 * characters as 3 bytes each, so a caller that has the bytes always says.
 */
export function robotsWithinLimit(text: string, truncated?: boolean, token = ROBOTS_TOKEN): string {
  const tooLong = truncated ?? new TextEncoder().encode(text).length > MAX_ROBOTS_BYTES;
  return tooLong ? `User-agent: ${token}\nDisallow: /\n` : text;
}
