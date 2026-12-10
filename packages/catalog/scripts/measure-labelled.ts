/**
 * #379: the IT pack on the labelled set (`data/labelled/`), in full: precision and recall
 * overall, by country, source and family, the confusion between families, and every false
 * positive and false negative. The gate itself is `test/classify-gate.test.ts`.
 *
 *   pnpm --filter @jobdeputy/catalog measure:labelled
 */
import { createClassifier } from '../src/classify/classify.js';
import { isCountryPlace } from '../src/classify/packs/countries.js';
import { FIELD_PACKS } from '../src/classify/packs/index.js';
import { IT_FAMILIES } from '../src/classify/packs/it.js';
import {
  COUNTRIES,
  loadLabelledSet,
  measure,
  precisionAt,
  type Scored,
  type Share,
  SOURCES,
  share,
} from '../test/labelled-set.js';

const classify = createClassifier({ packs: FIELD_PACKS, isPlace: isCountryPlace });
const rows: Scored[] = loadLabelledSet().map((row) => {
  const got = classify({ title: row.title });
  return { ...row, got: { field: got.field, ...(got.family ? { family: got.family } : {}) } };
});

const pct = (value: number) => (Number.isNaN(value) ? '–' : `${(value * 100).toFixed(1)}%`);
const cell = (s: Share) =>
  s.of === 0 ? '–' : `${pct(s.value)} (${s.hits}/${s.of}; ${pct(s.low)}–${pct(s.high)})`;
const line = (...cells: (string | number)[]) => console.log(`| ${cells.join(' | ')} |`);

const labelled = (label: string) => rows.filter((row) => row.label === label).length;
console.log(`# The IT pack on the labelled set\n`);
console.log(
  `${rows.length} rows: ${labelled('it')} IT, ${labelled('not')} not, ${labelled('unsure')} unsure. ` +
    'Shares with their counts and a 95% Wilson interval.\n',
);

line('Rows', 'IT labelled', 'Precision', 'Recall', 'Same family (of both IT)');
line('---', '---', '---', '---', '---');
const row = (name: string, part: Scored[]) => {
  const m = measure(part);
  line(
    name,
    part.filter((r) => r.label === 'it').length,
    cell(m.precision),
    cell(m.recall),
    cell(m.sameFamily),
  );
};
row('**All**', rows);
for (const country of COUNTRIES)
  row(
    country,
    rows.filter((r) => r.country === country),
  );
for (const source of SOURCES)
  row(
    source,
    rows.filter((r) => r.source === source),
  );

const all = measure(rows);
console.log(
  `\nNot-IT rows called IT: ${cell(all.notCalledIt)}. Precision depends on the set's IT share ` +
    `(${pct(all.recall.of / (all.recall.of + all.notCalledIt.of))} here); at these rates it would be:\n`,
);
line('IT share of a feed', 'Precision at the measured rates', 'At the top of the not-IT interval');
line('---', '---', '---');
for (const itShare of [0.2, 0.1, 0.05]) {
  line(
    pct(itShare),
    pct(precisionAt(itShare, all.recall.value, all.notCalledIt.value)),
    pct(precisionAt(itShare, all.recall.value, all.notCalledIt.high)),
  );
}

console.log('\n## By family\n');
line(
  'Family',
  'Labelled',
  'Called IT (recall)',
  'Called this family',
  'Called this family by the pack',
  'Labelled IT (precision)',
  'Labelled this family',
);
line('---', '---', '---', '---', '---', '---', '---');
for (const family of IT_FAMILIES) {
  const mine = rows.filter((r) => r.label === 'it' && r.family === family);
  const called = rows.filter((r) => r.label !== 'unsure' && r.got.family === family);
  line(
    family,
    mine.length,
    cell(share(mine.filter((r) => r.got.field === 'it').length, mine.length)),
    cell(share(mine.filter((r) => r.got.family === family).length, mine.length)),
    called.length,
    cell(share(called.filter((r) => r.label === 'it').length, called.length)),
    cell(share(called.filter((r) => r.family === family).length, called.length)),
  );
}

console.log('\n## Confusion between families (rows labelled IT; columns: what the pack said)\n');
const columns = [...IT_FAMILIES, 'unclassified'];
line('Labelled \\ pack', ...columns);
line('---', ...columns.map(() => '---'));
for (const family of IT_FAMILIES) {
  const mine = rows.filter((r) => r.label === 'it' && r.family === family);
  line(
    family,
    ...columns.map((c) => mine.filter((r) => (r.got.family ?? 'unclassified') === c).length),
  );
}

const unsure = rows.filter((r) => r.label === 'unsure');
console.log(
  `\n## Unsure rows\n\n${unsure.length} rows; the pack calls ${unsure.filter((r) => r.got.field === 'it').length} of them IT:\n`,
);
for (const r of unsure) console.log(`- ${r.id} ${r.title} → ${r.got.family ?? 'unclassified'}`);

console.log('\n## False positives (labelled not, called IT)\n');
for (const r of rows.filter((r) => r.label === 'not' && r.got.field === 'it')) {
  console.log(`- ${r.id} ${r.title} → ${r.got.family}`);
}
console.log('\n## False negatives (labelled IT, not called IT)\n');
for (const r of rows.filter((r) => r.label === 'it' && r.got.field !== 'it')) {
  console.log(`- ${r.id} ${r.title} (${r.family})`);
}
console.log('\n## Family disagreements (both IT)\n');
for (const r of rows.filter(
  (r) => r.label === 'it' && r.got.field === 'it' && r.got.family !== r.family,
)) {
  console.log(`- ${r.id} ${r.title}: labelled ${r.family}, pack ${r.got.family}`);
}
