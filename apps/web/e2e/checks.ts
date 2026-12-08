import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';

/** The page must fit the screen width: nothing may push it into a sideways scroll. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, 'page is wider than the screen').toBeLessThanOrEqual(0);
}

/** No WCAG 2.2 A or AA violations that axe can detect. */
export async function expectNoAccessibilityViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  // Each violation with the elements it found and axe's reason (colours and ratio for contrast),
  // so a CI log says what to fix without reproducing it.
  expect(
    results.violations.map((v) => `${v.id}: ${v.help}`),
    results.violations
      .flatMap((v) =>
        v.nodes.map(
          (n) => `${v.id} ${n.target.join(' ')}: ${n.any[0]?.message ?? n.failureSummary}`,
        ),
      )
      .join('\n'),
  ).toEqual([]);
}

/**
 * Opens the home page once the boot loader has handed over: until then the app is inert under it
 * (focus and keys do nothing) and rises in as it fades, so it is not yet where it settles.
 */
export async function openHome(page: Page) {
  await page.goto('/');
  await page.locator('#boot-loader').waitFor({ state: 'detached' });
}

/**
 * Answers the set-up's name screen and moves on to the search status. The card can redraw as its
 * data arrives, wiping what was typed or losing the click (#429, #431), so it types the name again
 * if it is gone and clicks again until the next screen has the focus, never past it.
 */
export async function passNameStep(page: Page) {
  const next = page.getByRole('heading', { level: 1, name: 'Where are you in your search?' });
  await expect(async () => {
    if (!(await next.isVisible())) {
      for (const [label, name] of [
        ['First name', 'Alex'],
        ['Last name', 'Morgan'],
      ] as const) {
        const field = page.getByLabel(label);
        if ((await field.inputValue()) !== name) await field.fill(name);
      }
      await page.getByRole('button', { name: 'Continue', exact: true }).click({ timeout: 2_000 });
    }
    await expect(next).toBeFocused({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}

/**
 * Clicks `button` until the set-up step titled `next` has the focus. A click can land while the
 * step's card redraws as its data arrives and be lost (#429: Firefox's name step, the iPad's
 * résumé step), so it clicks again, never past the next step.
 */
export async function moveToStep(page: Page, button: string, next: string | RegExp) {
  const heading = page.getByRole('heading', { level: 1, name: next });
  await expect(async () => {
    if (!(await heading.isVisible())) {
      await page.getByRole('button', { name: button, exact: true }).click({ timeout: 2_000 });
    }
    await expect(heading).toBeFocused({ timeout: 3_000 });
  }).toPass({ timeout: 20_000 });
}
