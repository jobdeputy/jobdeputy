import { appendFileSync } from 'node:fs';
import type { Reporter, TestCase } from 'vitest/node';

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
