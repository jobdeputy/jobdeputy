/**
 * #557: writes the fixed list of US IT employers, `data/us-employers/us-it-employers.tsv`, from the
 * public USCIS file and the counts `lca-counts.ts` made.
 *
 *   pnpm --filter @jobdeputy/catalog coverage:employers <h1b_datahubexport-2023.csv> <lca-counts.tsv>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  buildUscisMap,
  indexSponsors,
  matchSponsor,
  readTable,
  type SponsorMap,
} from '../src/sponsors.js';
import { pickEmployers, readTsv } from './coverage.js';

const DATA = new URL('../data/us-employers/', import.meta.url);
const [uscisFile, countsFile] = process.argv.slice(2);
if (!uscisFile || !countsFile) throw new Error('Give the USCIS file and the LCA counts');

const uscisText = readFileSync(uscisFile, 'utf8');
const uscis = buildUscisMap(uscisText, '2026-12-11');
const filings: SponsorMap = { ...uscis, employers: {} };
const itFilings = new Map<string, number>();
for (const row of readTsv(readFileSync(countsFile, 'utf8'))) {
  const key = row.key as string;
  filings.employers[key] = { name: key, approvals: Number(row.filings) };
  itFilings.set(key, Number(row.it));
}
const index = indexSponsors(filings);
const names = new Map(
  readTsv(readFileSync(new URL('lca-names.tsv', DATA), 'utf8')).map((r) => [r.key, r.lca]),
);

// An employer's rows, one per state, city and industry: the industry named most often.
const [header = [], ...rows] = readTable(uscisText);
const nameAt = header.indexOf('Employer');
const industryAt = header.indexOf('NAICS');
const industries = new Map<string, Map<string, number>>();
for (const row of rows) {
  const name = row[nameAt]?.trim() ?? '';
  const counts = industries.get(name) ?? new Map<string, number>();
  const code = row[industryAt] ?? '';
  counts.set(code, (counts.get(code) ?? 0) + 1);
  industries.set(name, counts);
}

const listed = pickEmployers(
  uscis.employers,
  (key, name) => {
    const own = names.get(key) ?? key;
    const record = Object.hasOwn(filings.employers, own)
      ? filings.employers[own]
      : matchSponsor(index, name)?.record;
    return record && { filings: record.approvals ?? 0, it: itFilings.get(record.name) ?? 0 };
  },
  (name) => [...(industries.get(name) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0],
);
writeFileSync(
  new URL('us-it-employers.tsv', DATA),
  `key\tname\tapprovals\titShare\tbasis\n${listed
    .map((e) => [e.key, e.name, e.approvals, e.itShare, e.basis].join('\t'))
    .join('\n')}\n`,
);
const sum = (list: { approvals: number }[]) => list.reduce((n, e) => n + e.approvals, 0);
console.log(
  `${listed.length} employers, ${sum(listed)} of ${sum(Object.values(uscis.employers).map((e) => ({ approvals: e.approvals ?? 0 })))} petitions; ` +
    `${listed.filter((e) => e.basis === 'industry').length} by industry only`,
);
