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
import { MAX_PLACE, type PackPlace, type PlaceReader } from './places.js';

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
const FILLER = /\b(?:only|within|across|anywhere in|based in|based|in|from|the|role|position)\b/gi;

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
    /\b(?:fully|100%|completely|entirely|permanently) remote\b|\bremote[- ](?:role|position|job|opportunity|working|work|only)\b|\bthis (?:role|position|job) is remote\b|\bwork(?:ing)? from home\b|\bwfh\b|\bhome[- ]based\b|\btelecommut(?:e|ing)\b/i,
    'remote',
  ],
  [
    /\bhybrid[- ](?:role|position|job|working|work|model|schedule|arrangement|setup|set-up)\b|\bthis (?:role|position|job) is hybrid\b/i,
    'hybrid',
  ],
  [
    /\b(?:fully |100% )?(?:on-?site|in-office|office[- ]based|field[- ]based) (?:role|position|job)\b|\bwork(?:ing)? from (?:the )?office\b|\bwfo\b|\bthis (?:role|position|job) is (?:on-?site|in-office|office[- ]based|field[- ]based)\b/i,
    'onsite',
  ],
];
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

  /**
   * A place field: "Remote - US", "London (Hybrid)", "WFH - Bengaluru", "Home-based, UK".
   * Gives the places it names besides the workplace, and ties a remote job to them.
   */
  const readField = (text: string): PackWorkplace & { places: PackPlace[] } => {
    let rest = text.slice(0, MAX_PLACE);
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
        pattern.lastIndex = 0;
        if (pattern.test(rest)) {
          seen.add(workplace);
          rest = rest.replace(pattern, ',');
        }
      }
    }
    const workplace = decide(seen);
    // What is left names the places: "US only", "within the UK", "California".
    if (seen.size > 0) rest = rest.replace(FILLER, ' ');
    const named = places.readAll(rest);
    return {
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
    for (const [pattern, workplace] of DESCRIPTION) if (pattern.test(body)) seen.add(workplace);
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
