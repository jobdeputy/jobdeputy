import { expect, type Locator, type Page, test } from '@playwright/test';
import {
  doubleText,
  expectNoAccessibilityViolations,
  expectNoHorizontalScroll,
  expectTapTarget,
} from './checks.ts';
import { resumeCheck, SCREENS, showScreen, toOtherDefault, toResumes } from './screens.ts';
import { press } from './still.ts';

// #1022: the check of the default résumé, on the Résumés page.

test('a finding opens the editor at its place, and the saved edit clears it', async ({ page }) => {
  // The whole set-up first, as a screenshot's walk.
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toResumes(page);
  const check = resumeCheck(page);
  const finding = check.getByText('The only point under Software Engineer at Sample Bank');
  await expect(finding).toBeVisible();

  await press(
    check.getByRole('button', { name: 'Edit points under Software Engineer at Sample Bank' }),
  );
  const dialog = page.getByRole('dialog', { name: 'Edit Alex_Morgan_Resume' });
  const point = dialog.getByRole('textbox', {
    name: 'Point 1 for Software Engineer, Sample Bank',
  });
  await expect(point).toBeFocused();
  await expect(point).toBeInViewport();
  await point.fill('Built the card payments ledger, which settles 30,000 payments a day.');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(dialog).toBeHidden();
  await expect(finding).toHaveCount(0);
  await expect(check.getByRole('heading', { name: 'Readiness', exact: true })).toBeFocused();
});

test('a contact finding and a dates finding are each fixed in the app', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toOtherDefault(page, 'First_Draft');
  const check = resumeCheck(page);
  const dialog = page.getByRole('dialog', { name: 'Edit First_Draft' });
  const fix = async (finding: string, button: string, field: string, typed: string) => {
    await expect(check.getByText(finding)).toBeVisible();
    await press(check.getByRole('button', { name: button, exact: true }));
    const input = dialog.locator(':focus');
    await expect(input).toHaveAccessibleName(field);
    await expect(input).toBeInViewport();
    await input.fill(typed);
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
    await expect(check.getByText(finding)).toHaveCount(0);
  };

  await fix(
    'Your contact details have no phone number.',
    'Edit contact details at your phone number',
    'Phone',
    '+1 206 555 0100',
  );
  const more = check.getByRole('button', { name: /^Show \d+ more$/ }).first();
  await expectTapTarget(more);
  await press(more);
  await fix(
    'Web Developer at Example Maps has a start date but no end date.',
    'Edit dates of Web Developer at Example Maps',
    'End date',
    'Present',
  );
});

test('a school’s date is added from the check, and a school added and removed', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toOtherDefault(page, 'First_Draft');
  const check = resumeCheck(page);
  const dialog = page.getByRole('dialog', { name: 'Edit First_Draft' });
  const missing = check.getByText('BSc at State University has no date.');
  const none = check.getByText('No education is listed.');
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    await expect(dialog).toBeHidden();
  };

  await expect(missing).toBeVisible();
  await press(
    check.getByRole('button', { name: 'Edit education for BSc at State University', exact: true }),
  );
  const school = dialog.getByRole('group', { name: 'BSc at State University' });
  const end = school.getByRole('textbox', { name: 'End date' });
  await expect(end).toBeFocused();
  await expect(end).toBeInViewport();
  await end.fill('2016');
  await save();
  await expect(missing).toHaveCount(0);

  await press(page.getByRole('button', { name: 'Edit First_Draft' }));
  await press(dialog.getByRole('button', { name: 'Remove BSc at State University' }));
  await save();
  await expect(none).toBeVisible();

  await press(check.getByRole('button', { name: 'Edit education', exact: true }));
  const add = dialog.getByRole('button', { name: 'Add a school' });
  await expect(add).toBeFocused();
  await add.press('Enter');
  const added = dialog.getByRole('group', { name: 'New school 1' });
  await added.getByRole('textbox', { name: 'School or university' }).fill('City College');
  await added.getByRole('textbox', { name: 'End date' }).fill('2016');
  await save();
  await expect(none).toHaveCount(0);
});

test('a job is added from the check on a résumé with none', async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Get started free', exact: true })
    .filter({ visible: true })
    .first()
    .click();
  await toOtherDefault(page, 'First_Draft');
  const check = resumeCheck(page);
  const dialog = page.getByRole('dialog', { name: 'Edit First_Draft' });
  const none = check.getByText('There are no jobs listed.');
  const saveButton = dialog.getByRole('button', { name: 'Save changes' });

  await press(page.getByRole('button', { name: 'Edit First_Draft' }));
  for (const job of [
    'Web Developer, Example Maps',
    'Junior Developer, Sample Travel',
    'Shop Assistant, Sample Books',
  ]) {
    await press(dialog.getByRole('button', { name: `Remove ${job}`, exact: true }));
  }
  await saveButton.click();
  await expect(dialog).toBeHidden();
  await expect(none).toBeVisible();

  await press(check.getByRole('button', { name: 'Edit experience', exact: true }));
  const add = dialog.getByRole('button', { name: 'Add a job' });
  await expect(add).toBeFocused();
  await expect(add).toBeInViewport();
  await add.press('Enter');
  const job = dialog.getByRole('group', { name: 'New job 1', exact: true });
  await job.getByRole('textbox', { name: 'Job title' }).fill('Park Guide');
  await job.getByRole('textbox', { name: 'Start date' }).fill('Jan 2020');
  await job.getByRole('textbox', { name: 'End date' }).fill('Present');
  // The API takes no job without its employer: said at the field, and nothing is saved.
  await saveButton.click();
  const employer = job.getByRole('textbox', { name: 'Employer' });
  await expect(employer).toHaveAccessibleDescription(/^A job needs its employer/);
  await employer.fill('Example Parks');
  await saveButton.click();
  await expect(dialog).toBeHidden();
  await expect(none).toHaveCount(0);

  await press(page.getByRole('button', { name: 'Edit First_Draft' }));
  await expect(
    dialog.getByRole('group', { name: 'Park Guide, Example Parks', exact: true }),
  ).toBeVisible();
});

for (const name of [
  'resumes-check',
  'resumes-check-clear',
  'resumes-check-not-read',
  'resumes-edit-contact',
  'resumes-edit-dates',
  'resumes-edit-job',
  'resumes-edit-education',
  'resumes-edit-certification',
]) {
  test(`${name} has no accessibility violations and fits a phone`, async ({ page }) => {
    test.setTimeout(120_000);
    const screen = SCREENS.find((each) => each.name === name);
    if (!screen) throw new Error(`No screen ${name}`);
    await showScreen(page, screen);
    await expectNoAccessibilityViolations(page);
    for (const width of [430, 390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      await expectNoHorizontalScroll(page);
      await expectInside(page);
    }
    await doubleText(page);
    await expectNoHorizontalScroll(page);
    await expectInside(page);
  });
}

// The four buttons of a résumé that isn't the default left its name a few letters wide on a tablet.
// The widths are set here, not left to the iPad's project: a pull request runs only the
// screenshots on that one (e2e/devices.ts).
test('a résumé’s name keeps to one line beside or above its buttons', async ({ page }) => {
  test.setTimeout(120_000);
  const screen = SCREENS.find((each) => each.name === 'resumes-check-clear');
  if (!screen) throw new Error('No screen resumes-check-clear');
  await showScreen(page, screen);
  const rows = page.getByRole('list', { name: 'Your résumés' }).getByRole('listitem');
  for (const width of [768, 820, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ['Alex_Morgan_Resume', 'Tidy_Resume']) {
      const row = rows.filter({ hasText: name });
      // The name itself comes first; the buttons repeat it for a screen reader.
      const title = row.getByText(name, { exact: true }).first();
      await expect.poll(() => linesOf(title), `${name} at ${width}px`).toBeLessThan(1.5);
      const kind = row.getByText('PDF ·');
      await expect.poll(() => linesOf(kind), `${name}'s size at ${width}px`).toBeLessThan(1.5);
    }
    await expectNoHorizontalScroll(page);
  }
});

/** How many lines tall an element is. */
function linesOf(words: Locator) {
  return words.evaluate(
    (el) => el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight),
  );
}

/** Nothing in the editor, where it is open, or else in the check reaches past its card. */
async function expectInside(page: Page) {
  const dialog = page.getByRole('dialog');
  const card = (await dialog.count()) > 0 ? dialog : resumeCheck(page);
  const past = await card.evaluate((card) => {
    const right = card.getBoundingClientRect().right;
    return Array.from(
      card.querySelectorAll('button, a, p, h2, h3, h4, li, span, label, input, textarea'),
    )
      .filter((el) => el.getClientRects().length > 0 && !el.closest('.sr-only'))
      .filter((el) => el.getBoundingClientRect().right > right + 1)
      .map((el) => el.textContent || el.tagName);
  });
  expect(past, 'wider than its card').toEqual([]);
}
