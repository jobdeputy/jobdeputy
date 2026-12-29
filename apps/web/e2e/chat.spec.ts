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
  toChatReady,
  toJobs,
  toKeyGuide,
  turnChatOn,
} from './screens.ts';
import { openFold, press, settled } from './still.ts';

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

/** Everything on the page is inside it, and it is inside the window. */
async function expectFits(page: Page) {
  await expectNoHorizontalScroll(page);
  const over = await chatPanel(page).evaluate((panel) => {
    const { left, right } = panel.getBoundingClientRect();
    return (
      [...panel.querySelectorAll('*')]
        .filter((each) => !each.closest('.sr-only'))
        // Cut to its circle: what is outside it never shows.
        .filter((each) => !each.parentElement?.closest('[data-cropped]'))
        .filter((each) => {
          const box = each.getBoundingClientRect();
          return box.width > 0 && (box.left < left - 1 || box.right > right + 1);
        })
        .map((each) => each.outerHTML.slice(0, 120))
    );
  });
  expect(over, 'wider than the page').toEqual([]);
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
  await openChat(page);
  await toKeyGuide(page);
  await expect(chatPanel(page).getByRole('heading', { name: /How to get/ })).toBeFocused();
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  await press(chatPanel(page).getByRole('link', { name: 'I have my key: add it' }));
  await expect(page).toHaveURL(/\/settings\/ai$/);
});

test('it opens by the keyboard as every page does, its title first', async ({ page }) => {
  await start(page, toJobs);
  await chatButton(page).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/ask$/);
  await expect(chatButton(page)).toHaveAttribute('aria-current', 'page');
  await expect(chatPanel(page).getByRole('heading', { level: 1 })).toBeFocused();
  await page.goBack();
  await expect(chatPanel(page)).toHaveCount(0);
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

  await press(panel.getByRole('button', { name: 'New chat' }));
  await expect(panel.getByText('And now?')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'What is waiting on me?' })).toBeVisible();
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

test('a key that stops working says so under the newest message (#1217)', async ({ page }) => {
  await start(page, toChatReady);
  for (const message of ['One', 'Two', 'Three']) {
    await askChat(page, message);
    await answered(page);
  }
  await openSettings(page);
  await press(page.getByRole('main').getByRole('link', { name: /Your own AI key/ }));
  await openFold(page.locator('details').filter({ hasText: 'Use your own key' }));
  await press(page.getByRole('button', { name: 'Stop using it for the chat for OpenAI' }));
  await page.getByText('The chat may use this key.').waitFor({ state: 'detached' });
  await openChat(page);
  await expect(chatPanel(page).getByRole('button', { name: 'Start chatting' })).toBeInViewport();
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

test('a very long word stays inside the page', async ({ page }) => {
  await start(page, toChatReady);
  await askChat(page, 'x'.repeat(600));
  await answered(page);
  await expectFits(page);
});

test('it is in the middle of the app, and its box stays in reach (#1217)', async ({ page }) => {
  await start(page, toChatReady);
  const panel = chatPanel(page);
  const box = panel.getByRole('textbox', { name: 'Your message' });
  await expect(panel.getByRole('heading', { level: 1, name: /^What can I help/ })).toBeVisible();
  // Every question is on the first screen, over a phone's menu bar.
  await expect(panel.getByRole('button', { name: 'Change what I’m looking for' })).toBeInViewport({
    ratio: 1,
  });
  await expectFits(page);
  await expectNoAccessibilityViolations(page);
  const middle = await panel.evaluate((chat) => {
    const main = (chat.closest('main') as HTMLElement).getBoundingClientRect();
    const own = chat.getBoundingClientRect();
    return Math.abs(own.left - main.left - (main.right - own.right));
  });
  expect(middle, 'off the middle').toBeLessThanOrEqual(2);

  await press(panel.getByRole('button', { name: 'What should I apply to today?' }));
  await answered(page);
  await askChat(page, 'And after that?');
  await answered(page);
  await askChat(page, 'And then?');
  await answered(page);
  await settled(page);
  // The conversation scrolls, not the page: its end is on the screen, and so is the box.
  await expect(box).toBeInViewport({ ratio: 1 });
  await expect(panel.getByRole('button', { name: 'Try again' })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
    'the page scrolls too',
  ).toBeLessThanOrEqual(1);

  // Another page and back: the conversation is still there.
  await press(
    page.getByRole('navigation', { name: 'Primary' }).getByRole('link', { name: 'Résumés' }),
  );
  await expect(page).toHaveURL(/\/resumes$/);
  await openChat(page);
  await expect(panel.getByText('And then?')).toBeVisible();
});

test('at night, and in large text, it still fits (#1217)', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await start(page, toChatReady);
  await askChat(page, 'What should I apply to?');
  await answered(page);
  await expectNoAccessibilityViolations(page);
  await doubleText(page);
  await settled(page);
  await expectFits(page);
});
