import { expect, test } from '@playwright/test';
import { doubleText, expectNoHorizontalScroll } from './checks.ts';
import { showScreen, toJobs } from './screens.ts';

test('the page list’s mark of the current page stays green under the pointer', async ({ page }) => {
  // The walk is the set-up's six screens.
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'nav-hover',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toJobs,
  });
  const current = page
    .getByRole('navigation', { name: 'Primary' })
    .locator('[aria-current="page"]');
  const edge = () => current.evaluate((link) => getComputedStyle(link).borderInlineStartColor);
  const green = await edge();
  await current.hover();
  await expect(current.and(page.locator(':hover'))).toHaveCount(1);
  expect(await edge()).toBe(green);
});

// #846: it took two rows on a phone, the brand and then the buttons.
for (const premium of [false, true]) {
  test(`the app's header is one row on every screen size${premium ? ', with Premium' : ''}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await showScreen(page, {
      name: 'app-header',
      path: '/',
      open: 'Get started free',
      still: true,
      before: async (at) => {
        if (premium) {
          await at.evaluate(() => sessionStorage.setItem('jobdeputy.fake-auth.premium', '1'));
        }
      },
      steps: toJobs,
    });
    const header = page.getByRole('banner');
    const parts = [
      header.getByText('Your job search partner'),
      header.getByRole('button', { name: 'Report a problem' }),
      header.getByRole('button', { name: 'Sign out' }),
    ];
    if (premium) await header.getByText('Premium').waitFor();
    const width = page.viewportSize()?.width ?? 0;
    const brand = await header.locator('img').boundingBox();
    if (!brand) throw new Error('The header has no logo.');
    // The lock-up is whole: the logo at its full size (Firefox says 61.999996).
    expect(brand.width).toBeCloseTo(62, 2);
    const middle = brand.y + brand.height / 2;
    let end = brand.x + brand.width;
    for (const part of parts) {
      await expect(part).toBeVisible();
      const box = await part.boundingBox();
      if (!box) throw new Error('A part of the header has no box.');
      // On the logo's row (the tagline is the lower of the brand's two lines), after the part before.
      expect(Math.abs(box.y + box.height / 2 - middle)).toBeLessThan(brand.height / 2);
      expect(box.x).toBeGreaterThanOrEqual(end);
      end = box.x + box.width;
    }
    expect(end).toBeLessThanOrEqual(width);
    const [report, signOut] = await Promise.all(parts.slice(1).map((part) => part.boundingBox()));
    if (!report || !signOut) throw new Error('A button of the header has no box.');
    expect(
      Math.abs(report.y + report.height / 2 - (signOut.y + signOut.height / 2)),
    ).toBeLessThanOrEqual(1);
    expect(Math.abs(signOut.y + signOut.height / 2 - middle)).toBeLessThanOrEqual(1);
    await expectNoHorizontalScroll(page);
    // With the text at 200% it may take more rows, never more than the screen's width.
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    for (const part of parts) {
      const box = await part.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  });
}
