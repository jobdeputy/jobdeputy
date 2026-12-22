import { readFileSync } from 'node:fs';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { withExtension } from './extension.ts';

const FORM = readFileSync(
  new URL('../test/fixtures/greenhouse-form.html', import.meta.url),
  'utf8',
);

/** What Chrome's policy refused on this page, the content script's own world included. */
async function refusedOn(context: BrowserContext, page: Page) {
  const refused: string[] = [];
  const session = await context.newCDPSession(page);
  session.on('Audits.issueAdded', ({ issue }) => {
    const details = issue.details.contentSecurityPolicyIssueDetails;
    if (details) refused.push(details.contentSecurityPolicyViolationType);
  });
  await session.send('Audits.enable');
  return refused;
}

test('no part of the extension tries eval, which Chrome refuses', async () => {
  const { context, id, close } = await withExtension({ offline: true });
  try {
    const popup = await context.newPage();
    const inPopup = await refusedOn(context, popup);
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await expect(popup.getByRole('heading', { level: 1, name: 'JobDeputy' })).toBeVisible();
    // An inline script is refused too: once that is heard, an eval before it would have been.
    await popup.evaluate(() => {
      const script = document.createElement('script');
      script.textContent = '0';
      document.body.append(script);
    });
    await expect.poll(() => inPopup).toContain('kInlineViolation');
    expect(inPopup).not.toContain('kEvalViolation');

    // On an employer's form, where the content script runs.
    await context.route('https://job-boards.greenhouse.io/**', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: FORM,
      }),
    );
    const form = await context.newPage();
    const onForm = await refusedOn(context, form);
    await form.goto('https://job-boards.greenhouse.io/acme/jobs/1');
    await expect(form.locator('jobdeputy-panel')).toBeAttached();
    expect(onForm).not.toContain('kEvalViolation');

    // The service worker has no page to listen on: Zod was told before any schema was made.
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const told = await worker.evaluate(
      () => (globalThis as { __zod_globalConfig?: { jitless?: boolean } }).__zod_globalConfig,
    );
    expect(told?.jitless).toBe(true);
  } finally {
    await close();
  }
});
