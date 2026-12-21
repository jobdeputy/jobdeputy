# Accessibility

We want everyone to be able to use JobDeputy, with a keyboard, a screen reader, zoom or a small phone. This page says what we check, what we don't yet, and how to tell us about a barrier.

## What we aim for

The web app aims to meet [WCAG 2.2](https://www.w3.org/TR/WCAG22/) at level AA. We have not had an outside audit, so we don't claim that it conforms.

## What we check

Every change to the web app runs browser tests before it can merge ([docs/testing.md](docs/testing.md)):

- **Automatic checks on the main screens** with [axe](https://github.com/dequelabs/axe-core) against the WCAG 2.2 A and AA rules it can test, such as colour contrast, names for controls and form labels.
- **Keyboard use** of some flows, such as signing in, in the browser tests.
- **Seven devices and three browser engines:** desktop Chrome, Firefox and Safari, an iPad, an iPhone, a Pixel, and a phone 320px wide, so pages fit without sideways scrolling.

In the design:

- One visible focus ring on every control, chosen for contrast against the page.
- Dialogs, drawers and menus are built on Radix components, which handle focus and screen-reader roles.
- Animation is reduced or removed when your system asks for reduced motion.

## What we know is missing

- **Automatic checks find only some problems.** We have not done a full manual review with screen readers such as VoiceOver, NVDA or TalkBack.
- **The browser extension** is not covered by the automatic checks.
- **English only**, for now.
- **No dark or high-contrast theme.** The app follows your browser's zoom and text size.
- **Other sites.** JobDeputy sends you to employers' application forms and can fill them in. We don't control how accessible those sites are.
- **Using JobDeputy from an AI assistant** depends on that assistant's own app.

## Tell us about a barrier

If something stops you, or is harder than it should be, please tell us:

- [Open an issue](https://github.com/jobdeputy/jobdeputy/issues/new/choose) and choose *Bug report*. We add the `accessibility` label.
- Or write to <support@jobdeputy.com> if you would rather not post in public.

It helps to say which page, which browser and device, and which assistive technology you use. JobDeputy is run by volunteers, so we can't promise a reply time, but we read every report and treat a barrier as a bug.
