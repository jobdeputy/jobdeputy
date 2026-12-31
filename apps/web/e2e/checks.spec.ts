import { test } from '@playwright/test';
import { expectNoAccessibilityViolations, openHome } from './checks.ts';

// #1283: a window's colours were read while it faded in, so the check failed now and then.
test('the accessibility check waits for what is fading in, and not for a scene', async ({
  page,
}) => {
  await openHome(page);
  await page.evaluate(() => {
    const part = document.createElement('div');
    part.id = 'fading';
    part.setAttribute('role', 'region');
    part.setAttribute('aria-label', 'Fading in');
    part.style.cssText = 'position:fixed;inset:0;z-index:999;background:#fff';
    const words = document.createElement('p');
    words.textContent = 'Dark words on white';
    words.style.color = '#111';
    part.append(words);
    document.body.append(part);
    part.animate([{ transform: 'none' }, { transform: 'none' }], {
      duration: 1_000,
      iterations: Number.POSITIVE_INFINITY,
    });
    words.animate([{ opacity: 0.1 }, { opacity: 0.3 }, { opacity: 1 }], 1_800);
  });
  await expectNoAccessibilityViolations(page, '#fading');
});
