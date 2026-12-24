/**
 * #399: whether an employer sponsors work visas, from open government data, as a facet on its
 * jobs. Pure: no network and no AWS. The maintainer's script (`apps/worker/scripts/
 * catalog-sponsors.ts`) builds a map from a downloaded file; the visit matches a board's company
 * name against it.
 *
 * - US: the USCIS H-1B Employer Data Hub (public domain). Approved petitions (initial and
 *   continuing) per employer and fiscal year: a petition approved is a visa sponsored.
 * - UK: the Home Office's register of licensed sponsors, workers (Open Government Licence v3.0).
 *   A licence on a work route (Skilled Worker, Global Business Mobility), with no count.
 *
 * What a job's own text says wins (`readItFacts`, #377/#417). A company's history only ever says
 * `sponsors`: a company with no filing is `unknown`, never `wont_sponsor`.
 *
 * Names are matched with precision first, as the classifier is: the same name after cleaning
 * (case, accents, punctuation, legal suffixes), a reviewed alias (`sponsor-aliases.ts`: a
 * brand and its legal names, or a namesake left unknown in one source or both), or a name that is the start of exactly one employer's name and
 * has at least two words. No edit distance. #623: a reviewed board (`sponsor-boards.ts`, by its key)
 * comes before all of them.
 */

import type { EmployerSponsor, TextSponsorship } from '@jobdeputy/shared';
import { parseCsv } from './board-list.js';
import { normalizeEmployer } from './employer-name.js';

export type SponsorValue = 'sponsors' | 'wont_sponsor' | 'unknown';
export type RegisterSource = EmployerSponsor['source'];
export type SponsorSource = 'job_text' | RegisterSource;

/** The sources, each with the country whose jobs it speaks for. */
export const SPONSOR_SOURCES = { uscis_h1b: 'US', uk_sponsor_register: 'GB' } as const;

/** One employer in a source, under its cleaned name. */
export interface SponsorRecord {
  /** The source's own spelling, the most common one when it has several. */
  name: string;
  /** US: approved H-1B petitions, initial and continuing, in the fiscal year. */
  approvals?: number;
  /** US: the states its petitions name, sorted. */
  states?: string[];
}

/** A source's employers, as the script stores it (`catalog/sponsors/<source>.json.gz`). */
export interface SponsorMap {
  source: RegisterSource;
  /** The country whose jobs it speaks for (ISO 3166-1 alpha-2). */
  country: 'US' | 'GB';
  /** US: the fiscal year of the file. */
  fiscalYear?: number;
  /** The day the file was published (UK) or downloaded (US), YYYY-MM-DD. */
  asOf: string;
  employers: Record<string, SponsorRecord>;
  /**
   * US, #1026: the years just before `fiscalYear`, the oldest first: each cleaned name's approved
   * petitions. They only add their counts to an employer `employers` has; they match none.
   */
  earlier?: EarlierYear[];
}

/** One earlier fiscal year of a source: approved petitions by cleaned name. */
export interface EarlierYear {
  fiscalYear: number;
  approvals: Record<string, number>;
}

/** The facet on a job. */
export interface SponsorFacet {
  value: SponsorValue;
  /** Absent for `unknown`. */
  source?: SponsorSource;
  /** The register's spelling of the employer matched, so a person sees which one it was. */
  matchedName?: string;
  approvals?: number;
  fiscalYear?: number;
  asOf?: string;
}

/** A matched employer: the record, its source's dates, and how it was matched. */
export interface SponsorMatch {
  source: RegisterSource;
  record: SponsorRecord;
  how: 'exact' | 'alias' | 'prefix';
  fiscalYear?: number;
  asOf: string;
  /** #1026: the approvals of the earlier years loaded (`EmployerSponsor.earlier`). */
  earlier?: NonNullable<EmployerSponsor['earlier']>;
}

/** "Acme Ltd DBA Widgets": the legal name and the trading name, both indexed. */
function namesOf(raw: string): string[] {
  // Spaces made single first, so the split's pattern has no run of spaces to try many ways.
  return raw
    .replace(/\s+/g, ' ')
    .split(/ (?:d[/ ]?b[/ ]?a|doing business as|t\/a|trading as) /i)
    .map((name) => name.trim())
    .filter(Boolean);
}

/** Adds a name's count to its cleaned key, remembering how often each spelling was seen. */
interface Tally {
  approvals: number;
  spellings: Map<string, number>;
  states: Set<string>;
}

function tally(into: Map<string, Tally>, raw: string, approvals: number, state = '') {
  const counted = new Set<string>();
  for (const name of namesOf(raw)) {
    // "The Ramp" and "Ramp Inc" are two employers: a source's keys keep a leading "the".
    const key = normalizeEmployer(name, true);
    // #1062: "Backbase USA Inc DBA Backbase" is one name.
    if (!key || counted.has(key)) continue;
    counted.add(key);
    const entry = into.get(key) ?? { approvals: 0, spellings: new Map(), states: new Set() };
    entry.approvals += approvals;
    entry.spellings.set(name, (entry.spellings.get(name) ?? 0) + 1);
    if (/^[A-Z]{2}$/.test(state)) entry.states.add(state);
    into.set(key, entry);
  }
}

/** The spelling seen most often; the first in order on a tie, so a build is repeatable. */
function commonest(spellings: Map<string, number>): string {
  let best = '';
  let most = 0;
  for (const [name, count] of [...spellings].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count > most) {
      best = name;
      most = count;
    }
  }
  return best;
}

/** Every row of a source's file, none dropped: a comma-separated file, or a tab-separated one. */
export function readTable(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '').replace(/\r/g, '');
  const first = clean.slice(0, clean.indexOf('\n') >>> 0);
  if (first.includes('\t') && !first.includes(',')) {
    return clean
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => line.split('\t').map((cell) => cell.replace(/^"(.*)"$/, '$1')));
  }
  return parseCsv(clean, Number.POSITIVE_INFINITY);
}

/** A column's index by any of its headers (older and newer exports), or an error naming them. */
function column(header: string[], ...names: string[]): number {
  const wanted = names.map((name) => name.toLowerCase());
  const index = header.findIndex((cell) => wanted.includes(cell.trim().toLowerCase()));
  if (index < 0) throw new Error(`The file has no "${names.join('" or "')}" column`);
  return index;
}

const count = (cell: string | undefined) => {
  const n = Number.parseInt((cell ?? '').replace(/,/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * The USCIS H-1B Employer Data Hub's export for one fiscal year (`h1b_datahubexport-<year>.csv`:
 * "Fiscal Year", "Employer", "Initial Approval", …, "Continuing Approval", …). An employer's
 * rows (one per state, city and NAICS code) are summed; an employer with no approval is left out.
 */
export function buildUscisMap(csv: string, asOf: string): SponsorMap {
  const [header, ...rows] = readTable(csv);
  if (!header) throw new Error('The USCIS file is empty');
  const year = column(header, 'Fiscal Year');
  const employer = column(header, 'Employer', 'Employer (Petitioner) Name');
  const stateColumn = column(header, 'State', 'Petitioner State');
  // Every approval column: "Initial" and "Continuing" in the older exports; "New Employment",
  // "Continuation", "Change of Employer" and the rest in the newer ones.
  const approvalColumns = header.flatMap((cell, index) =>
    /\bapproval$/i.test(cell.trim()) ? [index] : [],
  );
  if (approvalColumns.length === 0) throw new Error('The file has no approval column');
  const years = new Set<number>();
  const tallied = new Map<string, Tally>();
  for (const row of rows) {
    const approvals = approvalColumns.reduce((sum, index) => sum + count(row[index]), 0);
    const name = row[employer]?.trim();
    if (!name || approvals === 0) continue;
    years.add(count(row[year]));
    tally(tallied, name, approvals, (row[stateColumn] ?? '').trim().toUpperCase());
  }
  years.delete(0);
  if (years.size !== 1) throw new Error(`The USCIS file holds ${years.size} fiscal years, not one`);
  const employers: Record<string, SponsorRecord> = {};
  for (const [key, entry] of [...tallied].sort(([a], [b]) => (a < b ? -1 : 1))) {
    employers[key] = {
      name: commonest(entry.spellings),
      approvals: entry.approvals,
      ...(entry.states.size > 0 ? { states: [...entry.states].sort() } : {}),
    };
  }
  return {
    source: 'uscis_h1b',
    country: 'US',
    fiscalYear: [...years][0] as number,
    asOf,
    employers,
  };
}

/** #1026: how many fiscal years a US record holds at most, the newest included. */
export const MAX_SPONSOR_YEARS = 5;

/**
 * #1026: a year's map with the years before it beside it. They must be the years just before it,
 * none missing or twice: a gap would read as a year with no approvals.
 */
export function withEarlierYears(newest: SponsorMap, others: readonly SponsorMap[]): SponsorMap {
  if (others.length === 0) return newest;
  const sorted = [...others].sort((a, b) => (a.fiscalYear ?? 0) - (b.fiscalYear ?? 0));
  const wanted = sorted.map((_, at) => (newest.fiscalYear ?? 0) - sorted.length + at);
  const got = sorted.map((map) => map.fiscalYear);
  if (got.join() !== wanted.join()) {
    throw new Error(
      `The earlier files hold fiscal years ${got.join(', ')}; ${newest.fiscalYear} needs ${wanted.join(', ')}`,
    );
  }
  if (sorted.length >= MAX_SPONSOR_YEARS) {
    throw new Error(`At most ${MAX_SPONSOR_YEARS - 1} earlier fiscal years, not ${sorted.length}`);
  }
  return {
    ...newest,
    earlier: sorted.map((map) => ({
      fiscalYear: map.fiscalYear as number,
      approvals: Object.fromEntries(
        Object.entries(map.employers).map(([key, { approvals = 0 }]) => [key, approvals]),
      ),
    })),
  };
}

/** The UK register's routes that are work a job ad offers (not religion, sport or charity). */
export const UK_WORK_ROUTES = [
  'Skilled Worker',
  'Global Business Mobility: Senior or Specialist Worker',
] as const;

/**
 * The UK register of licensed sponsors, workers (`…Worker_and_Temporary_Worker…csv`:
 * "Organisation Name", "Town/City", "County", "Type & Rating", "Route"). Only work routes count.
 */
export function buildUkMap(csv: string, asOf: string): SponsorMap {
  const [header, ...rows] = readTable(csv);
  if (!header) throw new Error('The UK register is empty');
  const name = column(header, 'Organisation Name');
  const route = column(header, 'Route');
  const routes = new Set<string>(UK_WORK_ROUTES);
  const tallied = new Map<string, Tally>();
  for (const row of rows) {
    const organisation = row[name]?.trim();
    if (!organisation || !routes.has((row[route] ?? '').trim())) continue;
    tally(tallied, organisation, 0);
  }
  const employers: Record<string, SponsorRecord> = {};
  for (const [key, entry] of [...tallied].sort(([a], [b]) => (a < b ? -1 : 1))) {
    employers[key] = { name: commonest(entry.spellings) };
  }
  return { source: 'uk_sponsor_register', country: 'GB', asOf, employers };
}

/**
 * A brand and the legal names its employers file under, in any source, in order
 * (`sponsor-aliases.ts`); or `null`, a brand whose name is also another employer's ("Wise"),
 * which stays `unknown` until reviewed; or `{ unknownIn: ['GB'] }`, unknown in those countries'
 * sources only. An entry decides: a brand none of whose legal names a source holds is no match
 * there.
 */
export type SponsorAliases = Readonly<
  Record<string, readonly string[] | null | { unknownIn: readonly SponsorMap['country'][] }>
>;

/**
 * #623: the legal names a board's employer files under, by the board's key and the source's
 * country (`sponsor-boards.ts`). A country's entry decides there; without one, the name rules do.
 */
export type SponsorBoards = Readonly<
  Record<string, Readonly<Partial<Record<SponsorMap['country'], readonly string[]>>>>
>;

/** A map ready for matching: its keys by first word, for the prefix match. */
export interface SponsorIndex {
  map: SponsorMap;
  /** The reviewed boards this source's country has an entry for, with their cleaned names. */
  boards: ReadonlyMap<string, readonly string[]>;
  aliases: ReadonlyMap<string, readonly string[] | null>;
  byFirstWord: ReadonlyMap<string, readonly string[]>;
}

export function indexSponsors(
  map: SponsorMap,
  aliases: SponsorAliases = {},
  boards: SponsorBoards = {},
): SponsorIndex {
  const byFirstWord = new Map<string, string[]>();
  for (const key of Object.keys(map.employers)) {
    const first = key.split(' ')[0] as string;
    const list = byFirstWord.get(first) ?? [];
    list.push(key);
    byFirstWord.set(first, list);
  }
  const cleaned = new Map<string, readonly string[] | null>();
  for (const [brand, legal] of Object.entries(aliases)) {
    // One word keyed as said ("The Alliance" is not "Alliance", as the one-word match reads a
    // name); a longer name without "the" ("The Trade Desk" is "Trade Desk").
    const bare = normalizeEmployer(brand);
    const from = bare.includes(' ') ? bare : normalizeEmployer(brand, true);
    if (!from) continue;
    if (legal === null) cleaned.set(from, null);
    else if ('unknownIn' in legal) {
      // Unknown in those countries' sources only; the others match as ever.
      if (legal.unknownIn.includes(map.country)) cleaned.set(from, null);
    } else
      cleaned.set(
        from,
        legal.map((name) => normalizeEmployer(name, true)),
      );
  }
  const reviewed = new Map<string, readonly string[]>();
  for (const [boardKey, byCountry] of Object.entries(boards)) {
    const legal = byCountry[map.country];
    if (legal) {
      reviewed.set(
        boardKey,
        legal.map((name) => normalizeEmployer(name, true)),
      );
    }
  }
  return { map, boards: reviewed, aliases: cleaned, byFirstWord };
}

/** A source's record for a key: its own, never `Object.prototype`'s ("constructor"). */
const own = (map: SponsorMap, key: string): SponsorRecord | undefined =>
  Object.hasOwn(map.employers, key) ? map.employers[key] : undefined;

/**
 * #623: a board's name without the words that say it is a page of jobs ("Rubrik Job Board",
 * "ATOMS Careers page", "Careers at KKR"). Whole phrases only: a lone "Jobs" or "Careers" may be
 * the employer's own.
 */
export function boardNameSaid(name: string): string {
  const said = name
    .trim()
    .replace(/^(?:careers|jobs) at\s+(?=\S)/i, '')
    .replace(/[\s|:,–—-](?:jobs? board|careers? (?:page|site))$/i, '')
    .trim();
  return said === '' ? name : said;
}

/**
 * #1026: of an employer's own cleaned names, the one with the most approvals: it can
 * file under several in a year, or move from one to another, and a minor one must not hide the
 * rest. The first in order when none has more (the UK's register counts none). Never a sum: a
 * legal name and its trading name hold the same petitions (`tally`).
 */
function mostApproved(
  names: readonly string[],
  approvalsOf: (name: string) => number | undefined,
): string | undefined {
  let best: string | undefined;
  let most = -1;
  for (const name of names) {
    const approvals = approvalsOf(name);
    if (approvals !== undefined && approvals > most) {
      best = name;
      most = approvals;
    }
  }
  return best;
}

/**
 * The employer under these cleaned names, all of them its own, in a source, with the source's
 * dates; or none. `alike`: names that may be its own too ("Trade Desk" for "The Trade Desk"),
 * tried in order in an earlier year that has none of `names`. A year with both shows they are two
 * employers: then `alike` is not used at all, as another's petitions are worse than none.
 */
function matched(
  { map }: SponsorIndex,
  how: SponsorMatch['how'],
  names: readonly string[],
  alike: readonly string[] = [],
): SponsorMatch | undefined {
  const name = mostApproved(names, (one) => {
    const record = own(map, one);
    return record && (record.approvals ?? 0);
  });
  if (name === undefined) return undefined;
  const others = alike.filter((one) => !names.includes(one));
  const countIn = (year: EarlierYear) => (one: string) =>
    Object.hasOwn(year.approvals, one) ? year.approvals[one] : undefined;
  const has = (year: EarlierYear, some: readonly string[]) =>
    some.some((one) => Object.hasOwn(year.approvals, one));
  const apart =
    others.some((one) => own(map, one) !== undefined) ||
    map.earlier?.some((year) => has(year, names) && has(year, others));
  return {
    source: map.source,
    record: own(map, name) as SponsorRecord,
    how,
    asOf: map.asOf,
    ...(map.fiscalYear !== undefined ? { fiscalYear: map.fiscalYear } : {}),
    ...(map.earlier !== undefined
      ? {
          earlier: map.earlier.map((year) => {
            const count = countIn(year);
            const then =
              mostApproved(names, count) ??
              (apart ? undefined : others.find((one) => count(one) !== undefined));
            return {
              fiscalYear: year.fiscalYear,
              approvals: then === undefined ? 0 : (count(then) as number),
            };
          }),
        }
      : {}),
  };
}

/**
 * #623: a board's employer in a source: its reviewed legal names, which decide, else its name by
 * `matchSponsor`. A board's address alone never matches.
 */
export function matchBoard(
  index: SponsorIndex,
  boardKey: string | undefined,
  employer: string,
): SponsorMatch | undefined {
  const reviewed = boardKey === undefined ? undefined : index.boards.get(boardKey);
  if (reviewed === undefined) return matchSponsor(index, employer);
  return matched(index, 'alias', reviewed);
}

/**
 * The employer a company name names in a source, or none. `states`: for a one-word name, the US
 * states it must have filed from. Not a job's places: USCIS records where the employer filed
 * (its head office), not where the job is, so a visit passes none (#399's review).
 */
export function matchSponsor(
  index: SponsorIndex,
  name: string,
  states?: readonly string[],
): SponsorMatch | undefined {
  const company = boardNameSaid(name);
  const key = normalizeEmployer(company);
  if (!key) return undefined;
  const { map } = index;
  // A reviewed alias first: it can also send a brand away from a namesake.
  const said = normalizeEmployer(company, true);
  // One word as said ("The Alliance" is not "Alliance"); a longer name without "the", as the
  // exact match below takes "The Trade Desk" for "Trade Desk".
  const aliasKey = key.includes(' ') ? key : said;
  if (index.aliases.has(aliasKey)) {
    // An entry decides: `null`, or legal names none of which this source holds, is no match (never
    // the namesake the entry was written to avoid).
    return matched(index, 'alias', index.aliases.get(aliasKey) ?? []);
  }
  // A source's keys keep a leading "the". One word ("Ramp") matches only that word, bare or with
  // a legal form ("Ramp Inc"), never "The Ramp" and never by prefix: a single word is too often
  // someone else's. "The Trade Desk" and "Trade Desk" are the same employer either way.
  if (!key.includes(' ')) {
    // As said: "The Ramp" is the source's "The Ramp", "Ramp" its "Ramp Inc".
    const exact = own(map, said);
    const sameState =
      !states?.length || !exact?.states || states.some((state) => exact.states?.includes(state));
    if (exact && sameState) return matched(index, 'exact', [said]);
    return undefined;
  }
  const asSaid = [said, key, `the ${key}`];
  const same = asSaid.find((one) => own(map, one) !== undefined);
  if (same !== undefined) return matched(index, 'exact', [same], asSaid);
  // "Acme Robotics" is "Acme Robotics Systems" only when no other employer starts so.
  const words = key.split(' ');
  const starting = (index.byFirstWord.get(words[0] as string) ?? []).filter((other) =>
    other.startsWith(`${key} `),
  );
  // An earlier year may hold the name just as said.
  return starting.length === 1 ? matched(index, 'prefix', starting, asSaid) : undefined;
}

/**
 * The job's facet: its own text first, then its employer's record in the source for the job's
 * country. A record only ever says `sponsors`.
 */
export function sponsorFacet(text: TextSponsorship, match: SponsorMatch | undefined): SponsorFacet {
  if (text === 'not_offered') return { value: 'wont_sponsor', source: 'job_text' };
  if (text === 'offered') return { value: 'sponsors', source: 'job_text' };
  if (!match) return { value: 'unknown' };
  return { value: 'sponsors', ...storedSponsor(match) };
}

const isEarlierYear = (year: unknown): year is EarlierYear =>
  typeof year === 'object' &&
  year !== null &&
  Number.isSafeInteger((year as EarlierYear).fiscalYear) &&
  typeof (year as EarlierYear).approvals === 'object' &&
  (year as EarlierYear).approvals !== null &&
  Object.values((year as EarlierYear).approvals).every((count) => Number.isSafeInteger(count));

/**
 * Whether a parsed file is a source's map as the script stores it: its `source` and `country`
 * the ones expected, and every employer a record with a name. A file that is not is not used.
 */
export function isSponsorMap(value: unknown, source: RegisterSource): value is SponsorMap {
  if (typeof value !== 'object' || value === null) return false;
  const map = value as Partial<Record<keyof SponsorMap, unknown>>;
  if (map.source !== source || map.country !== SPONSOR_SOURCES[source]) return false;
  if (typeof map.asOf !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(map.asOf)) return false;
  if (map.fiscalYear !== undefined && !Number.isSafeInteger(map.fiscalYear)) return false;
  if (typeof map.employers !== 'object' || map.employers === null) return false;
  if (
    map.earlier !== undefined &&
    !(Array.isArray(map.earlier) && map.earlier.every(isEarlierYear))
  )
    return false;
  return Object.values(map.employers).every(
    (record: unknown) =>
      typeof record === 'object' &&
      record !== null &&
      typeof (record as SponsorRecord).name === 'string' &&
      ((record as SponsorRecord).approvals === undefined ||
        typeof (record as SponsorRecord).approvals === 'number') &&
      ((record as SponsorRecord).states === undefined ||
        (Array.isArray((record as SponsorRecord).states) &&
          (record as SponsorRecord).states?.every((state) => typeof state === 'string'))),
  );
}

/** The sources a visit matches with, indexed; a source not loaded is absent. */
export interface SponsorLookup {
  us?: SponsorIndex;
  gb?: SponsorIndex;
  /**
   * Sources whose file could not be read and that have no earlier load to fall back on: a job
   * they would answer keeps what it has stored (`SPONSOR_UNREAD`), rather than losing it.
   */
  unread?: readonly ('us' | 'gb')[];
}

/** No answer: the sources are not loaded yet, or the one that would answer could not be read. */
export const SPONSOR_UNREAD = 'unread';

/** A match as a catalog job stores it (`CatalogJob.sponsor`). */
export function storedSponsor(match: SponsorMatch): EmployerSponsor {
  return {
    source: match.source,
    matchedName: match.record.name,
    ...(match.record.approvals !== undefined ? { approvals: match.record.approvals } : {}),
    ...(match.fiscalYear !== undefined ? { fiscalYear: match.fiscalYear } : {}),
    asOf: match.asOf,
    ...(match.earlier !== undefined ? { earlier: match.earlier } : {}),
  };
}

/**
 * #399: a job's employer's record, as the job stores it: the US source for a job whose
 * `countries` include the US, the UK one for GB; the US first when it is in both (then the UK's
 * when the US source has no match). None for a job in neither, or with no match. `boardKey`: the
 * job's board, for its reviewed legal names (#623).
 */
export function employerSponsor(
  lookup: SponsorLookup | undefined,
  employer: string,
  countries: readonly string[],
  boardKey?: string,
): EmployerSponsor | typeof SPONSOR_UNREAD | undefined {
  const tried = (['us', 'gb'] as const).filter((key) =>
    countries.includes(key === 'us' ? 'US' : 'GB'),
  );
  if (tried.length === 0) return undefined;
  if (lookup === undefined) return SPONSOR_UNREAD;
  for (const key of tried) {
    if (lookup.unread?.includes(key)) return SPONSOR_UNREAD;
    const index = lookup[key];
    const match = index && matchBoard(index, boardKey, employer);
    if (match) return storedSponsor(match);
  }
  return undefined;
}

/** Which file of a source a reading consulted: its fiscal year and day. */
export interface SponsorFileDate {
  fiscalYear?: number;
  asOf: string;
  /** #1026: how many earlier years it holds; absent for none. */
  earlierYears?: number;
}

/** A loaded map's file. */
export const sponsorFileDate = (map: SponsorMap): SponsorFileDate => ({
  asOf: map.asOf,
  ...(map.fiscalYear !== undefined ? { fiscalYear: map.fiscalYear } : {}),
  ...(map.earlier?.length ? { earlierYears: map.earlier.length } : {}),
});
export type SponsorFiles = Partial<Record<RegisterSource, SponsorFileDate>>;

/** The files a reading for these countries consults (loaded ones only). */
export function sponsorFiles(lookup: SponsorLookup | undefined, countries: readonly string[]) {
  const files: SponsorFiles = {};
  for (const key of ['us', 'gb'] as const) {
    const map = countries.includes(key === 'us' ? 'US' : 'GB') ? lookup?.[key]?.map : undefined;
    if (map) files[map.source] = sponsorFileDate(map);
  }
  return files;
}

/**
 * #399: a stored record from a newer file of its source than the one a reading consulted: a
 * container may hold the last file for up to an hour after a refresh, and must neither replace
 * nor remove what a newer file gave. Of two files of one day, the one with more earlier years is
 * the newer (#1026: they were added to it).
 */
export function fromNewerFile(
  stored: EmployerSponsor | undefined,
  files: SponsorFiles | undefined,
): boolean {
  const consulted = stored && files?.[stored.source];
  if (!stored || !consulted) return false;
  if ((stored.fiscalYear ?? 0) !== (consulted.fiscalYear ?? 0)) {
    return (stored.fiscalYear ?? 0) > (consulted.fiscalYear ?? 0);
  }
  if (stored.asOf !== consulted.asOf) return stored.asOf > consulted.asOf;
  return (stored.earlier?.length ?? 0) > (consulted.earlierYears ?? 0);
}
