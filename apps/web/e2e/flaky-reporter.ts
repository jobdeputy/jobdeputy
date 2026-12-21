import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/**
 * #622: CI tries a failed browser test once more (playwright.config.ts), so one slow page no
 * longer costs a whole run. This names every test that passed only on its second try: a warning
 * on the run, a list in its summary, and a file (`flakyFile`) that tells the workflow to keep
 * the report and traces, so the flaky test is seen and fixed (docs/testing.md).
 */
export default class FlakyReporter implements Reporter {
  readonly flaky = new Set<string>();
  private readonly flakyFile: string | undefined;
  private readonly summaryFile: string | undefined;
  private readonly write: (line: string) => void;

  constructor(
    options: {
      flakyFile?: string;
      summaryFile?: string | undefined;
      write?: (line: string) => void;
    } = {},
  ) {
    this.flakyFile = options.flakyFile;
    this.summaryFile =
      'summaryFile' in options ? options.summaryFile : process.env.GITHUB_STEP_SUMMARY;
    this.write = options.write ?? console.log;
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === 'passed' && result.retry > 0) {
      // "device > file > test", without the root and the empty project-less levels.
      this.flaky.add(test.titlePath().filter(Boolean).join(' > '));
    }
  }

  onEnd(): void {
    if (this.flaky.size === 0) return;
    const names = [...this.flaky].sort();
    for (const name of names) {
      // `::` would end the title of a workflow command early.
      this.write(
        `::warning title=Flaky test::Passed only on its second try: ${name.replaceAll('::', ': ')}`,
      );
    }
    const list = `${names.map((name) => `- ${name}`).join('\n')}\n`;
    if (this.flakyFile) {
      mkdirSync(dirname(this.flakyFile), { recursive: true });
      writeFileSync(this.flakyFile, list);
    }
    if (this.summaryFile) {
      appendFileSync(
        this.summaryFile,
        `### Flaky tests\n\nPassed only on a second try. Each is a bug to fix (docs/testing.md); this run's report has the failed try's trace.\n\n${list}`,
      );
    }
  }

  printsToStdio(): boolean {
    return false;
  }
}
