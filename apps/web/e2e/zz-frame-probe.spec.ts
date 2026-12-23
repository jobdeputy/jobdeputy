import { test } from '@playwright/test';

// TEMPORARY (#778): measures frames per second on CI's Linux WebKit with each suspect turned off,
// to find what starves the iPhone's rendering. Always passes; removed once read.
const VARIANTS: [string, string][] = [
  ['baseline', ''],
  ['no-animations', '*,*::before,*::after{animation:none!important;transition:none!important}'],
  ['no-filter', '*,*::before,*::after{filter:none!important}'],
  [
    'no-backdrop',
    '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}',
  ],
  [
    'no-film',
    '[aria-label="How your deputy works"],section:first-of-type svg{display:none!important}',
  ],
  ['no-washes', '[style*="wash-drift"]{display:none!important}'],
  ['no-gradients', '*,*::before,*::after{background-image:none!important}'],
  ['no-shadows', '*,*::before,*::after{box-shadow:none!important}'],
  [
    'everything-off',
    '*,*::before,*::after{animation:none!important;transition:none!important;filter:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;background-image:none!important;box-shadow:none!important}',
  ],
];
const PAGES = ['/privacy', '/ats-checker', '/help'];

test.use({ bypassCSP: true });

test('frame probe', async ({ page }, info) => {
  test.skip(
    info.project.name !== 'iphone' || process.platform !== 'linux' || !process.env.JD_FRAME_PROBE,
    'CI iPhone only',
  );
  test.setTimeout(120_000);
  const lines: string[] = [];
  const runs: [string, string, string][] = [
    ...VARIANTS.map(([n, c]) => ['/', n, c] as [string, string, string]),
    ...PAGES.map((p) => [p, 'baseline', ''] as [string, string, string]),
  ];
  for (const [path, name, css] of runs) {
    await page.goto(path);
    if (css) await page.addStyleTag({ content: css });
    await page.waitForTimeout(800);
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
    lines.push(`FRAMEPROBE ${path} ${name}: ${fps}`);
  }
  console.log(lines.join('\n'));
});
