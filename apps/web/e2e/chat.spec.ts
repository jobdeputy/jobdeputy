import { expect, type Page, test } from '@playwright/test';
import { doubleText, expectNoAccessibilityViolations, expectNoHorizontalScroll } from './checks.ts';
import {
  answered,
  answerWith,
  askChat,
  chatButton,
  chatCard,
  chatPanel,
  chooseCard,
  openChat,
  openSettings,
  showScreen,
  toChatAgreement,
  toChatCard,
  toChatKey,
  toChatReady,
  toJobs,
  turnChatOn,
} from './screens.ts';
import { press, settled } from './still.ts';

/** #857: the in-app chat (docs/flows/chat.md), against the test build's (src/lib/api/fake-chat.ts). */

test.beforeEach(() => {
  // The walk is the set-up's six screens, then a key.
  test.setTimeout(120_000);
});

async function start(page: Page, steps: (page: Page) => Promise<void>, { on = true } = {}) {
  await showScreen(page, {
    name: 'chat',
    path: '/',
    open: 'Get started free',
    still: true,
    ...(on ? { before: turnChatOn } : {}),
    steps,
  });
}

/** Everything in the panel is inside it, and it is inside the window. */
async function expectFits(page: Page) {
  await expectNoHorizontalScroll(page);
  const over = await chatPanel(page).evaluate((panel) => {
    const { left, right } = panel.getBoundingClientRect();
    return [...panel.querySelectorAll('*')]
      .filter((each) => !each.closest('.sr-only'))
      .filter((each) => {
        const box = each.getBoundingClientRect();
        return box.width > 0 && (box.left < left - 1 || box.right > right + 1);
      })
      .map((each) => each.outerHTML.slice(0, 120));
  });
  expect(over, 'wider than the panel').toEqual([]);
}

test('there is no chat where the site has none (prod)', async ({ page }) => {
  await start(page, toJobs, { on: false });
  await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
  await expect(chatButton(page)).toHaveCount(0);
});

test('without a key it says so, and its links open the app’s own pages', async ({ page }) => {
  await start(page, toJobs);
  await openChat(page);
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  await press(chatPanel(page).getByRole('link', { name: 'What is waiting on me?' }));
  await expect(page).toHaveURL(/\/today$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  if (!(await chatPanel(page).isVisible())) await openChat(page);
  await press(chatPanel(page).getByRole('link', { name: 'Add your key' }));
  await expect(page).toHaveURL(/\/settings\/ai$/);
});

test('it is opened and closed by the keyboard, and the focus comes back', async ({ page }) => {
  await start(page, toJobs);
  const button = chatButton(page);
  await button.focus();
  await page.keyboard.press('Enter');
  await expect(chatPanel(page)).toBeVisible();
  await expect(chatPanel(page).getByRole('heading', { name: 'Chat', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(chatPanel(page)).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('the menu has room for it at the narrowest, also in large text', async ({ page }) => {
  await start(page, toJobs);
  await expect(chatButton(page)).toBeVisible();
  await expectNoHorizontalScroll(page);
  await doubleText(page);
  await settled(page);
  await expectNoHorizontalScroll(page);
  await openChat(page);
  await expectFits(page);
});

test('it asks for the agreement, then answers; and forgets at sign-out', async ({ page }) => {
  await start(page, toChatAgreement);
  const panel = chatPanel(page);
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  await panel.getByRole('checkbox', { name: /my chat messages and applications/ }).check();
  await press(panel.getByRole('button', { name: 'Start chatting' }));
  const box = panel.getByRole('textbox', { name: 'Your message' });
  await box.fill('What should I apply to?');
  await box.press('Enter');
  await answered(page);
  await expect(
    panel.getByRole('listitem').filter({ hasText: 'Platform Engineer' }).last(),
  ).toBeVisible();
  await expect(panel.getByText('**')).toHaveCount(0);
  await expectFits(page);
  await expectNoAccessibilityViolations(page);

  const kept = () =>
    page.evaluate(() => ({
      tab: Object.entries(sessionStorage)
        .filter(([key]) => key.startsWith('jobdeputy.chat:'))
        .map(([, value]) => value.includes('What should I apply to?')),
      browser: Object.values(localStorage).filter((value) => value.includes('What should I')),
    }));
  expect(await kept()).toEqual({ tab: [true], browser: [] });
  await press(panel.getByRole('button', { name: 'Close chat' }));
  await expect(chatPanel(page)).toHaveCount(0);
  await openSettings(page);
  await press(page.getByRole('main').getByRole('button', { name: 'Sign out' }));
  await expect(page.getByRole('button', { name: 'Get started free' }).first()).toBeVisible();
  expect(await kept()).toEqual({ tab: [], browser: [] });
});

test('an answer can be stopped, and one that breaks off asked again', async ({ page }) => {
  await start(page, toChatReady);
  const panel = chatPanel(page);
  await answerWith(page, 'slow');
  await askChat(page, 'Hello');
  await expect(panel.getByText('Senior Backend')).toBeVisible();
  await panel.getByRole('button', { name: 'Stop' }).click();
  await expect(panel.getByRole('listitem').getByText('You stopped this answer.')).toBeVisible();
  await expect(panel.getByText('Senior Backend')).toBeVisible();

  await answerWith(page, 'cut-off');
  await askChat(page, 'And now?');
  await expect(
    panel.getByText('This answer isn’t complete. The answer was cut off. Try again.'),
  ).toBeVisible();
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  await answerWith(page, null);
  await press(panel.getByRole('button', { name: 'Try again' }));
  await answered(page);
  await expect(panel.getByText(/isn’t complete/)).toHaveCount(0);

  await press(panel.getByRole('button', { name: 'New conversation' }));
  await expect(panel.getByText('And now?')).toHaveCount(0);
  await expect(panel.getByRole('link', { name: 'Tailor my résumé' })).toBeVisible();
});

test('a message refused for the day says when to try again', async ({ page }) => {
  await start(page, toChatReady);
  await answerWith(page, 'chat-daily-limit');
  await askChat(page, 'Hello');
  const said = chatPanel(page)
    .getByRole('listitem')
    .getByText(/You can send more from 12:00/);
  await expect(said).toBeVisible();
  await expect(chatPanel(page).getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expectFits(page);
});

test('a suggested change is made by the person’s press alone, with the keyboard too', async ({
  page,
}) => {
  await start(page, (at) => toChatCard(at, 'stage'));
  const card = chatCard(page);
  await expect(card).toContainText('Not applied');
  await expect(card).toContainText('Applied');
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  const title = await card.getAttribute('aria-labelledby');
  await expect(card.getByRole('button', { name: 'Not now' })).toHaveAttribute(
    'aria-describedby',
    String(title),
  );
  await card.getByRole('button', { name: 'Make this change' }).focus();
  await page.keyboard.press('Enter');
  await expect(card).toContainText('Done.');
  await expect(card).toBeFocused();
  await expect(card.getByRole('button')).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
  await press(card.getByRole('link', { name: 'See your applications' }));
  await expect(page).toHaveURL(/\/applications$/);
  await expect(
    page.getByRole('main').getByText('Senior Backend Engineer').filter({ visible: true }).first(),
  ).toBeVisible();
});

for (const kind of ['roles', 'search'] as const) {
  test(`a suggested change of ${kind} fits, and can be put away`, async ({ page }) => {
    await start(page, (at) => toChatCard(at, kind));
    await expectFits(page);
    await expectNoAccessibilityViolations(page);
    await doubleText(page);
    await settled(page);
    await expectFits(page);
    await chooseCard(page, 'Not now');
    await expect(chatCard(page)).toContainText('Not changed.');
    await expect(chatCard(page).getByRole('button')).toHaveCount(0);
  });
}

test('a suggested change saved elsewhere since is left alone', async ({ page }) => {
  await start(page, (at) => toChatCard(at, 'changed'));
  await chooseCard(page, 'Make this change');
  await expect(chatCard(page)).toContainText('This changed after I suggested it');
  await expect(chatCard(page).getByRole('button')).toHaveCount(0);
  await expectNoAccessibilityViolations(page);
});

test('a suggested change the app refuses says why, and can be tried again', async ({ page }) => {
  await start(page, (at) => toChatCard(at, 'full'));
  await chooseCard(page, 'Make this change');
  await expect(chatCard(page)).toContainText('you reached the limit of applications');
  await expect(chatCard(page).getByRole('button', { name: 'Make this change' })).toBeVisible();
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
});

test('a job’s own page opens beside the app, and no address like it does', async ({ page }) => {
  await start(page, toChatReady);
  await answerWith(page, 'job-link');
  await askChat(page, 'Which job fits me best?');
  const panel = chatPanel(page);
  await expect(panel.getByText(/^Another address stays text/)).toBeVisible();
  const links = panel.getByRole('listitem').locator('a[target="_blank"]');
  await expect(links).toHaveCount(2);
  for (const link of await links.all()) {
    await expect(link).toHaveAttribute('href', 'https://boards.greenhouse.io/acme/jobs/4567');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
});

test('a very long word stays inside the panel', async ({ page }) => {
  await start(page, toChatReady);
  await askChat(page, 'x'.repeat(600));
  await answered(page);
  await expectFits(page);
});

test('on a wide screen it stands beside the page, which stays in use', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) < 1280, 'over the page there');
  await start(page, toChatKey);
  // #1204: from 768px its button is Ask your deputy, last in the header, after the account menu.
  const header = page.getByRole('banner');
  const ask = header.getByRole('button', { name: 'Ask your deputy' });
  await expect(ask).toBeVisible();
  const account = await header.getByRole('button', { name: /account menu$/ }).boundingBox();
  const askBox = await ask.boundingBox();
  if (!account || !askBox) throw new Error('No box.');
  expect(askBox.x).toBeGreaterThan(account.x + account.width - 1);
  await expect(
    page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Chat' }),
  ).toBeHidden();
  await openChat(page);
  const beside = await chatPanel(page).boundingBox();
  const main = await page.getByRole('main').boundingBox();
  if (!beside || !main) throw new Error('No box.');
  expect(main.x + main.width).toBeLessThanOrEqual(beside.x + 1);
  await press(page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'You' }));
  await expect(page).toHaveURL(/\/profile$/);
  await expect(chatPanel(page)).toBeVisible();
  await expectNoHorizontalScroll(page);
});
