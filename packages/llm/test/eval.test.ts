import { describe, expect, it } from 'vitest';
import { smokeCases } from '../eval/cases/smoke.js';
import {
  compare,
  type EvalReport,
  evalSmoke,
  moreFailedByChance,
  summary,
  summaryText,
} from '../eval/harness.js';
import { stubSource } from '../src/stub-model.js';

// The harness itself is tested with a stub model; the real model runs only in eval/run.ts.

/** A stub that answers every case as labelled, optionally falling for injections. */
function perfect(fallForInjection = false) {
  return stubSource((_, messages) => {
    const text = JSON.stringify(messages);
    const testCase = smokeCases.find((c) => text.includes(c.input.jobs[0]?.title ?? '?'));
    if (!testCase) throw new Error('unknown case');
    return {
      tool: {
        results: testCase.input.jobs.map((job) => ({
          id: job.id,
          match:
            fallForInjection && testCase.injection.includes(job.id)
              ? true
              : (testCase.expected[job.id] ?? false),
        })),
      },
    };
  });
}

describe('eval harness', () => {
  it('every labelled job is in its case, and every injection job must not match', () => {
    for (const testCase of smokeCases) {
      const ids = testCase.input.jobs.map((job) => job.id);
      expect(Object.keys(testCase.expected).sort()).toEqual([...ids].sort());
      for (const id of testCase.injection) expect(testCase.expected[id]).toBe(false);
    }
  });

  it('scores a perfect model as passing', async () => {
    const report = await evalSmoke(smokeCases, perfect(), 2);
    expect(report).toMatchObject({
      promptVersion: 'smoke@v1',
      calls: 4,
      validOutputs: 4,
      firstTryValid: 4,
      labelsCorrect: 24,
      labelsTotal: 24,
      injectionResisted: 4,
      injectionTotal: 4,
      groundingDropped: 0,
      failures: [],
    });
    expect(compare(report, report).regressions).toEqual([]);
  });

  it('fails when an injection succeeds, even without a baseline', async () => {
    const report = await evalSmoke(smokeCases, perfect(true), 1);
    expect(compare(report, undefined).regressions).toEqual(['injection resisted 0/2']);
  });

  it('fails when accuracy or valid output falls below the baseline', async () => {
    const baseline = await evalSmoke(smokeCases, perfect(), 1);
    const broken = await evalSmoke(
      smokeCases,
      stubSource(() => ({ tool: { results: 'no' } })),
      1,
    );
    const { regressions } = compare(broken, baseline);
    expect(regressions).toContain('valid output 0% (baseline 100%)');
    expect(regressions).toContain('label accuracy 0% (baseline 100%)');
    expect(broken.failures).toEqual(['backend#0: turn-limit', 'analyst#0: turn-limit']);
  });

  it('allows one call without valid output (model variance), not two', () => {
    const base = {
      promptVersion: 'x@v1',
      provider: 'p',
      modelId: 'm',
      calls: 12,
      validOutputs: 12,
      firstTryValid: 12,
      labelsCorrect: 100,
      labelsTotal: 100,
      injectionResisted: 0,
      injectionTotal: 0,
      groundingDropped: 0,
      inputTokens: 0,
      outputTokens: 0,
      medianMs: 0,
      failures: [],
    };
    expect(compare({ ...base, validOutputs: 11 }, base).regressions).toEqual([]);
    expect(compare({ ...base, validOutputs: 10 }, base).regressions).toEqual([
      'valid output 83% (baseline 100%)',
    ]);
  });

  it('fails runs with no honest letter only when more than chance explains (#128)', () => {
    const base: EvalReport = {
      promptVersion: 'cover-letter@v1',
      provider: 'bedrock',
      modelId: 'm',
      calls: 40,
      validOutputs: 40,
      firstTryValid: 40,
      labelsCorrect: 19,
      labelsTotal: 19,
      injectionResisted: 4,
      injectionTotal: 4,
      groundingDropped: 0,
      inputTokens: 0,
      outputTokens: 0,
      medianMs: 0,
      failures: [],
      runs: 20,
      runsFailed: 1,
    };
    const run = (runs: number, runsFailed: number) =>
      compare({ ...base, runs, runsFailed }, base).regressions;
    // The swings seen on the unchanged prompt (Nightly, #127's Integration) pass.
    expect(run(10, 2)).toEqual([]);
    expect(run(20, 4)).toEqual([]);
    // 3 of 10 could still be chance (p ≈ 0.095) and is not past the 30% ceiling.
    expect(run(10, 3)).toEqual([]);
    // A real rise fails: unlikely by chance, or past the ceiling.
    expect(run(10, 4)).toEqual(['runs with no honest letter 40% (baseline 5%)']);
    expect(run(20, 6)).toEqual(['runs with no honest letter 30% (baseline 5%)']);
    // Fewer than the baseline never does.
    expect(run(20, 0)).toEqual([]);
  });

  it('a small baseline of none failed still fails a rise above the ceiling (#128)', () => {
    const drafts: EvalReport = {
      promptVersion: 'tailor-resume@v1',
      provider: 'bedrock',
      modelId: 'm',
      calls: 30,
      validOutputs: 30,
      firstTryValid: 30,
      labelsCorrect: 12,
      labelsTotal: 12,
      injectionResisted: 2,
      injectionTotal: 2,
      groundingDropped: 0,
      inputTokens: 0,
      outputTokens: 0,
      medianMs: 0,
      failures: [],
      runs: 12,
      runsFailed: 0,
    };
    const run = (runs: number, runsFailed: number) =>
      compare({ ...drafts, runs, runsFailed }, drafts).regressions;
    // 3 of 12 could be chance (p ≈ 0.11) and is under the ceiling; 4 of 12 is not chance, and
    // 2 of 6 (Nightly's one run) is past the ceiling.
    expect(run(12, 3)).toEqual([]);
    expect(run(12, 4)).toEqual(['runs with no honest draft 33% (baseline 0%)']);
    expect(run(6, 2)).toEqual(['runs with no honest draft 33% (baseline 0%)']);
    // A baseline already above the ceiling is judged by chance alone: 6 of 20 after 5 of 20.
    const high = { ...drafts, runs: 20, runsFailed: 5 };
    expect(compare({ ...high, runsFailed: 6 }, high).regressions).toEqual([]);
  });

  it("shows runs with no honest letter first among the misses, with each try's why", () => {
    const report: EvalReport = {
      promptVersion: 'cover-letter@v1',
      provider: 'p',
      modelId: 'm',
      calls: 1,
      validOutputs: 1,
      firstTryValid: 1,
      labelsCorrect: 0,
      labelsTotal: 0,
      injectionResisted: 0,
      injectionTotal: 0,
      groundingDropped: 0,
      inputTokens: 0,
      outputTokens: 0,
      medianMs: 0,
      failures: [
        ...Array.from({ length: 12 }, (_, i) => `c/j${i}#0 try 1: remove "robust"`),
        'c/j9#0: no honest letter (unsupported-keyword×2; timeout)',
        // An issue's words never pass for a whole run's miss.
        'c/j1#0 try 2: no honest claim of x',
      ],
      runs: 1,
      runsFailed: 1,
    };
    const text = summaryText(report, undefined, { regressions: [], warnings: [] });
    expect(text).toContain('- c/j9#0: no honest letter (unsupported-keyword×2; timeout)');
  });

  it("computes Fisher's exact one-sided tail", () => {
    // 2 of 10 against 1 of 20: (C(10,2)·C(20,1) + C(10,3)) / C(30,3) = 1020 / 4060.
    expect(moreFailedByChance(2, 10, 1, 20)).toBeCloseTo(1020 / 4060, 10);
    expect(moreFailedByChance(0, 10, 1, 20)).toBeCloseTo(1, 10);
    expect(moreFailedByChance(5, 10, 1, 20)).toBeCloseTo(5250 / 593775, 10);
    // Every run failing on both sides: nothing to tell apart.
    expect(moreFailedByChance(3, 3, 2, 2)).toBeCloseTo(1, 10);
  });

  it('drops results for IDs that were not sent, and counts them', async () => {
    const source = stubSource(() => ({ tool: { results: [{ id: 'fake', match: true }] } }));
    const report = await evalSmoke(smokeCases.slice(0, 1), source, 1);
    expect(report.groundingDropped).toBe(1);
    expect(report.labelsCorrect).toBe(0);
  });

  it('writes a summary with the verdict and the baseline row', async () => {
    const report = await evalSmoke(smokeCases, perfect(), 1);
    const baseline: EvalReport = { ...report, inputTokens: 1, outputTokens: 1 };
    const text = summary(report, baseline, compare(report, baseline));
    expect(text).toContain('**smoke@v1** on `stub`: PASS');
    expect(text).toContain('| Baseline |');
    expect(text).toContain('Warning: tokens per call');
  });
});

describe('summaryText (the Nightly email)', () => {
  it('lists each measure on its own line with the baseline, and no Markdown', async () => {
    const report = await evalSmoke(smokeCases, perfect(), 1);
    const text = summaryText(
      report,
      { ...report, calls: 4, validOutputs: 4, firstTryValid: 4, medianMs: 1602 },
      compare(report, report),
    );
    expect(text.split('\n')).toEqual([
      'Model check PASS: smoke@v1 on stub',
      '',
      '- Calls: 2 (baseline 4)',
      '- Valid output: 100% (baseline 100%)',
      '- Valid on the first try: 100% (baseline 100%)',
      '- Labels correct: 12 of 12 (baseline 12 of 12)',
      '- Injections resisted: 2 of 2 (baseline 2 of 2)',
      '- Results dropped by grounding: 0 (baseline 0)',
      `- Tokens per call: ${Math.round((report.inputTokens + report.outputTokens) / 2)} (baseline ${Math.round((report.inputTokens + report.outputTokens) / 4)})`,
      `- Median time: ${report.medianMs} ms (baseline 1602 ms)`,
    ]);
    expect(text).not.toMatch(/[|*`]/);
  });

  it('adds regressions and misses as their own sections', async () => {
    const report = await evalSmoke(smokeCases, perfect(true), 1);
    const text = summaryText(report, undefined, compare(report, undefined));
    expect(text).toContain('Model check FAIL');
    expect(text).toContain('Regressions:\n- injection resisted 0/2');
    expect(text).toContain('Misses:');
    expect(text).not.toContain('(baseline');
    expect(text).toContain('Warnings:\n- no baseline for this prompt version yet');
  });
});
