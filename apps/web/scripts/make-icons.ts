/**
 * #304: the square PNG icons the store listings ask for (Claude's and ChatGPT's directories, the
 * Chrome Web Store, a home-screen shortcut), drawn from the one logo, `public/jobdeputy-mark.svg`.
 * The mark is wider than tall, so it sits centred on the paper colour with room around it.
 *
 *   pnpm --filter @jobdeputy/web icons   (needs Playwright's Chromium: pnpm exec playwright install chromium)
 *
 * Writes `public/icons/jobdeputy-<size>.png`. Run it again only when the mark changes; the PNGs
 * are committed (a test holds them to their sizes).
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { ICON_SIZES } from './icon-sizes.ts';

/** The paper token (`--color-paper` in tokens.css), read from there so the two never differ. */
async function paper(): Promise<string> {
  const tokens = await readFile(join(web, 'src/styles/tokens.css'), 'utf8');
  const found = /--color-paper:\s*(#[0-9a-f]{3,8})\s*;/i.exec(tokens)?.[1];
  if (!found) throw new Error('--color-paper not found in tokens.css');
  return found;
}
/** The share of the square the mark's width takes. */
const MARK_WIDTH = 0.84;

const web = join(dirname(fileURLToPath(import.meta.url)), '..');

async function main() {
  const PAPER = await paper();
  const svg = await readFile(join(web, 'public/jobdeputy-mark.svg'), 'utf8');
  const src = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
  const out = join(web, 'public/icons');
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    for (const size of ICON_SIZES) {
      const page = await browser.newPage({ viewport: { width: size, height: size } });
      await page.setContent(
        `<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${PAPER}">` +
          `<img src="${src}" style="width:${MARK_WIDTH * 100}%;height:auto" alt=""></body></html>`,
      );
      await page.locator('img').evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: join(out, `jobdeputy-${size}.png`), omitBackground: false });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

await main();
