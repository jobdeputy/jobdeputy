import { siteCsp } from '@jobdeputy/shared/web-csp';
import { expect, test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';

test('the pages come with the site’s own policy', async ({ request }) => {
  for (const path of ['/', '/gallery.html']) {
    const response = await request.get(path);
    expect(response.headers()['content-security-policy'], path).toBe(siteCsp());
  }
});

test('a screen fails when the policy refuses something on it', async ({ page }) => {
  const home = SCREENS.find((screen) => screen.name === 'home');
  if (!home) throw new Error('No home screen');
  const failed = await showScreen(page, {
    ...home,
    steps: async (walked) => {
      await walked.evaluate(
        () =>
          new Promise<void>((done) => {
            // Never requested: the policy refuses it first.
            const image = new Image();
            image.addEventListener('error', () => done());
            image.src = 'https://images.example.test/logo.png';
            document.body.append(image);
            // A style of the app's own on a <select>, which is excused only without one.
            const select = document.createElement('select');
            select.setAttribute('style', 'color: red');
            document.body.append(select);
          }),
      );
    },
  }).then(
    () => new Error('It did not fail'),
    (failure: Error) => failure,
  );
  expect(failed.message).toContain('img-src: https://images.example.test');
  expect(failed.message).toMatch(/style-src-attr: inline, by .* on <select/);
});
