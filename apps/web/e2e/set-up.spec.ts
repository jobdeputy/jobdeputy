import { expect, type Page, test } from '@playwright/test';

/**
 * #408: the set-up after sign-up, as a person sees it. Tagged @set-up: on a PR, CI runs these
 * only when the set-up's files change (.github/workflows/web.yml); on main, always.
 */

/** Walks every set-up step from Get started free, calling `each` on each step's screen. */
async function walkSetUp(page: Page, each: (step: string) => Promise<void>) {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free' })
    .filter({ visible: true })
    .first()
    .click();
  const heading = (name: string | RegExp) =>
    page.getByRole('heading', { level: 1, name }).waitFor({ timeout: 15_000 });
  await heading('First, what should I call you?');
  await each('name');
  await page.getByLabel('First name').fill('Alex');
  await page.getByLabel('Last name').fill('Morgan');
  await page.getByRole('button', { name: 'Continue' }).click();
  await heading('Where are you in your search?');
  await each('status');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await page.getByText('Engineering manager', { exact: true }).click();
  await each('roles');
  await page.getByRole('button', { name: 'Continue' }).click();
  for (const [step, next] of [
    ['level', /How do you want/],
    ['work', /Where in/],
    ['place', /Can you work/],
    ['right', 'Add your résumé'],
  ] as const) {
    await each(step);
    await page.getByRole('button', { name: 'Skip', exact: true }).click();
    await heading(next);
  }
  await each('resume');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await heading(/ready to start/);
  await each('terms');
}

test.describe('set-up @set-up', () => {
  test.use({ reducedMotion: 'reduce' });

  test('fits a short laptop window on every step, the card never moving (#408)', async ({
    page,
  }, testInfo) => {
    // The side-by-side layout is the laptop's; phones and tablets stack and may scroll.
    test.skip(!testInfo.project.name.startsWith('desktop-'), 'desktop layout only');
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1100, height: 615 });
    const tops = new Set<number>();
    await walkSetUp(page, async (step) => {
      const box = await page.locator('section[aria-labelledby="get-started-title"]').boundingBox();
      tops.add(Math.round(box?.y ?? -1));
      const overflow = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      );
      expect(overflow, `${step} scrolls`).toBeLessThanOrEqual(1);
    });
    expect([...tops], 'the card moved between steps').toHaveLength(1);
  });
});
