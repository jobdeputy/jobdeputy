/**
 * #557: how many US IT employers JobDeputy reads or can link to. Offline: it reads files only.
 *
 *   pnpm --filter @jobdeputy/catalog measure:coverage --uscis <h1b_datahubexport-2023.csv> \
 *     --lists <folder of the open list's CSVs> --checks <the import's results.jsonl> \
 *     --snapshots <folder with a copy of catalog/snapshots/v1/us/> [--sample 60] [--all] \
 *     [--workday-links]
 *
 * The employers, the hand-checked findings and the checked sample of code matches are in
 * `data/us-employers/` (its README says how each was made). `--sample N` prints N random code matches
 * to check by hand instead of the tables; `--all` prints every employer. `--workday-links` (#634) writes
 * `packages/shared/src/workday-employers.ts`, the Workday career sites everyone in the US is linked
 * to: the study's Workday employers as `workday-links.tsv` reviews them (run `pnpm format` after).
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { candidateOf, parseCsv } from '../src/board-list.js';
import { SPONSOR_ALIASES } from '../src/sponsor-aliases.js';
import { SPONSOR_BOARDS } from '../src/sponsor-boards.js';
import { buildUscisMap, indexSponsors, matchBoard } from '../src/sponsors.js';
import { type Share, share } from '../test/labelled-set.js';
import {
  ANSWERS,
  type Answer,
  type Assessed,
  actionFor,
  assess,
  built,
  checkFindings,
  type Finding,
  type ListedEmployer,
  type MatchedBoard,
  REACHES,
  type Reach,
  readTsv,
  sampleOf,
  type Tally,
  tallyBy,
  today,
  type WorkdayReview,
  workdayLinks,
} from './coverage.js';

const { values } = parseArgs({
  options: {
    uscis: { type: 'string' },
    lists: { type: 'string' },
    checks: { type: 'string' },
    snapshots: { type: 'string' },
    sample: { type: 'string' },
    all: { type: 'boolean' },
    'workday-links': { type: 'boolean' },
  },
});
const { uscis, lists, checks, snapshots } = values;
if (!uscis || !lists || !checks || !snapshots) {
  throw new Error('Give --uscis, --lists, --checks and --snapshots');
}
const data = (name: string) =>
  readTsv(readFileSync(new URL(`../data/us-employers/${name}`, import.meta.url), 'utf8'));

const employers = data('us-it-employers.tsv').map((row) => ({
  ...row,
  approvals: Number(row.approvals),
  itShare: Number(row.itShare),
})) as unknown as ListedEmployer[];
const findings = data('findings.tsv') as unknown as Finding[];
checkFindings(findings, new Set(employers.map((e) => e.key)));

// The boards the catalog publishes US jobs from.
const held = new Set<string>();
for (const file of readdirSync(snapshots, { recursive: true, encoding: 'utf8' })) {
  if (!file.endsWith('.jsonl.gz')) continue;
  for (const line of gunzipSync(readFileSync(join(snapshots, file)))
    .toString('utf8')
    .split('\n')) {
    const key = line && (JSON.parse(line) as { boardKey?: string }).boardKey;
    if (key) held.add(key);
  }
}

// What the import's check of each board said: a board with no jobs, or gone, is no match.
const checked = new Map<string, { verdict: string; name?: string }>();
for (const line of readFileSync(checks, 'utf8').split('\n')) {
  if (!line) continue;
  const row = JSON.parse(line) as { boardKey: string; check: { verdict: string; name?: string } };
  checked.set(row.boardKey, row.check);
}

const boardKeyOf = (url: string) => {
  const found = candidateOf(url);
  return typeof found === 'string' ? undefined : found.boardKey;
};

// The open list's boards, matched by name to the whole USCIS file (not only the list: a board
// must not be pushed onto a listed employer because its own is not listed).
const map = buildUscisMap(readFileSync(uscis, 'utf8'), '2026-12-11');
const keyOf = new Map(Object.entries(map.employers).map(([key, record]) => [record, key]));
const index = indexSponsors(map, SPONSOR_ALIASES, SPONSOR_BOARDS);
const matched = new Map<string, MatchedBoard[]>();
let boards = 0;
for (const file of readdirSync(lists).sort()) {
  if (!file.endsWith('.csv')) continue;
  const platform = file.slice(0, -'.csv'.length);
  const [header = [], ...rows] = parseCsv(readFileSync(join(lists, file), 'utf8'));
  const columns = header.map((name) => name.replace(/^\uFEFF/, '').trim());
  const nameAt = columns.indexOf('name');
  const urlAt = columns.indexOf('url');
  if (nameAt < 0 || urlAt < 0) continue;
  for (const row of rows) {
    const url = row[urlAt] ?? '';
    const boardKey = boardKeyOf(url);
    const check = boardKey === undefined ? undefined : checked.get(boardKey);
    if (check && check.verdict !== 'pass' && check.verdict !== 'not_now') continue;
    boards += 1;
    const inCatalog = boardKey !== undefined && held.has(boardKey);
    const seen = new Set<string>();
    for (const name of [check?.name, row[nameAt]]) {
      const match = name ? matchBoard(index, boardKey, name) : undefined;
      const key = match && keyOf.get(match.record);
      if (!name || !match || key === undefined || seen.has(key)) continue;
      seen.add(key);
      const list = matched.get(key) ?? [];
      list.push({ platform, url, name, how: match.how, inCatalog });
      matched.set(key, list);
    }
  }
}

const { rows, linked } = workdayLinks(
  assess(employers, findings, matched, (url) => {
    const key = boardKeyOf(url);
    return key !== undefined && held.has(key);
  }),
  data('workday-links.tsv') as unknown as WorkdayReview[],
);
if (values['workday-links']) {
  const file = new URL('../../shared/src/workday-employers.ts', import.meta.url);
  const head = readFileSync(file, 'utf8').split('= [')[0];
  writeFileSync(file, `${head}= ${JSON.stringify(linked, null, 2)};\n`);
  console.log(`${linked.length} Workday career sites written.`);
  process.exit(0);
}

const line = (...cells: (string | number)[]) => console.log(`| ${cells.join(' | ')} |`);
const head = (...cells: string[]) => {
  line(...cells);
  line(...cells.map(() => '---'));
};
const total: Tally = {
  employers: rows.length,
  approvals: rows.reduce((n, r) => n + r.approvals, 0),
  itApprovals: rows.reduce((n, r) => n + r.itApprovals, 0),
};
const NONE: Tally = { employers: 0, approvals: 0, itApprovals: 0 };
const pct = (n: number, of: number) => (of === 0 ? '–' : `${((100 * n) / of).toFixed(1)}%`);
const cells = (t: Tally = NONE) => [
  t.employers,
  pct(t.employers, total.employers),
  pct(t.approvals, total.approvals),
];
const ranged = (s: Share) =>
  `${s.hits} of ${s.of}: ${pct(s.hits, s.of)} (95% interval ${pct(s.low, 1)} to ${pct(s.high, 1)})`;

if (values.sample) {
  for (const r of sampleOf(
    rows.filter((r) => r.by === 'code'),
    Number(values.sample),
    557,
  )) {
    console.log(
      [r.keys[0], r.approvals, r.platform, r.match?.name, r.match?.how, r.url].join('\t'),
    );
  }
  process.exit(0);
}

console.log(
  `${rows.length} employers (${employers.length} names in the USCIS file), ${total.approvals} petitions; ` +
    `${boards} boards on the open list, ${held.size} publishing US jobs in the catalog.\n`,
);

console.log('## The five answers\n');
head(
  'Answer',
  'Today: employers',
  'share',
  'by petitions',
  'With what is built: employers',
  'share',
  'by petitions',
);
const nowBy = tallyBy(rows, (r) => today(r.reach));
const builtBy = tallyBy(rows, (r) => built(r.reach));
const answers = (answer: Answer) =>
  line(answer, ...cells(nowBy.get(answer)), ...cells(builtBy.get(answer)));
for (const answer of ANSWERS) answers(answer);

const covered = (name: string, part: readonly Assessed[]) => {
  const count = (list: readonly Assessed[]): Tally => ({
    employers: list.length,
    approvals: list.reduce((n, r) => n + r.approvals, 0),
    itApprovals: list.reduce((n, r) => n + r.itApprovals, 0),
  });
  const all = count(part);
  const isCovered = (answer: Answer) => answer === 'read' || answer === 'link';
  const now = count(part.filter((r) => isCovered(today(r.reach))));
  const then = count(part.filter((r) => isCovered(built(r.reach))));
  line(
    name,
    all.employers,
    pct(now.employers, all.employers),
    pct(now.approvals, all.approvals),
    pct(now.itApprovals, all.itApprovals),
    pct(then.employers, all.employers),
    pct(then.approvals, all.approvals),
    pct(then.itApprovals, all.itApprovals),
  );
};
console.log('\n## Read or linked\n');
head(
  'Employers',
  'Count',
  'Today',
  'by petitions',
  'by IT petitions',
  'With what is built',
  'by petitions',
  'by IT petitions',
);
covered('All', rows);
covered('The 100 largest', rows.slice(0, 100));
covered('The 250 largest', rows.slice(0, 250));
covered('The rest', rows.slice(250));
covered(
  'Known (all but unknown)',
  rows.filter((r) => r.reach !== 'unknown'),
);

console.log('\n## Who checked\n');
head('Checked by', 'Employers', 'share', 'by petitions');
const by = tallyBy(rows, (r) => r.by);
for (const who of ['hand', 'code', 'nobody'] as const) line(who, ...cells(by.get(who)));

console.log('\n## Ways in\n');
head('Way in', 'Employers', 'share', 'by petitions');
const reaches = tallyBy(rows, (r) => r.reach);
for (const reach of REACHES) line(reach, ...cells(reaches.get(reach)));

console.log('\n## By hiring platform\n');
head('Platform', 'Way in', 'Employers', 'share', 'by petitions', 'Checked by hand');
const handBy = tallyBy(
  rows.filter((r) => r.by === 'hand'),
  (r) => r.platform,
);
for (const [platform, t] of [...tallyBy(rows, (r) => r.platform)].sort(
  (a, b) => b[1].approvals - a[1].approvals,
)) {
  const ways = REACHES.filter((reach) =>
    rows.some((r) => r.platform === platform && r.reach === reach),
  );
  line(platform, ways.join(', '), ...cells(t), handBy.get(platform)?.employers ?? 0);
}

console.log('\n## What each action adds\n');
head('Action', 'Employers', 'Adds', 'by petitions');
const COVERED: readonly Reach[] = ['read', 'bridge'];
const left = rows.filter((r) => !COVERED.includes(r.reach));
for (const [action, t] of [...tallyBy(left, actionFor)].sort(
  (a, b) => b[1].approvals - a[1].approvals,
)) {
  line(action, ...cells(t));
}

console.log('\n## The 50 largest employers not covered today\n');
head('#', 'Employer', 'Petitions', 'Platform', 'Action', 'Adds (by petitions)', 'Checked by');
for (const [i, r] of left.slice(0, 50).entries()) {
  line(
    i + 1,
    r.employer,
    r.approvals,
    r.platform,
    actionFor(r),
    pct(r.approvals, total.approvals),
    r.by,
  );
}

const sample = data('match-sample.tsv');
const said = (...verdicts: string[]) =>
  sample.filter((r) => verdicts.includes(r.verdict ?? '')).length;
const settled = said('right', 'part', 'wrong');
console.log('\n## How often a code match is right\n');
console.log(`Checked by hand: ${sample.length}; not settled: ${sample.length - settled}`);
console.log(`The wrong employer: ${ranged(share(said('wrong'), settled))}`);
console.log(`Only a part or region of it: ${ranged(share(said('part'), settled))}`);
console.log(`Confirmed, of all checked: ${ranged(share(said('right', 'part'), sample.length))}`);

console.log('\n## The employers no board matched: a random sample checked by hand\n');
const tail = rows.filter((r) => r.why === 'sample');
for (const [reach, t] of tallyBy(tail, (r) => r.reach)) {
  console.log(`${reach}: ${ranged(share(t.employers, tail.length))}`);
}

if (values.all) {
  console.log('\n## Every employer\n');
  for (const r of rows) {
    console.log([r.employer, r.approvals, r.reach, r.platform, r.by, r.url].join('\t'));
  }
}
