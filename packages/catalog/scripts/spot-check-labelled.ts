/**
 * #379: a person's spot-check of the labelled set's labels (see `data/labelled/README.md`).
 *
 *   pnpm --filter @jobdeputy/catalog spot-check:labelled sample <file.tsv>
 *     writes 200 rows chosen with seed 379, titles only, with empty `label` and `family`
 *     columns to fill in under LABELLING.md (it with a family, not, or unsure)
 *   pnpm --filter @jobdeputy/catalog spot-check:labelled compare <file.tsv>
 *     prints how often the filled-in labels agree with `labels.tsv`, and every disagreement
 *
 * The file is written where you say, never into the repository's data folder.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadLabelledSet } from '../test/labelled-set.js';

const SEED = 379;
const SIZE = 200;

/** mulberry32: a small seeded generator, so the same 200 rows come out on every machine. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rows = loadLabelledSet();
const [mode, file] = process.argv.slice(2);
if ((mode !== 'sample' && mode !== 'compare') || !file) {
  console.error('Usage: spot-check-labelled sample|compare <file.tsv>');
  process.exit(1);
}

if (mode === 'sample') {
  const next = random(SEED);
  const order = [...rows];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j] as (typeof order)[number], order[i] as (typeof order)[number]];
  }
  const sample = order.slice(0, SIZE).sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(
    file,
    `id\ttitle\tlabel\tfamily\n${sample.map((row) => `${row.id}\t${row.title}\t\t`).join('\n')}\n`,
  );
  console.log(`${sample.length} rows (seed ${SEED}) written to ${file}: fill in label and family.`);
} else {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const [, ...lines] = readFileSync(file, 'utf8').split('\n');
  let labelSame = 0;
  let familySame = 0;
  let bothIt = 0;
  let checked = 0;
  const differ: string[] = [];
  for (const line of lines.filter((one) => one.trim() !== '')) {
    const [id = '', , label = '', family = ''] = line.split('\t');
    const row = byId.get(id);
    if (!row) throw new Error(`${id} is not in the set`);
    if (!['it', 'not', 'unsure'].includes(label.trim())) throw new Error(`${id}: label "${label}"`);
    checked++;
    if (label.trim() === row.label) labelSame++;
    else differ.push(`${id} ${row.title}: set ${row.label}, person ${label.trim()}`);
    if (label.trim() === 'it' && row.label === 'it') {
      bothIt++;
      if (family.trim() === row.family) familySame++;
      else differ.push(`${id} ${row.title}: family set ${row.family}, person ${family.trim()}`);
    }
  }
  console.log(
    `Labels agree on ${labelSame} of ${checked}; families on ${familySame} of ${bothIt} both IT.`,
  );
  for (const one of differ) console.log(`- ${one}`);
}
