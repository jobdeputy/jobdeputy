# 0012: Web UI styling (Tailwind + shadcn/ui) and browser testing (Playwright)

- **Status:** Accepted; amended 2026-12-20 (a pull request tests three of the seven devices, [below](#amended-2026-12-20-a-pull-request-tests-three-devices-622))
- **Date:** 2026-11-13
- **Task:** #14

## Context

The round 7 prototype's landing page is one hand-written HTML file of about 7,800 lines with 58 media queries. The real app must work on every device class without hand-tuned breakpoints per page, and it needs automated proof of that, on real browser engines.

## Options considered

1. **Tailwind CSS v4 + shadcn/ui (Radix):** utility classes with mobile-first breakpoints, and the theme is our own tokens. shadcn copies accessible components (dialog, drawer, select) into the repo, so we own and restyle them.
2. **MUI, Mantine, or Chakra:** complete component kits, but each brings its own look. Matching the approved prototype means overriding it everywhere.
3. **Bootstrap:** the same overriding problem, and a dated look.

For tests:

1. **Playwright:** runs real Chromium, Firefox, and WebKit (Safari's engine), has built-in phone and tablet profiles, waits for elements automatically, and runs tests in parallel for free.
2. **Cypress:** WebKit support is experimental, and parallel runs need its paid cloud.

## Decision

- **Styling:** Tailwind CSS v4 through `@tailwindcss/vite`, with components from shadcn/ui on Radix (`apps/web/components.json`). Pages use Tailwind classes. Hand-written CSS is limited to `src/styles/` (tokens, base styles, keyframes, and container-query layout arithmetic such as the landing page's story stage, which Tailwind cannot express readably).
- **Tokens:** the prototype's values sit in Tailwind's `@theme` (`src/styles/tokens.css`), and Tailwind's default palette is switched off, so only brand colours exist. shadcn's role names (`primary`, `muted`, `ring`, …) point at the brand tokens. Values are unchanged from round 7. Variable names gain Tailwind's namespace (`--ink` → `--color-ink`, `--shadow` → `--shadow-panel`); the prototype's `--muted` text colour is `muted-foreground`, because shadcn uses `muted` for a background.
- **Focus ring:** one ring for every control, 2px solid `green` with a 3px offset (the `ring` role). The prototype mixed this with a 3px `green-line` ring, which is about 1.5:1 against paper and fails WCAG's 3:1 for focus indicators.
- **Breakpoints:** Tailwind's defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280), mobile first. The prototype's own breakpoints (540, 720, 880, 1050) are not copied.
- **Tests:** Vitest + Testing Library for component behaviour (`apps/web/test/`). Playwright for the built app in real browsers (`apps/web/e2e/`) on seven devices: desktop Chrome, Firefox, and Safari; iPad; iPhone; Pixel; and a 320px-wide phone. Shared checks: no sideways scroll, and no WCAG 2.2 A/AA violations that axe finds.
- **Translation-ready, not translated:** the launch is English and US-only. Every UI string lives in `src/copy/en.ts`, and components read it through `@/copy/index.ts` (`Copy` fixes the keys, not the words). Use logical spacing (`ps-`/`pe-`/`ms-`/`me-`, `start-`/`end-`) instead of left and right, `Intl` for dates and numbers, and whole sentences per entry. Adding a language later means adding a file with the same keys and an i18n library, with no component rewrites.

## Why

The prototype is a custom design, so a kit with its own look would fight it; Tailwind's theme *is* our tokens. shadcn gives keyboard and screen-reader behaviour we would otherwise build by hand. Playwright is the only option that tests Safari's engine properly, which matters because iPhone users only have WebKit.

## Consequences

- Off-brand colours cannot be used by accident; a new colour needs a token, and token changes need approval (CLAUDE.md).
- **Screenshot proof on every UI PR:** CI screenshots each screen in `e2e/screenshots.spec.ts` on all seven devices and posts them as one PR comment. The images live on the `ui-screenshots` branch, rewritten as a single commit holding each PR's last 3 pushes, kept until 30 days after the PR closes, so it stays small. The URLs carry the push, so a browser never shows stale shots. Shots are posted only when the browser tests pass. The posting job has a write token, so it never installs or runs dependency code, and it is skipped for forks and Dependabot.
- Automatic screenshot *comparison* (failing on visual change) is not set up yet. Font rendering differs between macOS and Linux, so baselines must come from CI's Linux browsers; it arrives with the landing page (#14, part B).
- Every UI change gets a senior UI review against the prototype before handover (spacing, tokens, breakpoints, accessibility), and any inconsistencies are fixed in the same PR.

## Amended 2026-12-20: a pull request tests three devices (#622)

**Why.** Measured over 9 days (1,000 workflow runs): the browser tests were 75% of all CI time, and one run held 16 of the organisation's 20 job places for about 15 minutes. That is why agents were held to 2 open PRs. Most of what the tests catch shows on any device.

**Change** (the maintainer's call, 2026-12-20).

- **A pull request** runs every test on desktop Chrome, the iPhone and the 320px phone: a desktop on Chromium, a phone on WebKit, and the narrowest screen. The iPad runs only the screenshot proof and the look comparisons, so a PR's comment still shows phone, tablet and desktop. That is about half the tests, in 8 parts instead of 16 (5, and `main` in 10, since #648 on 2026-12-21: the tests take 58% of their time, and fewer parts leave runner places to other runs).
- **`main`** runs every test on all seven devices after each merge that changes the web app, as before. Firefox, desktop Safari and the Pixel are tested there first.
- **Unless `main`'s browser tests pass, the release to prod is held** (a `release-hold` issue, opened and closed by the Web workflow; Release prod waits for a run still going on its build before it reads the holds), so a break on a device a PR did not test does not reach prod by itself. Dev gets the build.
- **The look comparisons are a job of their own** and hold no release: on `main` they fail whenever baselines are out of date, which is a reminder, not a broken app.
- **CI tries a failed test once more** and names every test that needed it. This replaces "no retries" for CI only: a flaky test is still fixed at its cause.

**Given up.** A break only on Firefox, desktop Safari, the Pixel or (beyond its screenshots) the iPad is found after the merge, not before. It costs a fix-forward PR and a held release instead of a red PR.

Where it lives: `apps/web/e2e/devices.ts`, `.github/workflows/web.yml`, `scripts/web-release-hold.mjs`; what runs where is in [testing.md](../testing.md#browser-tests-what-runs-where-622).
