import { BROUGHT_LIMITS } from '@jobdeputy/shared/brought-job';
import { MAX_URL_LENGTH, parseCrawlUrl } from '@jobdeputy/shared/crawl';
import { githubListFromUrl } from '@jobdeputy/shared/lists';

/**
 * #851: what the person put in Find jobs' one box, told apart by plain rules: no AI, no request.
 * Pure, and the text is only ever data: it is measured and split, never followed.
 */

/** What the box can do with it; the person can always say which it is (`recognise`'s `as`). */
export type FindKind = 'page' | 'job' | 'role';

/** What can be read off a pasted job by plain rules. Nothing else is guessed. */
export interface JobParts {
  /** The first line, when it looks like a title. */
  title?: string;
  /** The job's link, as pasted. */
  link?: string;
  /** The job's text, as pasted less its link; empty when there is none to keep. */
  text: string;
}

export type Found =
  | { kind: 'empty' }
  /** A page to read, as today's search takes it. `list`: a GitHub list. */
  | { kind: 'page'; link: string; list: boolean }
  /** One job to keep. `unreadable`: only a link the deputy never opens (LinkedIn). */
  | { kind: 'job'; unreadable: boolean; parts: JobParts }
  | { kind: 'role' }
  /** Several links, or something in between: the person says which. */
  | { kind: 'unclear'; why: 'links' | 'unsure' };

/** The most the box takes: a job's whole text and its link. */
export const FIND_MAX_CHARS = BROUGHT_LIMITS.descriptionChars + MAX_URL_LENGTH;

/** From here on, words are a posting's text, not a role. */
const LONG_TEXT_CHARS = 200;
const MANY_LINES = 4;
const ROLE_MAX_CHARS = 80;
/** #890, #919: a whole wish is one too: "hybrid mid level … in Seattle with visa sponsorship $150k". */
const ROLE_MAX_WORDS = 14;
const TITLE_MAX_CHARS = 100;
const TITLE_MAX_WORDS = 12;

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** `acme.com`, `boards.greenhouse.io/acme`: a host whose last part is a word, then any path. */
const HOST = /^(?:[\p{L}\p{N}-]+\.)+\p{L}[\p{L}\p{N}-]+\.?(?::\d+)?(?<path>[/?#]\S*)?$/u;
const IP_HOST = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:[/?#]\S*)?$/;
/** Names of tools that look like a site: `Node.js`, `ASP.NET`. */
const TOOL = /^(?:[\w-]+\.js|(?:asp|ado|vb)\.net)(?:[/,].*)?$/i;

/** A link as typed, with `https://` when it has no scheme of its own. */
export function withScheme(typed: string): string {
  return SCHEME.test(typed) ? typed : `https://${typed}`;
}

/** A word that is a link: with its scheme, or a bare site (`bare`: no path either). */
function linkOf(word: string): { link: string; bare: boolean } | undefined {
  if (SCHEME.test(word)) return { link: word, bare: false };
  if (word.length > MAX_URL_LENGTH || TOOL.test(word)) return undefined;
  if (IP_HOST.test(word)) return { link: word, bare: true };
  const host = HOST.exec(word);
  if (!host) return undefined;
  return { link: word, bare: !host.groups?.path && !/^www\./i.test(word) };
}

/** A link inside a text, without the brackets and full stop written around it. */
function linkInText(word: string): { link: string; bare: boolean } | undefined {
  if (word.length > MAX_URL_LENGTH) return undefined;
  return linkOf(word.replace(/^[<("'[]+/, '').replace(/[>)"'\],.;:!]+$/, ''));
}

/** The one link in what was typed, however it stands there; undefined for none or several. */
function onlyLink(typed: string): string | undefined {
  const links = new Set(typed.split(/\s+/).flatMap((word) => linkInText(word)?.link ?? []));
  return links.size === 1 ? [...links][0] : undefined;
}

/** How a posting's section starts, not a job's title. */
const HEADING =
  /^(?:about|job description|description|overview|summary|responsibilities|requirements|the role|role overview|who we|we['’ ]|hi\b|hello\b|dear\b)/i;

/** Whether a line can be a job's title: a few words, not a sentence, a heading or markup. */
function titleLike(line: string): boolean {
  if (line.length > TITLE_MAX_CHARS || /[<>{}]|[.!?:;,]$/.test(line)) return false;
  // One word alone is as often the company.
  const words = line.split(/\s+/);
  if (words.length < 2 || words.length > TITLE_MAX_WORDS) return false;
  return /\p{L}/u.test(line) && !HEADING.test(line) && !words.some((word) => linkInText(word));
}

/**
 * The job's parts. Its link is one that stands on a line of its own, or beside a one-line text; a
 * link in the middle of a posting may be anything, so it stays in the text.
 */
function partsOf(typed: string): JobParts {
  const lines = typed.split(/\r?\n/).map((line) => line.trim());
  const filled = lines.filter((line) => line !== '');
  const own = new Set(
    filled.flatMap((line) => (/\s/.test(line) ? [] : (linkInText(line)?.link ?? []))),
  );
  let link: string | undefined;
  let text = typed.trim();
  if (own.size === 1) {
    [link] = own;
    text = lines
      .filter((line) => line === '' || /\s/.test(line) || linkInText(line)?.link !== link)
      .join('\n')
      .trim();
  } else if (own.size === 0 && filled.length === 1) {
    link = onlyLink(typed);
    if (link) {
      text = typed
        .trim()
        .split(/\s+/)
        .filter((word) => linkInText(word)?.link !== link)
        .join(' ');
    }
  }
  const first = text.split('\n', 1)[0]?.trim() ?? '';
  const title = titleLike(first) ? first : undefined;
  // A title alone is not the job's text: that is still to be asked for.
  if (title !== undefined && text === first) text = '';
  return {
    ...(title === undefined ? {} : { title }),
    ...(link === undefined ? {} : { link }),
    text: text.slice(0, BROUGHT_LIMITS.descriptionChars),
  };
}

/** A site that shows nothing without a sign-in (LinkedIn): the deputy never opens it. */
function neverRead(link: string | undefined): boolean {
  const checked = parseCrawlUrl(withScheme(link ?? ''));
  return !checked.ok && checked.code === 'login_required';
}

function page(link: string): Found {
  const checked = parseCrawlUrl(withScheme(link));
  return { kind: 'page', link, list: checked.ok && githubListFromUrl(checked.url) !== undefined };
}

/** What was typed, by the rules, or as the person says it is (`as`). */
export function recognise(typed: string, as?: FindKind | null): Found {
  const text = typed.trim();
  if (text === '') return { kind: 'empty' };
  const words = text.split(/\s+/);

  if (as === 'role') return { kind: 'role' };
  // Said to be a page with no link in it: sent to the link's own check, which says what is wrong.
  if (as === 'page') return page(words.length === 1 ? text : (onlyLink(text) ?? text));
  if (as === 'job') {
    const parts = partsOf(text);
    const alone = parts.link !== undefined && parts.text === '' && parts.title === undefined;
    return { kind: 'job', unreadable: alone && neverRead(parts.link), parts };
  }

  const found = words.map((word) => (words.length === 1 ? linkOf(word) : linkInText(word)));
  const links = new Set(found.flatMap((each) => each?.link ?? []));
  const [first] = links;
  if (first !== undefined && found.every((each) => each !== undefined)) {
    if (links.size > 1) return { kind: 'unclear', why: 'links' };
    if (neverRead(first)) {
      return { kind: 'job', unreadable: true, parts: { link: first, text: '' } };
    }
    return page(first);
  }

  const lines = text.split('\n').filter((line) => line.trim() !== '').length;
  const long = text.length >= LONG_TEXT_CHARS || lines >= MANY_LINES;
  const clear = new Set(found.flatMap((each) => (each && !each.bare ? each.link : [])));
  if (!long && clear.size > 1) return { kind: 'unclear', why: 'links' };
  if (long || clear.size === 1) {
    const parts = partsOf(text);
    return { kind: 'job', unreadable: false, parts };
  }
  const role =
    lines === 1 &&
    links.size === 0 &&
    text.length <= ROLE_MAX_CHARS &&
    words.length <= ROLE_MAX_WORDS &&
    /\p{L}/u.test(text) &&
    // Markup, an email address, `mailto:…`: not a role.
    !/[<>{}@]|^[a-z][a-z0-9+.-]*:\S/i.test(text);
  return role ? { kind: 'role' } : { kind: 'unclear', why: 'unsure' };
}

/**
 * Whether what is in the box now is something else than what was there, not an edit of it: less
 * than half of the shorter one is kept, at its two ends.
 */
export function replaced(was: string, now: string): boolean {
  const shorter = Math.min(was.length, now.length);
  let start = 0;
  while (start < shorter && was[start] === now[start]) start += 1;
  let end = 0;
  while (end < shorter - start && was[was.length - 1 - end] === now[now.length - 1 - end]) end += 1;
  return start + end < shorter / 2;
}
