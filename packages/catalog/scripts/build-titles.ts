/**
 * #376: writes the classifier's title table (`src/classify/titles.generated.json`) from the
 * trimmed lists in `data/titles/`. Run after a list or a rule of `words.ts` changes:
 *
 *   pnpm --filter @jobdeputy/catalog build:titles
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTitleTable } from '../src/classify/build-table.js';
import { TITLE_RELEASE } from '../src/classify/release.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const list = (name: string) => readFileSync(join(root, 'data', 'titles', name), 'utf8');

const table = buildTitleTable(
  { onet: list('onet.tsv'), ukSoc: list('uk-soc.tsv'), esco: list('esco.tsv') },
  TITLE_RELEASE,
);
const out = join(root, 'src', 'classify', 'titles.generated.json');
writeFileSync(out, `${JSON.stringify(table)}\n`);
const titles = table.titles.split('\n').length;
console.log(
  `${titles} titles, ${table.joins.split('\n').length} joins, ${readFileSync(out).length} bytes`,
);
