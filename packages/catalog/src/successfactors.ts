import { readPlace } from './classify/packs/countries.js';
import { employmentTypeFrom, isoDate, type RawJob, type RawLocation } from './job.js';
import { decodeEntities } from './text.js';

/**
 * #396: an SAP SuccessFactors career site (Career Site Builder) read through the sitemap
 * adapter (`sitemap-adapter.ts`, platform `successfactors`). The site lists its job pages in a
 * sitemap (`/sitemap.xml`; SAP's documentation says Career Site Builder writes it for search
 * engines), and each job page (`/job/<title>/<number>/`) carries its schema.org `JobPosting` as
 * microdata (`itemscope`, `itemprop`), not as JSON-LD: this reads that, and nothing else of the
 * page. Not exported from the package.
 *
 * Bounded like the other readers: the page's size is checked by the adapter before this runs
 * (5 MiB), every scan moves forward, and an element that never closes reads no job.
 */

/** The `JobPosting` item: exactly one on a job page. */
const POSTING_TYPE = /\bitemtype\s*=\s*["']https?:\/\/schema\.org\/JobPosting\/?["']/gi;
/** Elements with no closing tag. */
const VOID = new Set(['meta', 'link', 'img', 'br', 'hr', 'input', 'source', 'wbr']);
/** The most elements one closing search steps over. */
const MAX_STEPS = 200_000;
/** The most places a posting gives. */
const MAX_PLACES = 20;
/** The most elements of one property read (a page writes its title or description twice). */
const MAX_PROPS = 50;
/** The most items of their own read inside a posting (its places, a contact, its pay). */
const MAX_ITEMS = 1_000;

interface Found {
  /** Where the element's opening tag starts and where the element ends (after its closing tag). */
  start: number;
  end: number;
  /** The opening tag. */
  tag: string;
  /** What is between its tags ('' for a void element). */
  inner: string;
}

/**
 * Comments, scripts and styles taken out (a closing tag inside one is not the page's). One that
 * never closes: undefined, the page is not read.
 */
function withoutNoise(html: string): string | undefined {
  // ASCII lowercased only, so every index still points at the same character.
  const lower = html.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const parts: string[] = [];
  let from = 0;
  const open = /<!--|<script\b|<style\b/gi;
  for (;;) {
    open.lastIndex = from;
    const match = open.exec(lower);
    if (match === null) break;
    const comment = match[0] === '<!--';
    const close = comment
      ? lower.indexOf('-->', match.index + 4)
      : lower.indexOf(`</${match[0].slice(1)}`, match.index);
    if (close === -1) return undefined;
    const end = comment ? close + 3 : lower.indexOf('>', close) + 1;
    if (end === 0) return undefined;
    parts.push(html.slice(from, match.index));
    from = end;
  }
  parts.push(html.slice(from));
  return parts.join('');
}

/**
 * The element whose opening tag starts at `start`, to its own closing tag (elements of the same
 * name inside it counted). Undefined when it never closes.
 */
const TAG_PATTERNS = new Map<string, RegExp>();

function elementAt(html: string, start: number): Found | undefined {
  const tagEnd = html.indexOf('>', start);
  if (tagEnd === -1) return undefined;
  const tag = html.slice(start, tagEnd + 1);
  const name = /^<([a-zA-Z][a-zA-Z0-9-]{0,30})/.exec(tag)?.[1]?.toLowerCase();
  if (name === undefined) return undefined;
  if (VOID.has(name) || tag.endsWith('/>')) return { start, end: tagEnd + 1, tag, inner: '' };
  let pattern = TAG_PATTERNS.get(name);
  if (pattern === undefined) {
    pattern = new RegExp(`<(/?)${name}(?=[\\s/>])`, 'gi');
    // A few names are common; a page of made-up ones does not grow the cache.
    if (TAG_PATTERNS.size < 64) TAG_PATTERNS.set(name, pattern);
  }
  pattern.lastIndex = tagEnd + 1;
  let depth = 1;
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const match = pattern.exec(html);
    if (match === null) return undefined;
    depth += match[1] === '/' ? -1 : 1;
    if (depth === 0) {
      const close = html.indexOf('>', match.index);
      if (close === -1) return undefined;
      return { start, end: close + 1, tag, inner: html.slice(tagEnd + 1, match.index) };
    }
  }
  return undefined;
}

/** An attribute of a tag, decoded once; undefined when absent. */
function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]{0,4000})"|'([^']{0,4000})')`, 'i').exec(
    tag,
  );
  const value = match?.[1] ?? match?.[2];
  return value === undefined ? undefined : decodeEntities(value);
}

/** The longest opening tag read. */
const MAX_TAG = 2000;
/** A tag's name, as the tag starts. */
const TAG_NAME = /^<[a-zA-Z][a-zA-Z0-9-]{0,30}(?=[\s/>])/;

/**
 * Where each opening tag that carries `attribute` starts, in order. The attribute is found first,
 * then the `<` before it, in one forward pass (review round 1: a lookahead from every `<` cost
 * seconds on a page of long tags).
 */
function tagsWith(html: string, attribute: RegExp): number[] {
  const found: number[] = [];
  let at = 0;
  let lt = -1;
  let gt = -1;
  attribute.lastIndex = 0;
  for (let match = attribute.exec(html); match !== null; match = attribute.exec(html)) {
    for (; at < match.index; at += 1) {
      const c = html.charCodeAt(at);
      if (c === 60) lt = at;
      else if (c === 62) gt = at;
    }
    if (lt === -1 || gt > lt || match.index - lt > MAX_TAG || found.at(-1) === lt) continue;
    if (!TAG_NAME.test(html.slice(lt, lt + 33))) continue;
    found.push(lt);
  }
  return found;
}

/** Where each element whose `itemprop` is exactly `name` starts, in order. */
function propStarts(html: string, name: string): number[] {
  return tagsWith(html, new RegExp(`\\sitemprop\\s*=\\s*["']${name}["']`, 'gi'));
}

/** Every element that is an item of its own (`itemscope`); undefined when one never closes. */
function items(html: string): Found[] | undefined {
  const found: Found[] = [];
  for (const start of tagsWith(html, /\sitemscope(?=[\s=/>])/gi)) {
    if (start < (found.at(-1)?.end ?? 0)) continue;
    // A posting is a handful of items; thousands are not a job page.
    if (found.length >= MAX_ITEMS) return undefined;
    const element = elementAt(html, start);
    if (element === undefined) return undefined;
    found.push(element);
  }
  return found;
}

/** Every element of `itemprop` `name`; undefined when one never closes. */
function props(html: string, name: string): Found[] | undefined {
  const found: Found[] = [];
  for (const start of propStarts(html, name)) {
    // One inside another already found (the same property nested) is part of it.
    if (start < (found.at(-1)?.end ?? 0)) continue;
    if (found.length >= MAX_PROPS) break;
    const element = elementAt(html, start);
    if (element === undefined) return undefined;
    found.push(element);
  }
  return found;
}

/** `html` with these elements as spaces: every other index stays where it was. */
function blank(html: string, elements: Found[]): string {
  let out = '';
  let from = 0;
  for (const element of [...elements].sort((a, b) => a.start - b.start)) {
    if (element.start < from) continue;
    out += html.slice(from, element.start) + ' '.repeat(element.end - element.start);
    from = element.end;
  }
  return out + html.slice(from);
}

/** `html` without these elements. */
function cut(html: string, elements: Found[]): string {
  let out = '';
  let from = 0;
  for (const element of [...elements].sort((a, b) => a.start - b.start)) {
    if (element.start < from) continue;
    out += html.slice(from, element.start);
    from = element.end;
  }
  return out + html.slice(from);
}

/** A property's value: a `meta`'s `content`, or the element's text (its tags as spaces). */
function propValue(element: Found | undefined): string | undefined {
  if (element === undefined) return undefined;
  const content = attr(element.tag, 'content');
  if (content !== undefined) return content.trim() || undefined;
  const text = decodeEntities(element.inner.replace(/<[^<>]{0,2000}>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  return text || undefined;
}

/**
 * Career Site Builder writes a job's place as `streetAddress` holding "City, CC" or
 * "City, Region, CC" (its location field). Only that form is read as a place; any other value
 * (one with a digit: a street number or a postcode) is a street address, never kept.
 */
const CITY_COUNTRY = /^([^\d,]{1,100}?)(?:,\s*([^\d,]{1,100}?))?,\s*([A-Z]{2})$/;
/**
 * Review rounds 1 and 2: "City, CC" whose code is also a US state's or a Canadian province's
 * ("San Jose, CA" is not Canada; "Bengaluru, IN" is India). When the country packs know the place
 * (`readPlace`: US cities with their states, Indian cities), it is kept as its text only and they
 * read it in classification. Otherwise a code that is a country (ISO 3166-1) is that country
 * ("Berlin, DE", "Panama City, PA"), and one that is not is its state's or province's ("Toronto,
 * ON" is Canada). A place the packs do not know whose code is both ("Wilmington, DE") is read as
 * the country: the packs' coverage decides how often that is wrong.
 */
const US_STATES =
  'AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM ' +
  'NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC';
const CA_PROVINCES = 'AB BC MB NB NL NS NT NU ON PE QC SK YT';
/** Codes in those lists that are also a country's or territory's own ISO 3166-1 code. */
const ALSO_COUNTRY = new Set(
  (
    'AL AZ AR CA CO DE GA ID IL IN KY LA ME MD MA MN MS MO MT NE NC PA SC SD TN VA ' +
    'NL NU PE SK YT'
  ).split(' '),
);
const STATE_OR_PROVINCE = new Map<string, string>([
  ...US_STATES.split(' ').map((code) => [code, 'US'] as const),
  ...CA_PROVINCES.split(' ').map((code) => [code, 'CA'] as const),
]);
/** A street's name, not a city: common endings and beginnings (a cheap check, not a list). */
const STREET =
  /(?:stra(?:ss|\u00df)e|gasse|weg|platz|allee|street|road|avenue|boulevard|lane|drive)$|^(?:rue|via|calle|avenida|avenue|rua)\s/i;

function placeOf(location: Found): RawLocation | undefined {
  const inner = location.inner;
  const one = (name: string) => propValue(props(inner, name)?.[0]);
  const city = one('addressLocality');
  const region = one('addressRegion');
  const country = one('addressCountry');
  if (city !== undefined || region !== undefined || country !== undefined) {
    return { city, region, country };
  }
  const written = one('streetAddress');
  const match = written !== undefined && written.length <= 200 ? CITY_COUNTRY.exec(written) : null;
  if (match === null || written === undefined) return undefined;
  const [, town, area, code] = match;
  const name = town?.trim();
  if (name === undefined || code === undefined || STREET.test(name)) return undefined;
  const state = area === undefined ? STATE_OR_PROVINCE.get(code) : undefined;
  if (state !== undefined) {
    if (readPlace(written)?.country !== undefined) return { text: written };
    if (!ALSO_COUNTRY.has(code)) {
      return {
        text: written,
        ...(name.toLowerCase() !== 'remote' ? { city: name } : {}),
        region: code,
        country: state,
      };
    }
  }
  return {
    text: written,
    // "Remote" is no city.
    ...(name.toLowerCase() !== 'remote' ? { city: name } : {}),
    ...(area !== undefined ? { region: area } : {}),
    country: code,
  };
}

/** An employer item's own `name`: not one of an item inside it (an `employee` Person's). */
function employerName(inner: string): string | undefined {
  const nested = items(inner);
  if (nested === undefined) return undefined;
  return propValue(props(cut(inner, nested), 'name')?.[0]);
}

/**
 * The page's one `JobPosting` as a job, before checks: undefined when the page has none, several,
 * or an element of it that never closes; `expired` when its own `validThrough` has passed. Read:
 * the title, the description (the first one: the page writes it again for small screens), the
 * date posted, the employer, the places, `employmentType`, and remote work when it says
 * `TELECOMMUTE`. Never read: anything inside the description but the description itself, a
 * street address, pay (Career Site Builder gives none; `baseSalary` is not read), and any other
 * part of the page (a recruiter's name or email on it is not the posting's).
 */
export function successFactorsPosting(html: string, now: Date): RawJob | 'expired' | undefined {
  const noiseless = withoutNoise(html);
  if (noiseless === undefined) return undefined;
  // The descriptions first, blanked out of the page (as spaces, so every index stays where it
  // was): a description's own markup may carry an `itemprop`, or tags that do not balance
  // (review round 1), and neither may hide or change the posting.
  const allDescriptions = props(noiseless, 'description');
  if (allDescriptions === undefined) return undefined;
  const page = blank(noiseless, allDescriptions);
  const types = [...page.matchAll(POSTING_TYPE)];
  if (types.length !== 1 || types[0] === undefined) return undefined;
  const tagStart = page.lastIndexOf('<', types[0].index);
  if (tagStart === -1) return undefined;
  const posting = elementAt(page, tagStart);
  if (posting === undefined) return undefined;
  const descriptions = allDescriptions.filter(
    (d) => d.start > posting.start && d.end <= posting.end,
  );
  const outside = posting.inner;
  // The places and the employer are items of their own: their properties are not the posting's.
  const jobLocations = props(outside, 'jobLocation');
  const organizations = props(outside, 'hiringOrganization');
  if (jobLocations === undefined || organizations === undefined) return undefined;
  const rest = cut(outside, [...jobLocations, ...organizations]);
  // Review round 1: so is every other item inside it (a contact Person and its `title`).
  const nested = items(rest);
  if (nested === undefined) return undefined;
  const own = cut(rest, nested);
  const one = (name: string) => propValue(props(own, name)?.[0]);

  const validThrough = Date.parse(one('validThrough') ?? '');
  if (validThrough < now.getTime()) return 'expired';
  const organization = organizations[0];
  // An employer written as an item of its own names itself in its `name`.
  const companyName =
    organization === undefined
      ? undefined
      : /\sitemscope(?=[\s=/>])/i.test(organization.tag)
        ? employerName(organization.inner)
        : propValue(organization);
  const employmentType = employmentTypeFrom(one('employmentType'));
  const remote = one('jobLocationType')?.toUpperCase() === 'TELECOMMUTE';
  return {
    title: one('title'),
    companyName,
    locations: jobLocations
      .slice(0, MAX_PLACES)
      .map(placeOf)
      .filter((p): p is RawLocation => p !== undefined),
    ...(remote ? { workplace: 'remote' as const } : {}),
    ...(employmentType ? { employmentType } : {}),
    descriptionHtml: descriptions[0]?.inner,
    postedAt: isoDate(one('datePosted'), now),
  };
}
