import { defineConfig } from '@playwright/test';
import { deviceTier, MAX_FAILURES, projectsFor } from './e2e/devices.ts';

// Not vite preview's default (4173), so a preview someone left running is never tested by mistake.
const port = 4319;

/**
 * End-to-end tests run against the production build (vite preview) on every device class we
 * support. `--mode e2e` builds the same production bundle and adds the component gallery
 * (gallery.html), which the shipped build leaves out, in its own `dist-e2e/`. See docs/testing.md and decision 0012.
 *
 * #622: a pull request is tested on three of the seven devices (`E2E_DEVICES=pr`,
 * `pnpm test:e2e:pr`); `main` on all seven (e2e/devices.ts says which and why).
 */
export default defineConfig({
  testDir: './e2e',
  // Local design previews held open by hand (git-ignored): never part of a test run.
  testIgnore: ['**/_demo/**'],
  globalSetup: './e2e/global-setup.ts',
  // In CI: which screenshots differ from main's, so the PR comment shows only those.
  globalTeardown: './e2e/compare-screenshots.ts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  // #622: in CI a failed test is tried once more, so one slow page doesn't cost a whole run. A
  // test that needed it is still a bug to fix: e2e/flaky-reporter.ts names each one on the run.
  // Locally there is no second try: a flaky test shows as it is.
  retries: process.env.CI ? 1 : 0,
  // #622: in CI a part stops after this many failed tests (each already tried twice). A normal
  // failure still shows every test it breaks; a change that breaks them all stops in minutes
  // instead of running every test twice. Locally a run goes to the end.
  maxFailures: process.env.CI ? MAX_FAILURES : 0,
  reporter: process.env.CI
    ? [
        ['github'],
        ['html', { open: 'never' }],
        ['./e2e/flaky-reporter.ts', { flakyFile: 'test-results/flaky.txt' }],
      ]
    : 'list',
  // Visual baselines (e2e/visual.spec.ts): one PNG per screen and device, made on Linux by the
  // "Update screenshot baselines" workflow. A shot may differ from its baseline in 5 pixels, no
  // more, however tall the page (#1074): a share of the page's pixels (0.1%, 7,860 of the home
  // page's) hid a header control that was gone. Measured on Linux on the home page: hiding a
  // header control changes 132 pixels or more, swapping one short word 11 or more, and loading
  // the page again none. (Playwright does not count anti-aliased pixels or tiny colour shifts.)
  expect: { toHaveScreenshot: { maxDiffPixels: 5, animations: 'disabled' } },
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}--{projectName}{ext}',
  // Baselines are written only on purpose (--update-snapshots), never filled in by a test run.
  updateSnapshots: 'none',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    // Kept only for a failed test; without its screenshots, which made every test's recording
    // large enough to fill CI's disk (the DOM snapshots still show each step).
    trace: { mode: 'retain-on-failure', screenshots: false },
    // #217: one zone wherever it runs (CI's is UTC), so a time on a screen reads the same.
    timezoneId: 'UTC',
  },
  projects: projectsFor(deviceTier(process.env.E2E_DEVICES)),
  webServer: {
    command: `vite build --mode e2e && vite preview --mode e2e --outDir dist-e2e --host 127.0.0.1 --port ${port} --strictPort`,
    url: `http://127.0.0.1:${port}`,
    // Always build and serve fresh: reusing a server could test stale code.
    reuseExistingServer: false,
  },
});
