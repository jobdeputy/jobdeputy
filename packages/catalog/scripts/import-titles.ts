/**
 * #376: trims the three open title lists to what the classifier's table is built from: a code,
 * a kind and a title per line, in `data/titles/`. Run by a maintainer when a list has a new
 * release (see `data/titles/README.md` for where each file comes from and its licence):
 *
 *   pnpm --filter @jobdeputy/catalog import:titles onet <job_titles.csv> <occupation_data.csv> <sample_of_reported_titles.csv>
 *   pnpm --filter @jobdeputy/catalog import:titles uk-soc <the coding index .csv>
 *   pnpm --filter @jobdeputy/catalog import:titles esco [occupations.jsonl]
 *
 * Then `pnpm --filter @jobdeputy/catalog build:titles`. Nothing here runs in CI or in a Lambda.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type EscoOccupation,
  escoRows,
  onetRows,
  type Row,
  titleLines,
  ukSocRows,
} from './title-rows.js';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'titles');

function write(name: string, rows: Row[]): void {
  const lines = titleLines(rows);
  writeFileSync(join(OUT, name), `${lines.join('\n')}\n`);
  console.log(`${name}: ${lines.length} lines`);
}

const ESCO_API = 'https://ec.europa.eu/esco/api/resource/occupation';
const ESCO_VERSION = 'v1.2.0';

/** Every occupation of the ESCO release, in English, from ESCO's public API (about 75 calls). */
async function escoFromApi(): Promise<EscoOccupation[]> {
  const out: EscoOccupation[] = [];
  const limit = 50;
  for (let page = 0, total = Number.POSITIVE_INFINITY; page * limit < total; page++) {
    const url = new URL(ESCO_API);
    url.searchParams.set('isInScheme', 'http://data.europa.eu/esco/concept-scheme/occupations');
    url.searchParams.set('language', 'en');
    url.searchParams.set('selectedVersion', ESCO_VERSION);
    url.searchParams.set('limit', String(limit));
    // The API's offset counts pages.
    url.searchParams.set('offset', String(page));
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error(`ESCO answered ${response.status} for page ${page}`);
    const body = (await response.json()) as {
      total: number;
      _embedded?: Record<
        string,
        {
          code?: string;
          preferredLabel?: Record<string, string>;
          alternativeLabel?: Record<string, string[]>;
        }
      >;
    };
    total = body.total;
    const found = Object.entries(body._embedded ?? {});
    if (found.length === 0) break;
    for (const [uri, o] of found) {
      out.push({
        uri,
        code: o.code ?? null,
        pref: o.preferredLabel?.en ?? null,
        alt: o.alternativeLabel?.en ?? [],
      });
    }
    console.log(`ESCO: ${out.length} of ${total}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return out;
}

const [source, ...files] = process.argv.slice(2);
const text = (file: string | undefined) => readFileSync(file as string, 'utf8');
if (source === 'onet' && files.length === 3) {
  write('onet.tsv', onetRows(text(files[0]), text(files[1]), text(files[2])));
} else if (source === 'uk-soc' && files.length === 1) {
  // The file is Windows-1252 ("Chef’s assistant").
  const index = new TextDecoder('windows-1252').decode(readFileSync(files[0] as string));
  write('uk-soc.tsv', ukSocRows(index));
} else if (source === 'esco' && files.length <= 1) {
  const occupations =
    files[0] === undefined
      ? await escoFromApi()
      : text(files[0])
          .split('\n')
          .filter((line) => line !== '')
          .map((line) => JSON.parse(line) as EscoOccupation);
  write('esco.tsv', escoRows(occupations));
} else {
  console.error(
    'Usage: import-titles onet <job titles> <occupations> <reported> | uk-soc <csv> | esco [jsonl]',
  );
  process.exit(1);
}
