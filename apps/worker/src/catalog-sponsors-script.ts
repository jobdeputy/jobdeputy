import { parseArgs } from 'node:util';
import {
  boardNameSaid,
  buildUkMap,
  buildUscisMap,
  fromNewerFile,
  indexSponsors,
  isSponsorMap,
  jobEmployer,
  matchBoard,
  normalizeEmployer,
  SPONSOR_ALIASES,
  SPONSOR_BOARDS,
  type SponsorIndex,
  type SponsorMap,
  type SponsorMatch,
  sponsorFileDate,
  withEarlierYears,
} from '@jobdeputy/catalog';
import type { CheckRecord } from './catalog-import.js';
import { isProdStack } from './catalog-import.js';

/**
 * #399: the pure parts of the maintainer's `catalog-sponsors` script
 * (`apps/worker/scripts/catalog-sponsors.ts`; docs/runbooks/catalog.md, "Sponsor records"): its
 * arguments, the maps built from the downloaded files, and the coverage of an import's checks.
 */

export const SPONSORS_USAGE = `Usage: catalog-sponsors --stack <stack> --uscis <h1b_datahubexport-YYYY.csv> --uk <register.csv>
  [--uscis-earlier <h1b_datahubexport-YYYY.csv>]... [--as-of YYYY-MM-DD] [--write [--write-prod] [--partial]] [--coverage <checks.jsonl>]`;

const STACK = /^jobdeputy-[a-z0-9-]{1,60}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class SponsorsRefused extends Error {
  override name = 'SponsorsRefused';
}

export interface SponsorsArgs {
  stack: string;
  uscis?: string;
  /** #1026: the files of the fiscal years just before `uscis`'s, in any order. */
  uscisEarlier?: string[];
  uk?: string;
  asOf: string;
  write: boolean;
  /** Store a US file with too few petitions to be a whole year's. */
  partial?: true;
  coverage?: string;
}

/** The arguments, checked; a prod stack's `--write` needs `--write-prod` too. */
export function parseSponsorsArgs(args: readonly string[], today: Date): SponsorsArgs {
  let values: Record<string, string | boolean | string[] | undefined>;
  try {
    ({ values } = parseArgs({
      args: [...args],
      options: {
        stack: { type: 'string' },
        uscis: { type: 'string' },
        'uscis-earlier': { type: 'string', multiple: true },
        uk: { type: 'string' },
        'as-of': { type: 'string' },
        write: { type: 'boolean', default: false },
        'write-prod': { type: 'boolean', default: false },
        partial: { type: 'boolean', default: false },
        coverage: { type: 'string' },
      },
      strict: true,
    }));
  } catch (error) {
    throw new SponsorsRefused(`${(error as Error).message}\n${SPONSORS_USAGE}`);
  }
  const stack = values.stack as string | undefined;
  const uscis = values.uscis as string | undefined;
  const uk = values.uk as string | undefined;
  const uscisEarlier = values['uscis-earlier'] as string[] | undefined;
  const coverage = values.coverage as string | undefined;
  const asOf = (values['as-of'] as string | undefined) ?? today.toISOString().slice(0, 10);
  const write = values.write === true;
  if (!stack || !STACK.test(stack) || (!uscis && !uk)) throw new SponsorsRefused(SPONSORS_USAGE);
  if (uscisEarlier && !uscis) {
    throw new SponsorsRefused('--uscis-earlier needs --uscis, the newest year.');
  }
  if (!DAY.test(asOf) || Number.isNaN(Date.parse(asOf))) {
    throw new SponsorsRefused(`--as-of: a day, YYYY-MM-DD (not ${asOf})`);
  }
  // A day ahead at most (time zones): a later one would stand over every honest file after it.
  if (Date.parse(asOf) > today.getTime() + 24 * 60 * 60 * 1000) {
    throw new SponsorsRefused(`--as-of: not after today (not ${asOf})`);
  }
  // Both files at once: a write of one alone would leave the other source as it was, which is
  // fine, but a slip (a missing argument) should not look like a full refresh.
  if (write && (!uscis || !uk)) {
    throw new SponsorsRefused('--write needs both --uscis and --uk.');
  }
  if (write && isProdStack(stack) && values['write-prod'] !== true) {
    throw new SponsorsRefused(
      `${stack} is a prod stack: writing its sponsor files needs --write-prod as well as --write.`,
    );
  }
  return {
    stack,
    ...(uscis ? { uscis } : {}),
    ...(uscisEarlier ? { uscisEarlier } : {}),
    ...(uk ? { uk } : {}),
    asOf,
    write,
    ...(values.partial === true ? { partial: true as const } : {}),
    ...(coverage ? { coverage } : {}),
  };
}

/** The maps built from the files given; an earlier US year must be a whole one (#1026). */
export function buildSponsorMaps(
  files: { uscis?: string; uscisEarlier?: readonly string[]; uk?: string },
  asOf: string,
): { us?: SponsorMap; gb?: SponsorMap } {
  const earlier = (files.uscisEarlier ?? []).map((csv) => buildUscisMap(csv, asOf));
  for (const map of earlier) {
    // Beside whole years, part of one reads as a fall: never stored, `--partial` or not.
    if (tooFewPetitions(map)) {
      throw new SponsorsRefused(
        `The file of fiscal year ${map.fiscalYear} holds about ${approvalsIn(map)} approved petitions; a whole year has over ${FEWEST_IN_A_YEAR}. Download it again.`,
      );
    }
  }
  return {
    ...(files.uscis !== undefined
      ? { us: withEarlierYears(buildUscisMap(files.uscis, asOf), earlier) }
      : {}),
    ...(files.uk !== undefined ? { gb: buildUkMap(files.uk, asOf) } : {}),
  };
}

/** A US file's approved petitions; a little over: an employer with a trading name is in it twice. */
const approvalsIn = (map: SponsorMap): number =>
  Object.values(map.employers).reduce((sum, { approvals = 0 }) => sum + approvals, 0);

/** #1062: USCIS approved 442,043 petitions in fiscal year 2022 and 386,318 in 2023. */
const FEWEST_IN_A_YEAR = 300_000;

/** #1062: why a US file can't be a whole year's; undefined for one that may be, and for the UK's. */
export function tooFewPetitions(map: SponsorMap): string | undefined {
  const approvals = approvalsIn(map);
  if (map.source !== 'uscis_h1b' || approvals >= FEWEST_IN_A_YEAR) return undefined;
  return `The US file holds about ${approvals} approved petitions; a whole year has over ${FEWEST_IN_A_YEAR}. It is incomplete: download it again (--partial stores it all the same).`;
}

/** One line a map: its source, its employers, and its fiscal year and petitions (US). */
export function describeMap(map: SponsorMap): string {
  const year =
    map.fiscalYear !== undefined
      ? `, about ${approvalsIn(map)} approved petitions, fiscal year ${map.fiscalYear}`
      : '';
  const before = map.earlier?.map((one) => one.fiscalYear).join(', ');
  return `${map.source} (${map.country}): ${Object.keys(map.employers).length} employers${year}, as of ${map.asOf}${before ? `, with fiscal years ${before} beside it` : ''}`;
}

/**
 * The name a board's employer is matched by, as a visit names it (`jobEmployer`): the name its
 * feed gave (`check.name`, which the import stores as the board's name), else its whole key,
 * which matches no employer by name (#623: only its entry in `SPONSOR_BOARDS`). A visit would
 * name an unnamed board by a job's company first; this counts the board's own name only, so it
 * can only undercount.
 */
export function boardEmployer(record: Pick<CheckRecord, 'boardKey' | 'check'>): string {
  const { name } = record.check;
  return jobEmployer({
    boardKey: record.boardKey,
    ...(name !== undefined ? { employer: name } : {}),
  });
}

export interface SourceCoverage {
  matched: number;
  how: Record<SponsorMatch['how'], number>;
  /** One-word names matched exactly: to review (a word is often someone else's). */
  oneWord: { boardKey: string; employer: string; matchedName: string }[];
  /**
   * #623: boards with no name and no entry in `SPONSOR_BOARDS` whose address is an employer's
   * name in the source: to review, never matched on their own (an address is not a name).
   */
  unnamed: { boardKey: string; sourceName: string }[];
}

export interface SponsorCoverage {
  /** Boards whose check passed (the latest check of each). */
  boards: number;
  us?: SourceCoverage;
  gb?: SourceCoverage;
}

function coverageOf(
  boards: readonly { boardKey: string; employer: string }[],
  index: SponsorIndex,
): SourceCoverage {
  const result: SourceCoverage = {
    matched: 0,
    how: { exact: 0, alias: 0, prefix: 0 },
    oneWord: [],
    unnamed: [],
  };
  for (const { boardKey, employer } of boards) {
    const match = matchBoard(index, boardKey, employer);
    if (!match) {
      if (employer === boardKey && !index.boards.has(boardKey)) {
        const slug = normalizeEmployer(boardKey.slice(boardKey.indexOf(':') + 1), true);
        const record = Object.hasOwn(index.map.employers, slug)
          ? index.map.employers[slug]
          : undefined;
        if (record) result.unnamed.push({ boardKey, sourceName: record.name });
      }
      continue;
    }
    result.matched += 1;
    result.how[match.how] += 1;
    if (match.how === 'exact' && !normalizeEmployer(boardNameSaid(employer)).includes(' ')) {
      result.oneWord.push({ boardKey, employer, matchedName: match.record.name });
    }
  }
  return result;
}

/** How many of an import's passed boards each source matches, and how. */
export function sponsorCoverage(
  records: readonly CheckRecord[],
  maps: { us?: SponsorMap; gb?: SponsorMap },
): SponsorCoverage {
  // The latest check of each board: a board checked again counts once.
  const latest = new Map<string, CheckRecord>();
  for (const record of records) {
    const before = latest.get(record.boardKey);
    if (before === undefined || before.checkedAt <= record.checkedAt) {
      latest.set(record.boardKey, record);
    }
  }
  const boards = [...latest.values()]
    .filter((record) => record.check.verdict === 'pass')
    .map((record) => ({ boardKey: record.boardKey, employer: boardEmployer(record) }))
    .sort((a, b) => (a.boardKey < b.boardKey ? -1 : 1));
  return {
    boards: boards.length,
    ...(maps.us
      ? { us: coverageOf(boards, indexSponsors(maps.us, SPONSOR_ALIASES, SPONSOR_BOARDS)) }
      : {}),
    ...(maps.gb
      ? { gb: coverageOf(boards, indexSponsors(maps.gb, SPONSOR_ALIASES, SPONSOR_BOARDS)) }
      : {}),
  };
}

/** The coverage as printed. */
export function formatCoverage(coverage: SponsorCoverage): string[] {
  const lines = [`Boards that passed their check: ${coverage.boards}`];
  for (const [label, source] of [
    ['US (USCIS H-1B)', coverage.us],
    ['UK (register of sponsors)', coverage.gb],
  ] as const) {
    if (source === undefined) continue;
    const { exact, alias, prefix } = source.how;
    lines.push(
      `${label}: ${source.matched} matched (exact ${exact}, alias ${alias}, prefix ${prefix})`,
    );
    if (source.oneWord.length > 0) {
      lines.push(`  One-word exact matches to review (${source.oneWord.length}):`);
      for (const one of source.oneWord) {
        lines.push(`    ${one.boardKey}: "${one.employer}" → "${one.matchedName}"`);
      }
    }
    if (source.unnamed.length > 0) {
      lines.push(
        `  Boards with no name whose address is an employer's name, not matched, to review (${source.unnamed.length}):`,
      );
      for (const one of source.unnamed) lines.push(`    ${one.boardKey}: "${one.sourceName}"?`);
    }
  }
  return lines;
}

/**
 * #399: why a new map may not replace the stored one, if it may not: it is from an older file
 * (an earlier fiscal year, the same one with an earlier day, or that day's with fewer earlier years). Visits never let an older
 * file's record replace a newer one's, so such a write would reach no stored job.
 */
export function olderThanStored(stored: unknown, map: SponsorMap): string | undefined {
  if (!isSponsorMap(stored, map.source)) return undefined;
  const newer = fromNewerFile(
    {
      source: stored.source,
      matchedName: '',
      asOf: stored.asOf,
      ...(stored.fiscalYear !== undefined ? { fiscalYear: stored.fiscalYear } : {}),
      ...(stored.earlier
        ? { earlier: stored.earlier.map(({ fiscalYear }) => ({ fiscalYear, approvals: 0 })) }
        : {}),
    },
    { [map.source]: sponsorFileDate(map) },
  );
  if (!newer) return undefined;
  const year = (fiscalYear?: number) => (fiscalYear === undefined ? '' : `FY${fiscalYear}, `);
  return `${map.source}: the stored file (${year(stored.fiscalYear)}as of ${stored.asOf}) is newer than this one (${year(map.fiscalYear)}as of ${map.asOf}), or has more years; give a later --as-of`;
}
