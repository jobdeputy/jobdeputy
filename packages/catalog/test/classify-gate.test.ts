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
 * The targets (decision 0034, section 4): 95% precision, at most 1% of non-IT jobs called IT
 * and 85% recall, confirmed by the maintainer on #379 (2026-12-11). The first measurement
 * (2026-12-10) gave precision 99.0% (301/304) and recall 77.6% (301/388). After the
 * maintainer's two rulings (https://github.com/jobdeputy/jobdeputy/issues/379#issuecomment-7636638957) (engineering managers and team leads are IT; product managers of a
 * financial product are `unsure`), precision was 99.7% (327/328) and recall 84.3% (327/388).
 * After #515 (rules for IT titles dev's boards left), precision is 99.7% (328/329) and recall
 * 84.5% (328/388); after #379's scope ruling (solutions architects and professional-services
 * engineers are software, and the bare solutions architect r0420 relabelled `it` by it), 99.7%
 * (330/331) and 84.8% (330/389); with architects of a named technology (2026-12-22), 99.7%
 * (332/333) and 85.3% (332/389), so recall meets its target and is gated at it. Since #398 the
 * US, the UK and India each pass the same gate on their own rows. Never lower a
 * threshold or change a label to make this pass.
 *
 * Precision depends on how much of the set is IT (28.6% of its rows; a real feed has far less), so
 * the share of non-IT jobs called IT is gated too: 0.11% (1/911) measured, at most 1%.
 */
const PRECISION_TARGET = 0.95;
const NOT_CALLED_IT_MAX = 0.01;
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

  it(`finds the IT jobs: recall at least ${RECALL_TARGET * 100}%`, () => {
    const { recall } = measure(rows);
    expect(recall.value, `recall ${recall.hits}/${recall.of}`).toBeGreaterThanOrEqual(
      RECALL_TARGET,
    );
  });

  // #398: a country's jobs are published only as good as the whole set's.
  it.each(['US', 'GB', 'IN'] as const)(
    'passes the same gate on the rows of %s alone',
    (country) => {
      const { precision, recall, notCalledIt } = measure(
        rows.filter((row) => row.country === country),
      );
      expect(precision.value, `precision ${precision.hits}/${precision.of}`).toBeGreaterThanOrEqual(
        PRECISION_TARGET,
      );
      expect(recall.value, `recall ${recall.hits}/${recall.of}`).toBeGreaterThanOrEqual(
        RECALL_TARGET,
      );
      expect(notCalledIt.value, `${notCalledIt.hits}/${notCalledIt.of}`).toBeLessThanOrEqual(
        NOT_CALLED_IT_MAX,
      );
    },
  );
});
