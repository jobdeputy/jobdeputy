import { test } from '@playwright/test';

// TEMPORARY (#778): frames per second on CI's Linux WebKit iPhone with each landing part hidden,
// each in a fresh browser context so one stall can't carry into the next. Always passes; removed
// once read.
const HIDE = (selector: string) => `${selector}{display:none!important}`;
const VARIANTS: [string, string][] = [
  ['baseline', ''],
  ['no-hero-film', HIDE('.hero-film')],
  [
    'no-hero',
    HIDE('#hero-title') + HIDE('main > section:first-child, main > div > section:first-child'),
  ],
  ['no-integrations', HIDE('#integrations')],
  ['no-intro', HIDE('section:has(#intro-title)')],
  ['no-journey', HIDE('#features, #how-it-works')],
  ['no-tools', HIDE('#tools')],
  ['no-companies', HIDE('section:has(#companies-title)')],
  ['no-faq-closing', HIDE('#faq') + HIDE('section:has(#closing-title)')],
  ['no-washes', HIDE('[style*="wash-drift"]')],
  ['no-svg-filters', '[filter]{filter:none!important} svg filter{display:none!important}'],
  ['only-header', HIDE('main') + HIDE('footer')],
];

test('frame probe', async ({ browser }, info) => {
  test.skip(
    info.project.name !== 'iphone' || process.platform !== 'linux' || !process.env.JD_FRAME_PROBE,
    'CI iPhone only',
  );
  test.setTimeout(300_000);
  const lines: string[] = [];
  for (const [name, css] of VARIANTS) {
    const context = await browser.newContext({
      ...(info.project.use as Parameters<typeof browser.newContext>[0]),
      bypassCSP: true,
    });
    const page = await context.newPage();
    if (css) {
      await page.addInitScript((rule) => {
        const add = () => {
          const style = document.createElement('style');
          style.textContent = rule;
          document.head.append(style);
        };
        if (document.head) add();
        else document.addEventListener('DOMContentLoaded', add);
      }, css);
    }
    await page.goto('/');
    await page.waitForTimeout(1500);
    const fps = await page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          let n = 0;
          const t0 = performance.now();
          const tick = () => {
            n++;
            if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
            else resolve(`${n} frames/${Math.round(performance.now() - t0)}ms`);
          };
          requestAnimationFrame(tick);
          setTimeout(() => resolve(`${n} frames (stalled) in 4000ms`), 4000);
        }),
    );
    lines.push(`FRAMEPROBE ${name}: ${fps}`);
    await context.close();
  }
  console.log(lines.join('\n'));
});
