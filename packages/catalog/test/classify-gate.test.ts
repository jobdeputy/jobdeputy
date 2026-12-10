import { describe, expect, it } from 'vitest';
import { createClassifier } from '../src/classify/classify.js';
import { isCountryPlace } from '../src/classify/packs/countries.js';
import { FIELD_PACKS } from '../src/classify/packs/index.js';
import { loadLabelledSet, measure, type Scored } from './labelled-set.js';

/**
 * #379: the IT pack's gate on the labelled set (`data/labelled/`; labelled by an AI model under a
 * written guide, not yet checked by a person: see its README). The full report:
 * `pnpm --filter @jobdeputy/catalog measure:labelled`.
 *
 * The targets (decision 0034, section 4) are 95% precision and 85% recall, to be confirmed by
 * the maintainer against the first measurement (2026-12-10): precision 99.0% (301/304), recall
 * 77.6% (301/388), after the two label corrections listed on the pull request (98.7% and 77.3%
 * before them). Precision is gated at its target. Recall is below its target, so it is gated
 * at a floor just under what was measured, to catch a regression; raise it as the pack
 * improves, up to 85%. Never lower a threshold or change a label to make this pass.
 *
 * Precision depends on how much of the set is IT (28.6% of its rows; a real feed has far less), so
 * the share of non-IT jobs called IT is gated too: 0.33% (3/915) measured, at most 1%.
 */
const PRECISION_TARGET = 0.95;
const NOT_CALLED_IT_MAX = 0.01;
const RECALL_FLOOR = 0.77;
const RECALL_TARGET = 0.85;

const classify = createClassifier({ packs: FIELD_PACKS, isPlace: isCountryPlace });
const rows: Scored[] = loadLabelledSet().map((row) => {
  const got = classify({ title: row.title });
  return { ...row, got: { field: got.field, ...(got.family ? { family: got.family } : {}) } };
});

describe('the IT pack on the labelled set (#379)', () => {
  it('has at least 1,000 rows, 200 of each country, and IT rows to measure', () => {
    expect(rows.length).toBeGreaterThanOrEqual(1000);
    for (const country of ['US', 'GB', 'IN'] as const) {
      expect(rows.filter((row) => row.country === country).length, country).toBeGreaterThanOrEqual(
        200,
      );
    }
    expect(rows.filter((row) => row.label === 'it').length).toBeGreaterThanOrEqual(300);
    expect(new Set(rows.map((row) => row.title.toLowerCase())).size).toBeGreaterThan(1000);
  });

  it(`calls a job IT only when it is: precision at least ${PRECISION_TARGET * 100}%`, () => {
    const { precision } = measure(rows);
    const wrong = rows.filter((row) => row.label === 'not' && row.got.field === 'it');
    expect(
      precision.value,
      `precision ${precision.hits}/${precision.of}; called IT, labelled not: ${wrong.map((row) => row.title).join('; ')}`,
    ).toBeGreaterThanOrEqual(PRECISION_TARGET);
  });

  it(`calls at most ${NOT_CALLED_IT_MAX * 100}% of the jobs that are not IT IT`, () => {
    const { notCalledIt } = measure(rows);
    expect(notCalledIt.value, `${notCalledIt.hits}/${notCalledIt.of}`).toBeLessThanOrEqual(
      NOT_CALLED_IT_MAX,
    );
  });

  it(`finds the IT jobs: recall at least ${RECALL_FLOOR * 100}% (the target is ${RECALL_TARGET * 100}%)`, () => {
    const { recall } = measure(rows);
    expect(recall.value, `recall ${recall.hits}/${recall.of}`).toBeGreaterThanOrEqual(RECALL_FLOOR);
  });
});
