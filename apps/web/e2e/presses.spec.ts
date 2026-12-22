import { expect, test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';

test('a screen that fails says what its last presses landed on (#597)', async ({ page }) => {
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
      await walked.getByText('Never said').waitFor({ timeout: 500 });
    },
  }).then(
    () => new Error('It did not fail'),
    (failure: Error) => failure,
  );
  for (const said of [failed.message, failed.stack ?? '']) {
    expect(said).toContain('Timeout 500ms exceeded');
    expect(said).toMatch(
      /mousedown on button "Find jobs" at [\s\S]*click on button "Find jobs" at [\s\S]*submit on form/,
    );
  }
});
