import {
  devices,
  type PlaywrightTestOptions,
  type PlaywrightWorkerOptions,
  type Project,
} from '@playwright/test';

export type Device = Project<PlaywrightTestOptions, PlaywrightWorkerOptions>;

/**
 * #650: Chrome redraws only the part of a tile that changed, and the edges it smooths where that
 * part ends come out differently from run to run (20 to 53 pixels of the panda's outline). Whole
 * tiles are drawn the same each time.
 */
const WHOLE_TILES = { launchOptions: { args: ['--disable-partial-raster'] } };

/**
 * The devices the browser tests run on (decision 0012, amended in #622).
 *
 * - **all** (`pnpm test:e2e`; CI on `main`): every test on all seven.
 * - **pr** (`pnpm test:e2e:pr`, `E2E_DEVICES=pr`; CI on a pull request): every test on
 *   PR_DEVICES, one of each kind that breaks differently: a desktop on Chromium, a phone on
 *   WebKit (the only engine an iPhone has), and the narrowest screen. PROOF_DEVICES run only the
 *   screenshot proof and the look comparisons, so a PR still shows phone, tablet and desktop.
 *   Firefox, desktop Safari and the Pixel are tested after the merge, where a failure holds the
 *   release to prod (.github/workflows/web.yml).
 */
export const ALL_DEVICES: Device[] = [
  { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'], ...WHOLE_TILES } },
  { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] } },
  { name: 'desktop-safari', use: { ...devices['Desktop Safari'] } },
  { name: 'ipad', use: { ...devices['iPad (gen 11)'] } },
  { name: 'iphone', use: { ...devices['iPhone 15'] } },
  { name: 'pixel', use: { ...devices['Pixel 7'], ...WHOLE_TILES } },
  // The narrowest screen still in use (320px): where layouts overflow first.
  {
    name: 'small-phone',
    use: { ...devices['Pixel 7'], ...WHOLE_TILES, viewport: { width: 320, height: 640 } },
  },
];

/** On a pull request: every test. */
export const PR_DEVICES = ['desktop-chrome', 'iphone', 'small-phone'];
/** On a pull request: only the files in PROOF_FILES (the tablet, for the PR's proof). */
export const PROOF_DEVICES = ['ipad'];
/** The screenshot proof (screenshots.spec.ts) and the look comparisons (visual.spec.ts). */
export const PROOF_FILES = /(^|[\\/])(screenshots|visual)\.spec\.ts$/;

export type DeviceTier = 'all' | 'pr';

/** `E2E_DEVICES` as a tier: unset is all; an unknown value fails, never tests less by mistake. */
export function deviceTier(value: string | undefined): DeviceTier {
  if (value === undefined || value === '' || value === 'all') return 'all';
  if (value === 'pr') return 'pr';
  throw new Error(`E2E_DEVICES must be "pr" or "all", not "${value}"`);
}

/** Playwright's projects for a tier. */
export function projectsFor(tier: DeviceTier): Device[] {
  if (tier === 'all') return ALL_DEVICES;
  return ALL_DEVICES.flatMap((device) => {
    const name = device.name ?? '';
    if (PR_DEVICES.includes(name)) return [device];
    if (PROOF_DEVICES.includes(name)) return [{ ...device, testMatch: PROOF_FILES }];
    return [];
  });
}

/**
 * #622: how many failed tests end a part's run in CI (playwright.config.ts). Of the failed PR
 * runs measured (2026-12-12 to 20), none but a baseline refresh failed more than two parts, so
 * ten in one part is a broken change, not a list worth finishing.
 */
export const MAX_FAILURES = 10;
