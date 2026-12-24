import { expect, type Page, test } from '@playwright/test';
import { SCREENS, showScreen } from './screens.ts';

/** #1092: the facts of a row of Jobs for you, wherever its lines break. */

async function open(page: Page, name: string) {
  test.setTimeout(120_000);
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

/**
 * The lines of every cell of Jobs for you as drawn: each character where it is, without what a
 * box clips and what only a screen reader gets.
 */
const linesDrawn = (page: Page) =>
  page.getByRole('table', { name: 'Jobs for you' }).evaluate((table) => {
    const drawn = (node: Text, at: number) => {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = range.getBoundingClientRect();
      if (box.width === 0) return null;
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      for (let el = node.parentElement; el && el !== table; el = el.parentElement) {
        if (getComputedStyle(el).overflowX === 'visible') continue;
        const clip = el.getBoundingClientRect();
        if (middle.x < clip.left || middle.x > clip.right) return null;
      }
      return middle;
    };
    return [...table.querySelectorAll('tbody td')].flatMap((cell) => {
      const lines: { y: number; marks: { x: number; mark: string }[] }[] = [];
      const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = texts.nextNode() as Text | null; node; node = texts.nextNode() as Text) {
        // The chevron stands at the row's middle, beside its lines.
        if (node.parentElement?.closest('.sr-only') || node.data === '›') continue;
        for (const [at, mark] of [...node.data].entries()) {
          const place = mark.trim() ? drawn(node, at) : null;
          if (!place) continue;
          let line = lines.find((each) => Math.abs(each.y - place.y) < 6);
          if (!line) {
            line = { y: place.y, marks: [] };
            lines.push(line);
          }
          line.marks.push({ x: place.x, mark });
        }
      }
      return lines.map(({ marks }) =>
        marks
          .sort((a, b) => a.x - b.x)
          .map(({ mark }) => mark)
          .join(''),
      );
    });
  });

const widths = (from: number, to: number, step: number) =>
  Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, at) => from + at * step);

for (const name of ['matches', 'matches-daily-pick']) {
  test(`no line of a row starts or ends with a dot, at any width: ${name} (#1092)`, async ({
    page,
  }) => {
    await open(page, name);
    // Phones, a pixel-odd step so a dot lands near a line's end; then the table's own columns.
    for (const width of [...widths(320, 740, 7), 768, 834, 1024, 1180, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const lines = await linesDrawn(page);
      expect(lines.length, `${width}px: lines`).toBeGreaterThan(3);
      expect(
        lines.filter((line) => /^·|·$/.test(line)),
        `${width}px: lines that start or end with a dot`,
      ).toEqual([]);
      // The dots between facts on one line still show.
      if (width < 740) expect(lines.join('\n'), `${width}px: dots`).toMatch(/[^·]·[^·]/);
    }
  });
}

const EVERY_KIND = [320, 393, 768, 1024, 1180, 1280, 1440];

test('a row says Remote once when its place says it (#1092)', async ({ page }) => {
  await open(page, 'matches');
  for (const width of EVERY_KIND) {
    await page.setViewportSize({ width, height: 900 });
    const drawn = (await linesDrawn(page)).join('\n');
    expect(drawn.match(/Remote/g), `${width}px`).toHaveLength(1);
  }
});

test('On-site stays in one piece (#1092)', async ({ page }) => {
  await open(page, 'matches');
  for (const width of EVERY_KIND) {
    await page.setViewportSize({ width, height: 900 });
    // Broken, its line ends in "On-".
    expect((await linesDrawn(page)).join('\n'), `${width}px`).toContain('On-site');
  }
});
