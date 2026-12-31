import { expect, type Locator, type Page, test } from '@playwright/test';
import { doubleText } from './checks.ts';
import { SCREENS, showScreen } from './screens.ts';

/** #1092, #1095: a job's facts, wherever their lines break: in Jobs for you, then everywhere else. */

async function open(page: Page, name: string) {
  test.setTimeout(120_000);
  const screen = SCREENS.find((each) => each.name === name);
  if (!screen) throw new Error(`No screen ${name}`);
  await showScreen(page, screen);
}

/**
 * The lines of each of `blocks` as drawn, without spaces: each character where it is, without what
 * a box clips and what only a screen reader gets.
 */
const linesOf = (blocks: Locator) =>
  blocks.evaluateAll((all) => {
    const drawn = (node: Text, at: number) => {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      const box = range.getBoundingClientRect();
      if (box.width === 0) return null;
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      for (let el = node.parentElement; el; el = el.parentElement) {
        if (getComputedStyle(el).overflowX === 'visible') continue;
        const clip = el.getBoundingClientRect();
        if (middle.x < clip.left || middle.x > clip.right) return null;
      }
      return middle;
    };
    return all.flatMap((block) => {
      const lines: { y: number; marks: { x: number; mark: string }[] }[] = [];
      const texts = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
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

/** The lines of every cell of Jobs for you. */
const linesDrawn = (page: Page) =>
  linesOf(page.getByRole('table', { name: 'Jobs for you' }).locator('tbody td'));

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

/** #1095: the other lines of a job's facts: the screen, its lines, and facts that stay in one piece. */
const PLACES: { name: string; lines: (page: Page) => Locator; whole: string[] }[] = [
  {
    // Open jobs that fit, on the Dashboard.
    name: 'dashboard-first',
    lines: (page) => page.getByRole('main').locator('li p'),
    whole: ['Seattle,WA', 'Hybrid', 'PostedDec18,2026', 'PostedDec16,2026'],
  },
  {
    // The person's own jobs, on the Dashboard.
    name: 'dashboard-new',
    lines: (page) => page.getByRole('main').locator('li p'),
    whole: ['Remote,UnitedStates', 'PostedNov12,2026'],
  },
  {
    // What waits for the person, and what they wait for.
    name: 'dashboard',
    lines: (page) => page.getByRole('main').locator('li p'),
    whole: ['AppliedNov25,2026', 'Résuméreadytoreview'],
  },
  {
    // Open jobs that fit, on an empty Jobs for you.
    name: 'matches-first-jobs',
    lines: (page) => page.getByRole('main').locator('li p'),
    whole: ['TailspinToys', 'PostedDec16,2026'],
  },
  {
    // Find jobs' results.
    name: 'search-role-jobs',
    lines: (page) => page.getByRole('main').locator('li p'),
    whole: ['On-site', 'UnitedStates', 'PostedDec14,2026'],
  },
  {
    // The job's pane: the line under the title, and the facts under it.
    name: 'matches-job-facts',
    lines: (page) => page.getByRole('dialog').locator('header p'),
    whole: ['NewYork,NY', 'Posted3hoursago', '$150,000–$190,000ayear', 'Full-time', 'Hybrid'],
  },
  {
    name: 'applications',
    lines: (page) => page.getByRole('article').locator('p'),
    whole: ['AppliedNov25,2026'],
  },
];

for (const { name, lines: at, whole } of PLACES) {
  test(`a job’s facts wrap whole, with no dot at a line’s end: ${name} (#1095)`, async ({
    page,
  }) => {
    await open(page, name);
    for (const width of [...widths(320, 460, 7), 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const lines = await linesOf(at(page));
      expect(
        lines.filter((line) => /^·|·$/.test(line)),
        `${width}px: lines that start or end with a dot`,
      ).toEqual([]);
      for (const fact of whole) {
        expect(
          lines.some((line) => line.split('·').includes(fact)),
          `${width}px: “${fact}” in one piece, in ${lines.join(' | ')}`,
        ).toBe(true);
      }
    }
    // Side by side where there is room, the dots still show.
    expect((await linesOf(at(page))).join('\n')).toMatch(/[^·]·[^·]/);
  });
}

test('an application’s line keeps no dot at its end with text at 200% (#1095)', async ({
  page,
}) => {
  await open(page, 'applications');
  await doubleText(page);
  // Its two facts share a line at 100% on every screen; at 200% a phone breaks between them.
  for (const width of widths(360, 460, 10)) {
    await page.setViewportSize({ width, height: 900 });
    const lines = await linesOf(page.getByRole('article').locator('p'));
    expect(lines.join('\n'), `${width}px`).toContain('Applied');
    expect(
      lines.filter((line) => /^·|·$/.test(line)),
      `${width}px: lines that start or end with a dot`,
    ).toEqual([]);
  }
});

test('a remote job’s pane says Remote once, on one line with its place (#1095)', async ({
  page,
}) => {
  await open(page, 'matches');
  await page
    .getByRole('button', { name: 'Platform Engineer, Developer Experience', exact: true })
    .click();
  const header = page.getByRole('dialog').locator('header');
  await expect(header.getByRole('heading', { level: 2 })).toHaveText(
    'Platform Engineer, Developer Experience',
  );
  for (const width of [320, 393, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const lines = await linesOf(header.locator('p'));
    expect(lines.join('\n').match(/Remote/g), `${width}px`).toHaveLength(1);
    expect(
      lines.some((line) => line.split('·').includes('Remote,UnitedStates')),
      `${width}px: ${lines.join(' | ')}`,
    ).toBe(true);
  }
});
