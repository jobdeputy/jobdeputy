import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import { openTab, showScreen, toApplicationsGroups, toApplicationsNoteCard } from './screens.ts';

test('Applications: cards in groups, a stage by keyboard, and Undo in view (#850)', async ({
  page,
}) => {
  // The walk is the set-up, three jobs applied to, and a follow-up.
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'applications-by-hand',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsGroups,
  });
  const title = 'Staff Software Engineer, Payments';
  const button = (stage: string) =>
    page.getByRole('button', { name: `${stage}: stage for ${title} at Acme` });
  const undo = page.getByRole('button', { name: `Undo: ${title} at Acme` });
  for (const name of ['Needs you 1', 'Waiting 1', 'Closed 1']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  }
  await expectNoHorizontalScroll(page);
  // Nothing in a card runs past its edge (a page can hide that from its own scroll width).
  const cut = await page.getByRole('article').evaluateAll((cards) =>
    cards.flatMap((card) => {
      const edge = card.getBoundingClientRect();
      return [...card.querySelectorAll('*')]
        .filter((each) => {
          const box = each.getBoundingClientRect();
          return box.right > edge.right + 1 || box.left < edge.left - 1;
        })
        .map((each) => each.outerHTML.slice(0, 80));
    }),
  );
  expect(cut).toEqual([]);
  await expectNoAccessibilityViolations(page);

  // Back to Applied: its card moves, and from the top of the page too, Undo is on the screen.
  await button('Applied').click();
  await expect(page.getByRole('heading', { name: 'Waiting 2', exact: true })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(undo).toBeInViewport({ ratio: 1 });
  await expectNoAccessibilityViolations(page);
  // At the page's end, the bar is under the last card, over none of its controls.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const lastCard = await page.getByRole('article').last().boundingBox();
  const undoBox = await undo.boundingBox();
  expect((lastCard?.y ?? 0) + (lastCard?.height ?? 0)).toBeLessThanOrEqual(undoBox?.y ?? 0);
  await undo.click();
  await expect(page.getByRole('heading', { name: 'Closed 1', exact: true })).toBeVisible();
  await expect(undo).toHaveCount(0);
  await expect(button('Rejected')).toHaveAttribute('aria-current', 'step');

  // By keyboard: the card moves to Waiting, and the focus is still on the step, on the screen.
  await button('Interviewing').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Waiting 2', exact: true })).toBeVisible();
  await expect(button('Interviewing')).toHaveAttribute('aria-current', 'step');
  await expect(button('Interviewing')).toBeFocused();
  // Its steps moved clear of the bar that came with it.
  await expect(button('Interviewing')).toBeInViewport({ ratio: 1 });
  const step = await button('Interviewing').boundingBox();
  const bar = await undo.boundingBox();
  expect((step?.y ?? 0) + (step?.height ?? 0)).toBeLessThanOrEqual(bar?.y ?? 0);
});

// Under the site's Content-Security-Policy, as every test here is (showScreen checks it).
test('Applications: Download my applications saves the list as a CSV (#1038)', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'applications-download',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsGroups,
  });
  const button = page.getByRole('button', { name: 'Download my applications' });
  await button.focus();
  const saving = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  const download = await saving;
  expect(download.suggestedFilename()).toBe('jobdeputy-applications-2026-11-25.csv');
  const file = testInfo.outputPath('applications.csv');
  await download.saveAs(file);
  const bytes = await readFile(file);
  // The BOM, so Excel reads it as UTF-8.
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const rows = bytes.toString('utf8').slice(1).split('\r\n');
  expect(rows[0]).toBe(
    'Company,Title,Place,Link,Stage,Date applied,Stage last changed,Follow-up date,Contact name,Contact email,Contact link,Your note',
  );
  // Three applications, newest first, and the end of the last line.
  expect(rows).toHaveLength(5);
  expect(rows[1]).toMatch(/^Acme,"Platform Engineer, Developer Experience",.*,Applied,2026-11-25,/);
  expect(rows[2]).toMatch(/^Acme,"Staff Software Engineer, Payments",.*,Rejected,2026-11-25,/);
  expect(rows[3]).toMatch(
    /^Acme,Senior Backend Engineer,.*,Applied,2026-11-25,2026-11-25,2026-11-25,,,,$/,
  );
  await expect(
    page.getByRole('status').filter({ hasText: 'Your download has started.' }),
  ).toBeAttached();
  await expect(button).toBeFocused();
  await expectNoAccessibilityViolations(page);
  await expectNoHorizontalScroll(page);
});

// #853: the menu's bar is at a phone's foot too, and would cover it.
test('Applications: on a phone, Undo is above the menu’s bar (#853)', async ({ page }) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'applications-undo-phone',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsGroups,
  });
  const title = 'Staff Software Engineer, Payments';
  const button = (stage: string) =>
    page.getByRole('button', { name: `${stage}: stage for ${title} at Acme` });
  const undo = page.getByRole('button', { name: `Undo: ${title} at Acme` });
  const menu = page.getByRole('navigation', { name: 'Primary' });
  for (const width of [390, 320]) {
    await test.step(`${width}px`, async () => {
      await page.setViewportSize({ width, height: 640 });
      await button('Applied').click();
      // The whole line, not only its button; at the page's top, then at its end.
      const line = page.locator('div').filter({ has: undo }).last();
      for (const end of [false, true]) {
        await page.evaluate(
          (to) => window.scrollTo(0, to ? document.documentElement.scrollHeight : 0),
          end,
        );
        for (const part of [line, undo]) {
          await expect(part).toBeInViewport({ ratio: 0.99 });
          await expect
            .poll(async () => {
              const [box, bar] = [await part.boundingBox(), await menu.boundingBox()];
              if (!box || !bar) throw new Error('It has no box.');
              return box.y + box.height - bar.y;
            })
            .toBeLessThanOrEqual(1);
        }
        await undo.click({ trial: true });
      }
      await undo.click();
      await expect(undo).toHaveCount(0);
      await expect(button('Rejected')).toHaveAttribute('aria-current', 'step');
    });
  }

  // A card's job opens over Applications, which stays the marked place, and closes back to it.
  await page.getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
  expect(new URL(page.url()).pathname).toMatch(/^\/applications\/./);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/applications');
  await expect(menu.getByRole('link', { name: 'Applications' })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('Applications: a note is written, still there on coming back, changed and cleared by keyboard (#1021)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await showScreen(page, {
    name: 'applications-note-by-hand',
    path: '/',
    open: 'Get started free',
    still: true,
    steps: toApplicationsNoteCard,
  });
  const title = 'Senior Backend Engineer';
  const card = page.getByRole('article', { name: title });
  const pane = page.getByRole('region', { name: 'Your note' });
  const box = pane.getByRole('textbox');
  // One line of it on the card, cut at the card's edge.
  await expect(card.getByText(/^Note: Robin says two more rounds/)).toBeVisible();
  await expectNoHorizontalScroll(page);
  await expectNoAccessibilityViolations(page);

  // Another page, then Applications again. (The test build keeps its data in the page, so a reload
  // starts afresh; the integration tests read a saved note back from the API.)
  await openTab(page, 'Jobs for you');
  await expect(card).toHaveCount(0);
  await openTab(page, 'Applications');
  await expect(card.getByText(/^Note: Robin says/)).toBeVisible();

  await card.getByRole('button', { name: title, exact: true }).click();
  await expect(pane.getByText(/Ask about on-call/)).toBeVisible();
  await pane.getByRole('button', { name: /^Edit your note/ }).focus();
  await page.keyboard.press('Enter');
  // At its end, to go on writing.
  await expect(box).toBeFocused();
  await page.keyboard.type(' Send thanks.');
  await expect(box).toHaveValue(/want someone to start\. Send thanks\.$/);
  // The open job alone: the card behind it is dimmed.
  await expectNoAccessibilityViolations(page, '[role="dialog"]');
  await expectNoHorizontalScroll(page);
  await pane.getByRole('button', { name: 'Save' }).focus();
  await page.keyboard.press('Enter');
  await expect(pane.getByText(/Send thanks\.$/)).toBeVisible();
  await expect(pane.getByRole('button', { name: /^Edit your note/ })).toBeFocused();

  await page.keyboard.press('Enter');
  await box.fill('');
  await pane.getByRole('button', { name: 'Save' }).click();
  await expect(pane.getByText('No note yet.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(card.getByText('Note:')).toHaveCount(0);
});
