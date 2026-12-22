import { expect, test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';

test('a screen that fails says what its last presses landed on (#597)', async ({ page }) => {
  // The whole set-up first, as a screenshot's walk: its limit (screenshots.spec.ts).
  test.setTimeout(120_000);
  const jobsDone = SCREENS.find((screen) => screen.name === 'jobs-done');
  if (!jobsDone?.steps) throw new Error('No jobs-done screen');
  const { steps } = jobsDone;
  const failed = await showScreen(page, {
    ...jobsDone,
    steps: async (walked) => {
      await steps(walked);
      // Read and sent once more, then a wait for what never comes.
      await walked.getByLabel('Careers page link').fill('boards.greenhouse.io/globex');
      await walked.getByRole('button', { name: 'Find jobs' }).click();
      // The page gone, as when the test's own time is up: the presses are still known.
      const never = walked.getByText('Never said').waitFor();
      await Promise.all([
        never,
        walked
          .getByRole('cell')
          .first()
          .waitFor()
          .then(() => walked.close()),
      ]);
    },
  }).then(
    () => new Error('It did not fail'),
    (failure: Error) => failure,
  );
  for (const said of [failed.message, failed.stack ?? '']) {
    expect(said).toContain('has been closed');
    expect(said).toMatch(
      /mousedown on button "Find jobs" at [\s\S]*click on button "Find jobs" at [\s\S]*submit on form/,
    );
  }
});
