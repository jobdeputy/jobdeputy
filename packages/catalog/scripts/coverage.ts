/** #557: the reading and counting behind the US coverage measure. Pure: no files, no network. */

/**
 * Computer occupations (SOC 2018 15-12xx, SOC 2010 15-11xx), data scientists (15-2051) and
 * computer and information systems managers (11-3021): the kinds of work the IT field covers.
 */
export function isItOccupation(code: string): boolean {
  return /^(15-1[12]|15-2051|11-3021)/.test(code.trim());
}

const unescapeXml = (text: string) =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/** An .xlsx file's shared strings, in order (a string in several runs is joined). */
export function readSharedStrings(xml: string): string[] {
  return xml
    .split('</si>')
    .slice(0, -1)
    .map((item) =>
      unescapeXml([...item.matchAll(/<t(?: [^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join('')),
    );
}

/** One sheet row's cells by column letter; only the `wanted` columns when given. */
export function readSheetRow(
  xml: string,
  strings: readonly string[],
  wanted?: readonly string[],
): Map<string, string> {
  const cells = new Map<string, string>();
  for (const cell of xml.split('<c r="').slice(1)) {
    const column = /^[A-Z]+/.exec(cell)?.[0];
    if (!column || (wanted && !wanted.includes(column))) continue;
    const value = /<v>([^<]*)<\/v>/.exec(cell)?.[1];
    if (value === undefined) continue;
    const isShared = / t="s"/.test(cell.slice(0, cell.indexOf('>')));
    cells.set(column, isShared ? (strings[Number(value)] ?? '') : unescapeXml(value));
  }
  return cells;
}

/** The columns the count needs, from the header row. */
export function wantedColumns(header: ReadonlyMap<string, string>) {
  const at = (name: string) => {
    const found = [...header].find(([, title]) => title.trim().toUpperCase() === name);
    if (!found) throw new Error(`The LCA file has no "${name}" column`);
    return found[0];
  };
  return {
    status: at('CASE_STATUS'),
    visa: at('VISA_CLASS'),
    occupation: at('SOC_CODE'),
    employer: at('EMPLOYER_NAME'),
  };
}

/** A tab-separated file with a header row, as records. Lines starting with `#` are comments. */
export function readTsv(text: string): Record<string, string>[] {
  const [header, ...rows] = text
    .replace(/\r/g, '')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.split('\t'));
  if (!header) return [];
  return rows.map((row, at) => {
    if (row.length !== header.length) {
      throw new Error(`Row ${at + 2} has ${row.length} columns, not ${header.length}: ${row[0]}`);
    }
    return Object.fromEntries(header.map((name, i) => [name, row[i] as string]));
  });
}

/** An employer on the fixed list: one name in the USCIS file. */
export interface ListedEmployer {
  /** Its cleaned name, as `buildUscisMap` keys it. */
  key: string;
  name: string;
  /** Approved H-1B petitions, all occupations. */
  approvals: number;
  /** The part of its certified filings that were for IT occupations, 0 to 1. */
  itShare: number;
  /** `filings`: from its own filings; `industry`: none found, so its industry's average. */
  basis: 'filings' | 'industry';
}

/** Industries whose employers file nearly only for IT, and their measured share (FY2023). */
export const IT_INDUSTRIES: Readonly<Record<string, number>> = { '51': 0.89, '54': 0.87 };

/** The smallest number of estimated IT petitions that puts an employer on the list. */
export const MIN_IT_APPROVALS = 10;

export const itApprovals = (e: Pick<ListedEmployer, 'approvals' | 'itShare'>) =>
  e.approvals * e.itShare;

/**
 * The fixed list: employers whose approved petitions, times the IT part of their filings, come to
 * at least `MIN_IT_APPROVALS`. `filingsOf` finds an employer's filings by its name.
 */
export function pickEmployers(
  employers: Readonly<Record<string, { name: string; approvals?: number }>>,
  filingsOf: (key: string, name: string) => { filings: number; it: number } | undefined,
  industryOf: (name: string) => string | undefined,
): ListedEmployer[] {
  const listed: ListedEmployer[] = [];
  for (const [key, { name, approvals = 0 }] of Object.entries(employers)) {
    if (approvals < MIN_IT_APPROVALS) continue;
    const found = filingsOf(key, name);
    const itShare = found ? found.it / found.filings : IT_INDUSTRIES[industryOf(name) ?? ''];
    if (itShare === undefined || approvals * itShare < MIN_IT_APPROVALS) continue;
    listed.push({
      key,
      name,
      approvals,
      itShare: Math.round(itShare * 100) / 100,
      basis: found ? 'filings' : 'industry',
    });
  }
  return listed.sort((a, b) => b.approvals - a.approvals || (a.key < b.key ? -1 : 1));
}

/**
 * The best way JobDeputy has to an employer's jobs, best first:
 * - `read`: the dev catalog holds the board now;
 * - `add`: a board on the open list, on an adapter that is on: it waits for a larger stage;
 * - `switch`: an adapter built, reviewed and registered, but off;
 * - `bridge`: everyone in the US is shown a link to its own search now (#498; #634: Workday's);
 * - `link`: the link's pattern is checked, but it shows only to a person who already has one of
 *   its jobs: a Workday employer left out of `workday-links.tsv` (#634);
 * - `review`: a reader is built, and the platform's or the site's terms are not reviewed yet;
 * - `ask`: its terms or robots.txt need the platform's permission first;
 * - `build`: a public job list no adapter reads and no link opens;
 * - `none`: checked by hand, no public job list found;
 * - `unknown`: nothing found yet. Never counted as covered.
 */
export const REACHES = [
  'read',
  'add',
  'switch',
  'bridge',
  'link',
  'review',
  'ask',
  'build',
  'none',
  'unknown',
] as const;
export type Reach = (typeof REACHES)[number];

/** Each hiring platform's way in, from docs/flows/catalog.md (2026-12-20). Others: `build`. */
export const PLATFORM_REACH: Readonly<Record<string, Reach>> = {
  greenhouse: 'add',
  lever: 'add',
  ashby: 'add',
  workable: 'add',
  gem: 'switch',
  teamtailor: 'switch',
  pinpoint: 'switch',
  zoho_recruit: 'switch',
  amazon: 'bridge',
  workday: 'link',
  icims: 'review',
  jibe: 'review',
  jazzhr: 'review',
  phenom: 'review',
  successfactors: 'review',
  rippling: 'review',
  personio: 'review',
  smartrecruiters: 'ask',
  oracle: 'ask',
  ukg: 'ask',
  breezy: 'ask',
  keka: 'ask',
  none: 'none',
  unknown: 'unknown',
};

export const reachOf = (platform: string, inCatalog: boolean): Reach =>
  inCatalog ? 'read' : (PLATFORM_REACH[platform] ?? 'build');

/** A hand-checked employer (`data/us-employers/findings.tsv`). */
export interface Finding {
  key: string;
  /** The employer as people know it: rows that name the same one are one employer. */
  employer: string;
  /** `=`: the same as the employer's other row. */
  platform: string;
  jobs: string;
  how: string;
  evidence: string;
  why: string;
  checkedOn: string;
  note: string;
}

/** A board of the open list matched to an employer by name. */
export interface MatchedBoard {
  platform: string;
  url: string;
  name: string;
  how: 'exact' | 'alias' | 'prefix';
  inCatalog: boolean;
}

export interface Assessed {
  employer: string;
  keys: string[];
  approvals: number;
  itApprovals: number;
  reach: Reach;
  platform: string;
  url: string;
  by: 'hand' | 'code' | 'nobody';
  why: string;
  match?: MatchedBoard;
}

const EVIDENCE = new Set(['page', 'list', 'search', 'repo']);

/** Refuses findings that cannot be counted: an unknown key, a repeat, no evidence or no date. */
export function checkFindings(findings: readonly Finding[], listed: ReadonlySet<string>): void {
  const seen = new Set<string>();
  const main = new Map<string, number>();
  for (const f of findings) {
    const fail = (why: string) => new Error(`findings.tsv, ${f.key}: ${why}`);
    if (!listed.has(f.key)) throw fail('not on the employer list');
    if (seen.has(f.key)) throw fail('named twice');
    seen.add(f.key);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.checkedOn)) throw fail('no date');
    if (f.platform === '=') continue;
    main.set(f.employer, (main.get(f.employer) ?? 0) + 1);
    if (!EVIDENCE.has(f.how) || !f.evidence) throw fail('no evidence');
    if (!f.jobs && f.platform !== 'none' && f.platform !== 'unknown') throw fail('no job list');
  }
  for (const f of findings) {
    if (main.get(f.employer) !== 1) {
      throw new Error(`findings.tsv, ${f.employer}: ${main.get(f.employer) ?? 0} rows say how`);
    }
  }
}

/** Each employer of the list once, with the best way to its jobs. A finding always wins. */
export function assess(
  employers: readonly ListedEmployer[],
  findings: readonly Finding[],
  matched: ReadonlyMap<string, readonly MatchedBoard[]>,
  inCatalog: (url: string) => boolean,
): Assessed[] {
  const found = new Map(findings.map((f) => [f.key, f]));
  const main = new Map(findings.filter((f) => f.platform !== '=').map((f) => [f.employer, f]));
  const out = new Map<string, Assessed>();
  for (const e of employers) {
    const own = found.get(e.key);
    const known = own && out.get(own.employer);
    if (known) {
      known.keys.push(e.key);
      known.approvals += e.approvals;
      known.itApprovals += itApprovals(e);
      continue;
    }
    const base = { keys: [e.key], approvals: e.approvals, itApprovals: itApprovals(e) };
    if (own) {
      const f = main.get(own.employer) as Finding;
      out.set(own.employer, {
        ...base,
        employer: own.employer,
        reach: reachOf(f.platform, f.jobs !== '' && inCatalog(f.jobs)),
        platform: f.platform,
        url: f.jobs,
        by: 'hand',
        why: f.why,
      });
      continue;
    }
    const [best] = [...(matched.get(e.key) ?? [])].sort(
      (a, b) =>
        REACHES.indexOf(reachOf(a.platform, a.inCatalog)) -
        REACHES.indexOf(reachOf(b.platform, b.inCatalog)),
    );
    out.set(`key:${e.key}`, {
      ...base,
      employer: e.name,
      reach: best ? reachOf(best.platform, best.inCatalog) : 'unknown',
      platform: best?.platform ?? 'unknown',
      url: best?.url ?? '',
      by: best ? 'code' : 'nobody',
      why: best ? 'code' : 'nobody',
      ...(best ? { match: best } : {}),
    });
  }
  return [...out.values()].sort(
    (a, b) => b.approvals - a.approvals || (a.employer < b.employer ? -1 : 1),
  );
}

/** #634: a study employer on Workday, reviewed (`data/us-employers/workday-links.tsv`). */
export interface WorkdayReview {
  key: string;
  /** The employer as its link names it. */
  company: string;
  link: string;
  /** Its career site, when not the one the study found. */
  board: string;
  /** Why it is left out, or why another site is linked. */
  why: string;
}

export interface WorkdayEmployerRow {
  company: string;
  url: string;
  /** Its estimated IT petitions: the order the links are given in. */
  weight: number;
}

/**
 * #634: the Workday employers everyone in the US is linked to, largest first, one per career
 * site; the study's rows with those counted as `bridge`. Refuses a review out of step with the
 * study: an employer not reviewed, or a review of one the study no longer has on Workday.
 */
export function workdayLinks(
  rows: readonly Assessed[],
  reviews: readonly WorkdayReview[],
): { rows: Assessed[]; linked: WorkdayEmployerRow[] } {
  const left = new Map(reviews.map((r) => [r.key, r]));
  if (left.size !== reviews.length) throw new Error('workday-links.tsv: a key is named twice');
  const bySite = new Map<string, WorkdayEmployerRow>();
  const out = rows.map((row): Assessed => {
    if (row.reach !== 'link') return row;
    const key = row.keys.find((k) => left.has(k));
    const review = key === undefined ? undefined : left.get(key);
    if (key === undefined || !review) {
      throw new Error(`workday-links.tsv, ${row.employer}: not reviewed`);
    }
    left.delete(key);
    if (review.link !== 'yes') {
      if (review.link !== 'no' || !review.why) throw new Error(`workday-links.tsv, ${key}: no why`);
      return row;
    }
    const url = review.board || row.url;
    const site = url.toLowerCase();
    const known = bySite.get(site);
    if (known) known.weight += row.itApprovals;
    else bySite.set(site, { company: review.company, url, weight: row.itApprovals });
    return { ...row, reach: 'bridge' };
  });
  const [stale] = left.keys();
  if (stale !== undefined) {
    throw new Error(`workday-links.tsv, ${stale}: the study has no such Workday employer`);
  }
  const linked = [...bySite.values()]
    .map((e) => ({ ...e, weight: Math.round(e.weight) }))
    .sort((a, b) => b.weight - a.weight || (a.company < b.company ? -1 : 1));
  return { rows: out, linked };
}

/** The issue's five answers. */
export const ANSWERS = ['read', 'link', 'ask', 'not reached', 'unknown'] as const;
export type Answer = (typeof ANSWERS)[number];

/** What a person gets today: what the catalog holds, and the links everyone is shown. */
export function today(reach: Reach): Answer {
  if (reach === 'read' || reach === 'unknown') return reach;
  if (reach === 'bridge') return 'link';
  return reach === 'link' || reach === 'ask' ? 'ask' : 'not reached';
}

/** With what is built and reviewed put to use: a larger stage and the switches. */
export function built(reach: Reach): Answer {
  if (reach === 'read' || reach === 'add' || reach === 'switch') return 'read';
  if (reach === 'bridge') return 'link';
  if (reach === 'link') return 'ask';
  return reach === 'ask' || reach === 'unknown' ? reach : 'not reached';
}

export interface Tally {
  employers: number;
  approvals: number;
  itApprovals: number;
}

export function tallyBy<K extends string>(
  rows: readonly Assessed[],
  keyOf: (row: Assessed) => K,
): Map<K, Tally> {
  const out = new Map<K, Tally>();
  for (const row of rows) {
    const t = out.get(keyOf(row)) ?? { employers: 0, approvals: 0, itApprovals: 0 };
    t.employers += 1;
    t.approvals += row.approvals;
    t.itApprovals += row.itApprovals;
    out.set(keyOf(row), t);
  }
  return out;
}

/** What to do about an employer not covered today. */
export function actionFor(row: Pick<Assessed, 'reach' | 'platform'>): string {
  switch (row.reach) {
    case 'read':
    case 'bridge':
      return 'covered';
    case 'add':
      return 'add its board (a larger stage)';
    case 'switch':
      return `switch on the ${row.platform} adapter`;
    case 'link':
      return 'check its Workday site by hand, then link it';
    case 'ask':
      return `build a link (${row.platform}); reading it needs permission`;
    case 'review':
      return `build a link (${row.platform}); its reader waits for a terms review`;
    case 'build':
      return `build a link (${row.platform}); no adapter reads it`;
    case 'none':
      return 'none: no public job list found';
    case 'unknown':
      return 'look it up by hand';
  }
}

/** A repeatable random sample: the same rows for the same seed (mulberry32). */
export function sampleOf<T>(rows: readonly T[], size: number, seed: number): T[] {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const left = [...rows];
  const picked: T[] = [];
  while (picked.length < size && left.length > 0) {
    picked.push(...left.splice(Math.floor(next() * left.length), 1));
  }
  return picked;
}
