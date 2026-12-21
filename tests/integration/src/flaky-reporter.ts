import { appendFileSync } from 'node:fs';
import type { Reporter, TestCase } from 'vitest/node';

/**
 * #622: in CI a failed integration test gets one more try (vitest.config.ts), except after a
 * wait that ran out: `waitFor`'s "Timed out after …" or the test's own limit ("Test timed out
 * in …"). Such a test already took minutes, and a PR that breaks the worker fails many of them,
 * so trying each again could run the job past its limit before it reports anything.
 */
export const RETRY = { count: 1, condition: /^(?![\s\S]*timed out)/i };

/**
 * #622: in CI the run stops after this many failed tests (vitest.config.ts). Each failure of a
 * broken stack waits minutes for an answer that never comes; five of them say what is wrong,
 * and the run then reports instead of reaching the job's time limit.
 */
export const BAIL = 5;

/**
 * #622: CI tries a failed integration test once more (vitest.config.ts). This names every test
 * that passed only on its second try: a warning on the run and a list in its summary, so the
 * flaky test is seen and fixed (docs/testing.md) though it no longer fails the run.
 */
export default class FlakyReporter implements Reporter {
  readonly flaky: string[] = [];

  constructor(
    private readonly write: (line: string) => void = console.log,
    private readonly summaryFile = process.env.GITHUB_STEP_SUMMARY,
  ) {}

  onTestCaseResult(testCase: TestCase): void {
    if (testCase.result().state === 'passed' && testCase.diagnostic()?.flaky) {
      this.flaky.push(`${testCase.module.relativeModuleId} > ${testCase.fullName}`);
    }
  }

  onTestRunEnd(): void {
    if (this.flaky.length === 0) return;
    for (const name of this.flaky) {
      // `::` would end the title of a workflow command early.
      this.write(
        `::warning title=Flaky test::Passed only on its second try: ${name.replaceAll('::', ': ')}`,
      );
    }
    if (this.summaryFile) {
      appendFileSync(
        this.summaryFile,
        `### Flaky tests\n\nPassed only on a second try. Each is a bug to fix (docs/testing.md).\n\n${this.flaky
          .map((name) => `- ${name}`)
          .join('\n')}\n`,
      );
    }
  }
}
