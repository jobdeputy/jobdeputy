import { expect, type Page, test } from '@playwright/test';
import { openFold, press } from './still.ts';

/**
 * #896: the job's pane in small, moving as the real one does. Its sections jump down when the
 * résumés are read (the next step's button comes) and up again once it is pressed; on a loaded
 * machine that fell between a click's press and its release, and the click went to neither place.
 */
async function pane(page: Page) {
  await page.setContent(`
    <div role="dialog" data-slot="sheet-content" style="position: fixed; inset: 0; overflow: auto">
      <div id="step" style="height: 40px"></div>
      <button type="button" data-slot="button">Get ready</button>
      <details><summary>Why?</summary><p>Reasons</p></details>
      <details><summary>Your résumé</summary><p>None yet</p></details>
    </div>`);
  return page.locator('details').filter({ has: page.getByText('Why?', { exact: true }) });
}

/** The pane jumps the first time the mouse is pressed on it, before it is let go. */
const jumpOnPress = (page: Page) =>
  page.evaluate(() => {
    const step = document.querySelector<HTMLElement>('#step');
    window.addEventListener('mousedown', () => step?.style.setProperty('height', '300px'), {
      once: true,
    });
  });

test('a section that moves between a click’s press and its release is opened all the same (#896)', async ({
  page,
}) => {
  const why = await pane(page);
  // What the walks did: the click is lost, and nothing says so.
  await jumpOnPress(page);
  await why.locator('summary').click();
  await expect(why).not.toHaveAttribute('open');

  await pane(page);
  await jumpOnPress(page);
  await openFold(why);
  await expect(page.locator('details[open]')).toHaveCount(1);
  // Open already: left open.
  await openFold(why);
  await expect(why).toHaveAttribute('open');
});

test('a press waits for the pane’s reads, and for what its last button asked for (#896)', async ({
  page,
}) => {
  await pane(page);
  // Read, then drawn some frames later; a button at work, then what it asked for drawn. Each
  // press says what had been drawn by then.
  await page.evaluate(() => {
    const step = document.querySelector<HTMLElement>('#step');
    const button = document.querySelector('button');
    const drawn: string[] = [];
    const said: string[] = [];
    Object.assign(window, { said });
    const draw = (what: string, height: string) =>
      requestAnimationFrame(() => {
        drawn.push(what);
        step?.style.setProperty('height', height);
      });
    document.documentElement.toggleAttribute('data-reading', true);
    setTimeout(() => {
      document.documentElement.toggleAttribute('data-reading', false);
      draw('read', '300px');
    }, 400);
    window.addEventListener('mousedown', () => said.push(drawn.join()));
    button?.addEventListener('click', () => {
      button.setAttribute('aria-disabled', 'true');
      setTimeout(() => {
        button.removeAttribute('aria-disabled');
        draw('asked', '40px');
      }, 400);
    });
  });
  await press(page.getByRole('button', { name: 'Get ready' }));
  await press(page.getByText('Why?', { exact: true }));
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([
    'read',
    'read,asked',
  ]);
  await expect(page.locator('details[open]')).toHaveCount(1);
});
