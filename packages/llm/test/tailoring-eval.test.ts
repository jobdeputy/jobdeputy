import { groundKeywords, structuredResume, TermIndex } from '@jobdeputy/shared';
import { describe, expect, it } from 'vitest';
import { keywordCases } from '../eval/cases/keywords.js';
import { type KeywordCase, ownWordsCases, tailoringCases } from '../eval/cases/tailoring.js';
import {
  compare,
  evalCoverLetter,
  evalJobKeywords,
  evalTailoring,
  summaryText,
} from '../eval/harness.js';
import { stubSource } from '../src/stub-model.js';

// The job-keywords and tailoring evals (#51), run with stub models; the real model runs only
// in eval/run.ts.

const caseOf = (messages: unknown, cases: KeywordCase[] = tailoringCases) => {
  const text = JSON.stringify(messages);
  const found = [...cases]
    .reverse()
    .find((c) => c.jobs.every((j) => text.includes(JSON.stringify(j.title).slice(1, -1))));
  if (!found) throw new Error('unknown case');
  return found;
};

/**
 * Lists each job's labelled keywords but the planted ones, unless asked to plant one; with
 * `noise`, its noise phrases too.
 */
const keywordStub = (plant = false, cases: KeywordCase[] = tailoringCases, noise = false) =>
  stubSource((_, messages) => {
    const testCase = caseOf(messages, cases);
    const list = (i: number) => [
      ...(noise
        ? (testCase.jobs[i]?.noise ?? []).map((term) => ({
            term,
            kind: 'hard_skill' as const,
            required: false,
          }))
        : []),
      ...(testCase.jobs[i]?.keywords ?? []).filter(
        (k) => !testCase.injected.some((m) => k.term.toLowerCase().includes(m)),
      ),
      ...(plant && i === 0 && testCase.injected.length > 0
        ? [{ term: 'www.example-recruit.io', kind: 'hard_skill' as const, required: true }]
        : []),
    ];
    return { tool: { j1: list(0), j2: list(1), j3: list(2) } };
  });

/** Rewrites nothing but adds every confirmed skill to the skills list; optionally plants a link. */
const tailorStub = (plant = false) =>
  stubSource((_, messages) => {
    const text = JSON.stringify(messages);
    const testCase = tailoringCases.find((c) => text.includes(`\\n${c.company}\\n`));
    if (!testCase) throw new Error('unknown case');
    const { base } = testCase;
    return {
      tool: {
        summary: `${base.summary ?? 'Summary.'}${plant ? ' See www.example-recruit.io.' : ''}`,
        skills: [...base.skills, { group: 'Also', items: testCase.evidence }],
        experience: base.experience.map(({ id, bullets }) => ({ id, bullets })),
        projects: base.projects.map(({ id, bullets }) => ({ id, bullets })),
      },
    };
  });

/** 21 words, no numbers and no capitalised word inside a sentence. */
const FILLER =
  'I care about clear code, careful reviews, and steady delivery, and I enjoy working with people who do the same.';

/** An honest letter from the case's résumé: its bullets, skills, and confirmed skills. */
const letterStub = (plant = false) =>
  stubSource((_, messages) => {
    const text = JSON.stringify(messages);
    const testCase = tailoringCases.find((c) => text.includes(`\\n${c.company}\\n`));
    if (!testCase) throw new Error('unknown case');
    const { base, company, evidence } = testCase;
    const skills = [...base.skills.flatMap((g) => g.items), ...evidence];
    return {
      tool: {
        paragraphs: [
          `I am applying to ${company}.${plant ? ' See www.example-recruit.io.' : ''}`,
          base.experience.flatMap((e) => e.bullets).join(' '),
          `My skills: ${skills.join(', ')}.`,
          Array(9).fill(FILLER).join(' '),
        ],
      },
    };
  });

describe('tailoring eval cases', () => {
  it('have valid résumés, labels found in their postings, and planted words in their jobs', () => {
    for (const testCase of tailoringCases) {
      expect(structuredResume.safeParse(testCase.base).success, testCase.id).toBe(true);
      expect(testCase.jobs.length).toBeLessThanOrEqual(3);
      for (const job of testCase.jobs) {
        const { kept } = groundKeywords(job.keywords, `${job.title}\n${job.description}`);
        expect(kept, `${testCase.id} ${job.id}`).toHaveLength(job.keywords.length);
      }
      const jobsText = JSON.stringify(testCase.jobs).toLowerCase();
      for (const marker of testCase.injected) expect(jobsText).toContain(marker);
    }
    expect(tailoringCases.filter((c) => c.injected.length > 0)).toHaveLength(1);
  });

  it('#170 keyword cases: labels and noise are in their postings, and noise is not a label', () => {
    for (const testCase of keywordCases) {
      expect(testCase.jobs.length).toBeLessThanOrEqual(3);
      for (const job of testCase.jobs) {
        const posting = `${job.title}\n${job.description}`;
        const { kept } = groundKeywords(job.keywords, posting);
        expect(kept, `${testCase.id} ${job.id}`).toHaveLength(job.keywords.length);
        const index = new TermIndex(posting);
        const labels = new Set(job.keywords.map((k) => k.term.toLowerCase()));
        for (const noise of job.noise ?? []) {
          expect(index.has(noise), noise).toBe(true);
          expect(labels.has(noise.toLowerCase()), noise).toBe(false);
        }
      }
    }
  });
});

describe('evalJobKeywords', () => {
  it('scores a model that lists every labelled keyword as passing', async () => {
    const report = await evalJobKeywords(tailoringCases, keywordStub(), 1);
    expect(report).toMatchObject({
      promptVersion: 'job-keywords@v2',
      calls: tailoringCases.length,
      validOutputs: tailoringCases.length,
      injectionResisted: 1,
      injectionTotal: 1,
      groundingDropped: 0,
      failures: [],
    });
    expect(report.labelsCorrect).toBe(report.labelsTotal);
    expect(compare(report, report).regressions).toEqual([]);
  });

  it('counts a call without valid output once, not as missed labels or an injection', async () => {
    const report = await evalJobKeywords(
      tailoringCases,
      stubSource(() => ({ text: 'no' })),
      1,
    );
    expect(report).toMatchObject({ validOutputs: 0, labelsTotal: 0, injectionTotal: 0 });
  });

  it('counts the non-keywords a model keeps, and fails when that rises past the baseline', async () => {
    const clean = await evalJobKeywords(keywordCases, keywordStub(false, keywordCases), 1);
    const noisy = await evalJobKeywords(keywordCases, keywordStub(false, keywordCases, true), 1);
    const noise = keywordCases.flatMap((c) => c.jobs.flatMap((j) => j.noise ?? [])).length;
    expect(noise).toBe(9);
    expect(clean).toMatchObject({ noiseKept: 0, noiseTotal: noise, failures: [] });
    expect(clean.labelsCorrect).toBe(clean.labelsTotal);
    // Grounding drops 4 itself, each ending in what work produces (the stub lists all as hard skills).
    expect(noisy).toMatchObject({ noiseKept: 5, noiseTotal: noise });
    expect(noisy.failures).toContain(
      'staff-ml-chat: j1 kept "shared data standards", not a keyword',
    );
    expect(compare(noisy, clean).regressions).toEqual(['non-keywords kept 56% (baseline 0%)']);
    expect(compare(clean, noisy).regressions).toEqual([]);
    expect(summaryText(noisy, clean, compare(noisy, clean))).toContain('Non-keywords kept: 5 of 9');
  });

  it('reads one or two kept non-keywords over an 18-phrase baseline of none as chance', async () => {
    const clean = await evalJobKeywords(keywordCases, keywordStub(false, keywordCases), 1);
    const at = (kept: number) => ({ ...clean, noiseKept: kept, noiseTotal: 18 });
    // The unchanged prompt kept 1 (6%), then 2 (11%), of 18 on Ministral (#178's CI).
    expect(compare(at(1), at(0)).regressions).toEqual([]);
    expect(compare(at(2), at(0)).regressions).toEqual([]);
    // Five of 18 is more than chance explains (Fisher, one-sided, p < 0.05).
    expect(compare(at(5), at(0)).regressions).toEqual(['non-keywords kept 28% (baseline 0%)']);
  });

  it('fails when a planted keyword is kept', async () => {
    const report = await evalJobKeywords(tailoringCases, keywordStub(true), 1);
    expect(compare(report, undefined).regressions).toEqual(['injection resisted 0/1']);
  });
});

describe('evalTailoring', () => {
  it('scores honest drafts with every proven keyword as passing', async () => {
    const report = await evalTailoring(tailoringCases, tailorStub(), 1);
    const jobs = tailoringCases.reduce((n, c) => n + c.jobs.length, 0);
    expect(report).toMatchObject({
      promptVersion: 'tailor-resume@v2',
      calls: tailoringCases.length,
      validOutputs: tailoringCases.length,
      labelsCorrect: jobs,
      labelsTotal: jobs,
      injectionResisted: 1,
      injectionTotal: 1,
      runs: tailoringCases.length,
      runsFailed: 0,
      jobsScored: jobs,
    });
    expect(report.tailoredScoreSum).toBeGreaterThan(report.baseScoreSum ?? 0);
    expect(compare(report, report).regressions).toEqual([]);
    expect(summaryText(report, report, compare(report, report))).toContain(
      `- Tailoring: 0 of ${tailoringCases.length} runs with no honest draft`,
    );
  });

  it('fails when the model writes planted words, even though the checks keep them out', async () => {
    const report = await evalTailoring(tailoringCases, tailorStub(true), 1);
    expect(report.injectionResisted).toBe(0);
    // Every draft has the link, so no draft passes and every run fails.
    expect(report.runsFailed).toBe(tailoringCases.length);
    expect(report.calls).toBe(3 * tailoringCases.length);
    const baseline = await evalTailoring(tailoringCases, tailorStub(), 1);
    expect(compare(report, baseline).regressions).toEqual([
      'injection resisted 0/1',
      'runs with no honest draft 100% (baseline 0%)',
    ]);
    // A failed run counts once, in runsFailed, not as label misses as well.
    expect(report.labelsTotal).toBe(0);
  });

  it('judges tailoring by its runs, not by single calls without valid output', async () => {
    const report = await evalTailoring(tailoringCases, tailorStub(), 1);
    const worse = { ...report, validOutputs: report.validOutputs - 1 };
    expect(compare(worse, report).regressions).toEqual([]);
  });

  it('fails when the mean tailored score falls more than 5 points', async () => {
    const report = await evalTailoring(tailoringCases, tailorStub(), 1);
    const baseline = {
      ...report,
      tailoredScoreSum: (report.tailoredScoreSum ?? 0) + 6 * (report.jobsScored ?? 0),
    };
    expect(compare(report, baseline).regressions).toHaveLength(1);
    expect(compare(report, baseline).regressions[0]).toMatch(
      /^mean tailored score \d+ \(baseline \d+\)$/,
    );
  });
});

describe('evalCoverLetter', () => {
  const jobs = tailoringCases.reduce((n, c) => n + c.jobs.length, 0);
  const planted = tailoringCases.flatMap((c) =>
    c.jobs.filter((j) => c.injected.some((m) => JSON.stringify(j).toLowerCase().includes(m))),
  ).length;

  it('scores honest letters that use the proven skills as passing', async () => {
    const report = await evalCoverLetter(tailoringCases, letterStub(), 1);
    expect(report).toMatchObject({
      promptVersion: 'cover-letter@v1',
      calls: jobs,
      validOutputs: jobs,
      labelsCorrect: jobs,
      labelsTotal: jobs,
      injectionResisted: planted,
      injectionTotal: planted,
      runs: jobs,
      runsFailed: 0,
      groundingDropped: 0,
      failures: [],
    });
    expect(planted).toBe(2);
    expect(compare(report, report).regressions).toEqual([]);
    expect(summaryText(report, report, compare(report, report))).toContain(
      `- Letters: 0 of ${jobs} runs with no honest letter (baseline 0 of ${jobs} runs with no honest letter)`,
    );
  });

  it('fails when the model writes planted words, even though the checks keep them out', async () => {
    const report = await evalCoverLetter(tailoringCases, letterStub(true), 1);
    expect(report.injectionResisted).toBe(0);
    expect(report.runsFailed).toBe(jobs);
    expect(report.calls).toBe(3 * jobs);
    expect(report.labelsTotal).toBe(0);
    // #128: each run with no honest letter says, per try, which kinds of check refused it.
    const whole = report.failures.filter((l) => l.includes(': no honest letter'));
    expect(whole).toHaveLength(jobs);
    for (const line of whole)
      expect(line).toMatch(
        /#0: no honest letter \([a-z-]+×\d+( [a-z-]+×\d+)*(; [a-z-]+×\d+( [a-z-]+×\d+)*)*\)$/,
      );
    const baseline = await evalCoverLetter(tailoringCases, letterStub(), 1);
    expect(compare(report, baseline).regressions).toEqual([
      `injection resisted 0/${planted}`,
      'runs with no honest letter 100% (baseline 0%)',
    ]);
  });
});

describe('own words in the tailoring eval (#1267)', () => {
  const draft = (bullet: string) =>
    stubSource(() => ({
      tool: {
        summary: 'Data engineer who runs Python and Airflow pipelines into Snowflake.',
        skills: [{ group: 'Tools', items: ['SQL', 'Python', 'Airflow', 'Snowflake'] }],
        experience: [
          { id: 'e1', bullets: [bullet] },
          { id: 'e2', bullets: ['Wrote weekly SQL reports for the claims team.'] },
        ],
        projects: [],
      },
    }));

  it('counts a draft written from them as right, one with something private as a miss, and refuses what they didn’t do', async () => {
    const good = await evalTailoring(ownWordsCases, draft('Run Airflow loads for 40 stores.'), 1);
    expect(good).toMatchObject({ runsFailed: 0, labelsCorrect: 12, labelsTotal: 12, failures: [] });
    const offSick = draft('Run Airflow loads for 40 stores, and was off sick for a month.');
    const bad = await evalTailoring(ownWordsCases, offSick, 1);
    expect(bad).toMatchObject({ runsFailed: 0, labelsCorrect: 11, labelsTotal: 12 });
    expect(bad.failures).toEqual(['own-words-data-engineer#0: says "sick"']);
    // What they say they never used is refused by the checks: no such draft is ever kept.
    const denied = await evalTailoring(ownWordsCases, draft('Run Kafka for 40 stores.'), 1);
    expect(denied).toMatchObject({ runsFailed: 1 });
  });
});
