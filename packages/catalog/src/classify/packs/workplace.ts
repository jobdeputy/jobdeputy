/**
 * #378: where the work is done, as a place field or a description says it, in each country's
 * words ("WFH", "work from office" in India; "home-based", "field-based" in the UK;
 * "telecommute" in the US), and the country or state a remote job is open to ("Remote (US
 * only)", "remote within the UK", "Remote - California").
 *
 * A place field is short and says it plainly, so its words are read as they stand. A
 * description says "remote" of many things ("remote monitoring", "our remote-first culture"),
 * so only phrases about the job itself are read there: "fully remote", "this is a remote
 * role", "work from home", "3 days a week in the office". When it says both remote and
 * on-site and nothing settles which, the workplace is left unknown.
 */
import type { Workplace } from '../../job.js';
import { type CountryPack, placeKey } from './country.js';
import { MAX_PLACE, type PackPlace, type PlacePart, type PlaceReader } from './places.js';

export interface PackWorkplace {
  workplace?: Workplace;
  /** For a remote job: the places it is open to, when the text ties it to some. */
  openTo?: PackPlace[];
}

/** Words every country uses, beside each pack's own. */
const COMMON: Readonly<Record<Workplace, readonly string[]>> = {
  remote: ['remote', 'fully remote', '100% remote', 'work from home', 'work from anywhere'],
  hybrid: ['hybrid'],
  onsite: ['on-site', 'onsite', 'on site', 'in-office', 'in office', 'office-based'],
};
const ORDER: readonly Workplace[] = ['hybrid', 'remote', 'onsite'];

/** The filler of "remote (US only)", "remote within the UK", "Remote - based in India". */
const FILLER =
  /\b(?:must (?:reside|live|be based|be located)|reside|residing|located|only|within|across|anywhere in|based in|based|in|from|the|role|position)\b/gi;
/** A list of state codes left after the filler: "CA, NY or TX". */
const CODE_LIST =
  /^[\s,()–-]*[A-Z]{2}(?:\s{0,2}(?:,|\bor\b|\band\b|\/)\s{0,2}[A-Z]{2}){1,9}[\s,()]*$/;

// Days in the office: "3 days a week in the office", "in office 3 days per week",
// "2 days onsite", "work from office 5 days". Five is on-site; one to four, hybrid.
const DAYS = [
  /\b([1-5]|one|two|three|four|five)[ -](?:days?|x)(?: (?:a|per|each|every) week)? (?:in|at|from) (?:the |our )?office\b/i,
  /\b([1-5]|one|two|three|four|five)[ -]days?(?: (?:a|per|each|every) week)? (?:on-?site|in-office|wfo)\b/i,
  /\b(?:in (?:the )?office|on-?site|wfo|work from office) ([1-5]|one|two|three|four|five)[ -]days?\b/i,
];
const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const countOf = (m: RegExpExecArray): Workplace => {
  const n = NUMBER[(m[1] as string).toLowerCase()] ?? Number(m[1]);
  return n >= 5 ? 'onsite' : 'hybrid';
};

/** Phrases a description uses of the job itself. */
const DESCRIPTION: readonly (readonly [RegExp, Workplace])[] = [
  [
    /\b(?:fully|100%|completely|entirely|permanently) remote\b|\bremote[- ](?:role|position|job|opportunity|working|work|only)\b|\bthis (?:role|position|job) is remote\b|\bwork(?:ing)? from home\b|\bwfh\b|\bhome[- ]based\b|\btelecommut(?:e|ing)\b/gi,
    'remote',
  ],
  [
    /\bhybrid[- ](?:role|position|job|working|work|model|schedule|arrangement|setup|set-up)\b|\bthis (?:role|position|job) is hybrid\b/gi,
    'hybrid',
  ],
  [
    /\b(?:fully |100% )?(?:on-?site|in-office|office[- ]based|field[- ]based) (?:role|position|job)\b|\bwork(?:ing)? from (?:the )?office\b|\bwfo\b|\bthis (?:role|position|job) is (?:on-?site|in-office|office[- ]based|field[- ]based)\b/gi,
    'onsite',
  ],
];
/** How many times one phrase is looked at in a description. */
const MAX_PHRASES = 50;
/** "not a remote role", "not eligible for remote work": a "not" shortly before. */
const NEGATION_BEFORE =
  /\b(?:not|no|non|never|isn'?t|aren'?t|cannot|can'?t|without)\b[^.;:\n]{0,20}$/i;
/**
 * "remote work is not available", "telecommute not available", "fully remote: no": a negation
 * of the phrase itself, in its own clause. "Remote (not eligible in CO)" and "remote, not
 * hybrid" are still remote.
 */
const NEGATION_AFTER =
  /^(?:\s{0,2}:\s{0,2}no\b|[^.;,()\n]{0,25}?\b(?:is not|isn'?t|are not|aren'?t|not (?:available|possible|offered|an option|supported|permitted|allowed)|unavailable)\b)/i;
/** Some remote work, not a remote job: "occasional", "option to", "flexible … 1 day a week". */
const PARTLY_BEFORE =
  /\b(?:occasional(?:ly)?|option(?:al)?|flexible|flexibility|some|partial(?:ly)?|ad[- ]hoc|sometimes|limited)\b[^.;:\n]{0,20}$/i;
const PARTLY_AFTER =
  /^[^.;,()\n]{0,40}?\b(?:allowance|stipend|policy|tools?|software|equipment|set-?up|(?:[1-4]|one|two|three|four|a) days?|fridays?|mondays?|occasionally|emergenc(?:y|ies)|on request)\b/i;
/** In a place field: "No remote", "not hybrid". */
const FIELD_NEGATION = /\b(?:no|not|non)[\s-]{0,3}$/i;
/** The word after a phrase that makes it a thing, not the job: "remote sites", "hybrid cloud". */
const OBJECTS: Readonly<Record<Workplace, ReadonlySet<string>>> = {
  remote: new Set('site sites sensing monitoring access control support tools desktop'.split(' ')),
  hybrid: new Set('cloud clouds vehicle vehicles car cars engine battery event events'.split(' ')),
  onsite: new Set(
    'parking gym cafeteria canteen childcare amenities catering clinic training'.split(' '),
  ),
};
/** "remote within the UK", "remote (US only)", "remote across India". */
const OPEN_TO = [
  /\bremote(?:ly)?,? (?:within|in|across|from|anywhere in|only in|based in) (?:the )?([a-z][a-z .]{1,28})/gi,
  /\bremote ?\((?:only in )?([a-z][a-z .]{1,24}?)(?: only)?\)/gi,
];
export const MAX_WORKPLACE_TEXT = 100_000;

export function createWorkplaceReader(packs: readonly CountryPack[], places: PlaceReader) {
  // Each phrase as a pattern over the text as written: its words with any marks between
  // ("on-site", "On Site"), and no letter or digit either side. Longest first, so
  // "fully remote" is taken whole before "remote".
  const patterns = ORDER.map((workplace) => {
    const all = [...COMMON[workplace], ...packs.flatMap((pack) => pack.workplace[workplace])];
    const keys = [...new Set(all.map(placeKey))].sort((a, b) => b.length - a.length);
    return [
      workplace,
      keys.map(
        (key) =>
          new RegExp(`(?<![a-z0-9])${key.split(' ').join('[^a-z0-9]{1,3}')}(?![a-z0-9])`, 'gi'),
      ),
    ] as const;
  });

  const days = (text: string): Workplace | undefined => {
    for (const pattern of DAYS) {
      const m = pattern.exec(text);
      if (m) return countOf(m);
    }
    return undefined;
  };
  const decide = (seen: Set<Workplace>): Workplace | undefined => {
    if (seen.has('hybrid')) return 'hybrid';
    if (seen.has('remote') && seen.has('onsite')) return undefined;
    return seen.has('remote') ? 'remote' : seen.has('onsite') ? 'onsite' : undefined;
  };

  /** A field's text with its workplace phrases each made a comma, and what they said. */
  const strip = (text: string): { rest: string; seen: Set<Workplace> } => {
    let rest = text;
    const seen = new Set<Workplace>();
    for (const pattern of DAYS) {
      const m = pattern.exec(rest);
      if (m) {
        seen.add(countOf(m));
        rest = rest.replace(pattern, ',');
      }
    }
    for (const [workplace, list] of patterns) {
      for (const pattern of list) {
        rest = rest.replace(pattern, (phrase: string, at: number, whole: string) => {
          // "remote sites", "hybrid cloud", "on-site parking": a thing, not the job.
          const next = /^[\s-]{1,3}([a-z]+)/i.exec(whole.slice(at + phrase.length))?.[1];
          if (next !== undefined && OBJECTS[workplace].has(next.toLowerCase())) return phrase;
          // "No remote", "not hybrid": the phrase goes, and says nothing.
          if (!FIELD_NEGATION.test(whole.slice(Math.max(0, at - 6), at))) seen.add(workplace);
          return ',';
        });
      }
    }
    return { rest: rest.replace(/\b(?:no|not|non)[\s-]{0,3},/gi, ','), seen };
  };

  // A workplace phrase at the start of a part, after any marks: "Remote - ", "(Hybrid) ",
  // "3 days in office - ".
  const leading: (readonly [Workplace | undefined, RegExp])[] = [
    ...DAYS.map((pattern) => [undefined, new RegExp(`^[^a-z0-9]*${pattern.source}`, 'i')] as const),
    ...patterns.flatMap(([workplace, list]) =>
      list.map(
        (pattern) =>
          [
            workplace,
            new RegExp(`^[^a-z0-9]*(?:(?:no|not|non)[\\s-]{0,3})?(?:${pattern.source})`, 'i'),
          ] as const,
      ),
    ),
  ];
  /** A part without the workplace words it starts with: "Remote - US" is "US". */
  const withoutLeadingWorkplace = (part: string): string => {
    let out = part;
    for (let round = 0; round < 3; round += 1) {
      let cut = 0;
      for (const [workplace, pattern] of leading) {
        const m = pattern.exec(out);
        if (!m) continue;
        // "Remote sites": a thing, not the job, and so part of the place's words.
        const next = /^[\s-]{1,3}([a-z]+)/i.exec(out.slice(m[0].length))?.[1];
        if (workplace && next !== undefined && OBJECTS[workplace].has(next.toLowerCase())) {
          continue;
        }
        cut = m[0].length;
        break;
      }
      if (cut === 0) break;
      out = out.slice(cut);
    }
    return out;
  };

  /**
   * A place field: "Remote - US", "London (Hybrid)", "WFH - Bengaluru", "Home-based, UK".
   * Gives the places it names besides the workplace, and ties a remote job to them.
   */
  const readField = (
    text: string,
  ): PackWorkplace & {
    places: PackPlace[];
    each: { text: string; place: PackPlace }[];
    /**
     * Every part the field has: `each`, the ones no pack knows ("Berlin, Germany"), and the
     * ones that are only an address ("EC1A 1BB"), which are no place to keep.
     */
    parts: PlacePart[];
  } => {
    // The workplace from the field's first MAX_PLACE characters, as ever.
    const head = strip(text.slice(0, MAX_PLACE));
    const seen = head.seen;
    const workplace = decide(seen);
    // What is left names the places: "US only", "within the UK", "California".
    const rest = seen.size > 0 ? head.rest.replace(FILLER, ' ') : head.rest;
    // The places from the whole field, part by part: each read with the workplace and filler
    // words taken out, and kept as the field wrote it ("The Hague", not "Hague"), less any
    // workplace words it starts with ("Remote - US" is "US").
    let parts = places.readParts(text, (part) => {
      const own = strip(part);
      const read = seen.size > 0 || own.seen.size > 0 ? own.rest.replace(FILLER, ' ') : own.rest;
      return { read, text: withoutLeadingWorkplace(part) };
    });
    let each = parts.filter((one): one is { text: string; place: PackPlace } => !!one.place);
    // "Remote - must reside in CA, NY or TX": each state, when every code names only one.
    if (CODE_LIST.test(rest)) {
      const codes = rest.match(/\b[A-Z]{2}\b/g) ?? [];
      const states = codes.map((code) => places.regionByCode(code));
      if (states.every((state) => state !== undefined)) {
        each = codes.map((code, i) => ({ text: code, place: states[i] as PackPlace }));
        parts = each;
      }
    }
    const named = each.map((one) => one.place);
    return {
      each,
      parts,
      places: named,
      ...(workplace !== undefined ? { workplace } : {}),
      ...(workplace === 'remote' && named.length > 0 ? { openTo: named } : {}),
    };
  };

  /** A description: only what it says of the job itself. */
  const readDescription = (text: string): PackWorkplace => {
    const body = text.slice(0, MAX_WORKPLACE_TEXT);
    const seen = new Set<Workplace>();
    const counted = days(body);
    if (counted) seen.add(counted);
    for (const [pattern, workplace] of DESCRIPTION) {
      pattern.lastIndex = 0;
      let looked = 0;
      for (let m = pattern.exec(body); m !== null && looked < MAX_PHRASES; m = pattern.exec(body)) {
        looked += 1;
        const before = body.slice(Math.max(0, m.index - 30), m.index);
        const after = body.slice(m.index + m[0].length, m.index + m[0].length + 50);
        // "This is not a remote role", "Remote work is not available", "fully remote: no".
        if (NEGATION_BEFORE.test(before) || NEGATION_AFTER.test(after)) continue;
        // "Occasional remote working", "work from home allowance": some remote work, not a
        // remote job. "Fully remote" says the job is, whatever follows.
        const whole = /^(?:fully|100%|completely|entirely|permanently)\b/i.test(m[0]);
        if (
          workplace === 'remote' &&
          !whole &&
          (PARTLY_BEFORE.test(before) || PARTLY_AFTER.test(after))
        ) {
          continue;
        }
        seen.add(workplace);
        break;
      }
    }
    // Five days in the office is on-site, whatever "work from office" also says.
    const workplace = counted === 'onsite' ? 'onsite' : decide(seen);
    if (workplace !== 'remote') return workplace !== undefined ? { workplace } : {};
    const openTo: PackPlace[] = [];
    for (const pattern of OPEN_TO) {
      pattern.lastIndex = 0;
      for (let m = pattern.exec(body); m !== null; m = pattern.exec(body)) {
        // "remote within the UK and Ireland": the longest start of the words that is a place.
        const said = (m[1] as string).trim().split(/\s+/).slice(0, 4);
        for (let n = said.length; n > 0; n--) {
          const place = places.read(said.slice(0, n).join(' '));
          if (place) {
            openTo.push(place);
            break;
          }
        }
        if (openTo.length >= 5) break;
      }
    }
    return { workplace, ...(openTo.length > 0 ? { openTo } : {}) };
  };

  return { readField, readDescription };
}
