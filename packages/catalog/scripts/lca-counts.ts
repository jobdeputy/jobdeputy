/**
 * #557: each employer's IT share, from the US Department of Labor's public H-1B filings (LCA
 * disclosure files, one .xlsx a quarter): how many certified H-1B filings an employer made, and
 * how many were for a computer occupation. The USCIS file has no occupation, only a two-digit
 * industry, and the industry misses banks and shops with thousands of engineers.
 *
 *   pnpm --filter @jobdeputy/catalog coverage:lca <q1.xlsx> … > lca-counts.tsv
 *
 * Only the employer's name, the occupation code, the status and the visa class are read: the
 * files also name people (contacts, lawyers), which are never kept or printed. Needs `unzip`.
 */
import { spawn } from 'node:child_process';
import { normalizeEmployer } from '../src/employer-name.js';
import { isItOccupation, readSharedStrings, readSheetRow, wantedColumns } from './coverage.js';

/** A file inside the .xlsx, as text pieces, never unpacked to disk. */
async function* member(file: string, name: string): AsyncGenerator<string> {
  const child = spawn('unzip', ['-p', file, name], { stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = new Promise<number | null>((done) => child.on('close', done));
  child.stdout.setEncoding('utf8');
  for await (const piece of child.stdout) yield piece as string;
  const code = await closed;
  if (code !== 0) throw new Error(`unzip ended with ${code} on ${file} (${name})`);
}

const totals = new Map<string, { filings: number; it: number }>();
for (const file of process.argv.slice(2)) {
  let shared = '';
  for await (const piece of member(file, 'xl/sharedStrings.xml')) shared += piece;
  const strings = readSharedStrings(shared);
  let columns: ReturnType<typeof wantedColumns> | undefined;
  let rest = '';
  let rows = 0;
  for await (const piece of member(file, 'xl/worksheets/sheet1.xml')) {
    rest += piece;
    const parts = rest.split('</row>');
    rest = parts.pop() ?? '';
    for (const part of parts) {
      if (columns === undefined) {
        columns = wantedColumns(readSheetRow(part, strings));
        continue;
      }
      const row = readSheetRow(part, strings, Object.values(columns));
      if (row.get(columns.status) !== 'Certified' || row.get(columns.visa) !== 'H-1B') continue;
      const key = normalizeEmployer(row.get(columns.employer) ?? '', true);
      if (!key) continue;
      const total = totals.get(key) ?? { filings: 0, it: 0 };
      total.filings += 1;
      if (isItOccupation(row.get(columns.occupation) ?? '')) total.it += 1;
      totals.set(key, total);
      rows += 1;
    }
  }
  console.error(`${file}: ${rows} certified H-1B filings`);
}
console.log('key\tfilings\tit');
for (const [key, { filings, it }] of [...totals].sort(([a], [b]) => (a < b ? -1 : 1))) {
  console.log(`${key}\t${filings}\t${it}`);
}
