/**
 * #605: the ATS checker's social card, the picture a shared link to it shows, in the look of the
 * site's own card (`public/social/jobdeputy.png`, #659): the words from en.ts, the logo, the tokens.
 *
 *   pnpm --filter @jobdeputy/web social-card   (needs Playwright's Chromium, and a Mac's fonts)
 *
 * Writes `public/social/ats-checker.png`. Run it again only when the words or the logo change; the
 * PNG is committed (a test holds it to its size).
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { escapeHtml } from '../html-copy.ts';
import { en } from '../src/copy/en.ts';
import { SOCIAL_CARD_SIZE } from './social-card-size.ts';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const text = en.atsPage;

const tokens = await readFile(join(web, 'src/styles/tokens.css'), 'utf8');
/** A token's value from tokens.css, so the card never differs from the site. */
function token(name: string): string {
  const value = new RegExp(`--${name}:\\s*([^;]+);`).exec(tokens)?.[1];
  if (!value) throw new Error(`--${name} not found in tokens.css`);
  return value;
}

const mark = await readFile(join(web, 'public/jobdeputy-mark.svg'), 'utf8');
const { width, height } = SOCIAL_CARD_SIZE;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>
    body { margin: 0; width: ${width}px; height: ${height}px; box-sizing: border-box; padding: 0 70px 0 80px;
      display: grid; grid-template-columns: 650px 1fr; align-items: center; gap: 34px;
      color: ${token('color-ink')}; font-family: ${token('font-text')};
      background: radial-gradient(circle at 78% 50%, ${token('color-green-soft')}, ${token('color-paper')} 58%); }
    b { font-size: 34px; letter-spacing: -0.05em; }
    h1 { margin: 26px 0 28px; font: 400 66px/1.08 ${token('font-display')}; letter-spacing: -0.03em; }
    p { margin: 0; font-size: 27px; line-height: 1.45; color: ${token('color-muted-foreground')}; }
    small { display: block; margin-top: 36px; font-size: 23px; font-weight: 650; color: ${token('color-green-ink')}; }
    /* The logo's shadow may leave its box, never cut off at the edge. */
    svg { width: 100%; height: auto; overflow: visible; }
  </style>
  <div><b>${en.shell.wordmark.join('')}</b>
    <h1>${escapeHtml(text.tabTitle)}</h1>
    <p>${escapeHtml(text.subline)}</p>
    <small>${text.trust.map(escapeHtml).join(' · ')}</small></div>
  ${mark.slice(mark.indexOf('<svg'))}`);
  await page.screenshot({ path: join(web, 'public/social/ats-checker.png') });
} finally {
  await browser.close();
}
