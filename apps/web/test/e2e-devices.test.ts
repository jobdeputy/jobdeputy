// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_DEVICES,
  deviceTier,
  MAX_FAILURES,
  PR_DEVICES,
  PROOF_DEVICES,
  PROOF_FILES,
  projectsFor,
} from '../e2e/devices.ts';

// #622 (decision 0012, amended): a pull request's browser tests run on three of the seven
// devices, and the tablet only for the screenshot proof; `main` runs all seven.
const names = (tier: 'all' | 'pr') => projectsFor(tier).map((project) => project.name);

describe('the browser tests’ devices', () => {
  it('are all seven unless a pull request asks for fewer', () => {
    expect(names('all')).toEqual([
      'desktop-chrome',
      'desktop-firefox',
      'desktop-safari',
      'ipad',
      'iphone',
      'pixel',
      'small-phone',
    ]);
    expect(projectsFor('all').every((project) => project.testMatch === undefined)).toBe(true);
    expect(deviceTier(undefined)).toBe('all');
    expect(deviceTier('')).toBe('all');
    expect(deviceTier('all')).toBe('all');
    expect(deviceTier('pr')).toBe('pr');
  });

  it('draw whole tiles on every Chromium device, so a shot is the same each run (#650)', () => {
    for (const { name, use } of ALL_DEVICES) {
      const args = use?.launchOptions?.args ?? [];
      const chromium = use?.defaultBrowserType === 'chromium';
      expect([name, args.includes('--disable-partial-raster')]).toEqual([name, chromium]);
    }
  });

  it('never test less because of a mistyped tier', () => {
    expect(() => deviceTier('PR')).toThrow(/E2E_DEVICES/);
    expect(() => deviceTier('three')).toThrow(/E2E_DEVICES/);
  });

  it('on a pull request: every test on a Chromium desktop, a WebKit phone and the 320px phone', () => {
    const full = projectsFor('pr').filter((project) => project.testMatch === undefined);
    expect(full.map((project) => project.name)).toEqual([
      'desktop-chrome',
      'iphone',
      'small-phone',
    ]);
    const use = (name: string) => full.find((project) => project.name === name)?.use;
    expect(use('desktop-chrome')?.defaultBrowserType).toBe('chromium');
    expect(use('iphone')?.defaultBrowserType).toBe('webkit');
    expect(use('iphone')?.isMobile).toBe(true);
    expect(use('small-phone')?.viewport?.width).toBe(320);
  });

  it('on a pull request: the tablet takes only the screenshot proof and the look comparisons', () => {
    const proof = projectsFor('pr').filter((project) => project.testMatch !== undefined);
    expect(proof.map((project) => project.name)).toEqual(['ipad']);
    expect(proof[0]?.testMatch).toBe(PROOF_FILES);
    expect(PROOF_FILES.test('/repo/apps/web/e2e/screenshots.spec.ts')).toBe(true);
    expect(PROOF_FILES.test('/repo/apps/web/e2e/visual.spec.ts')).toBe(true);
    expect(PROOF_FILES.test('/repo/apps/web/e2e/landing.spec.ts')).toBe(false);
    expect(PROOF_FILES.test('/repo/apps/web/e2e/compare-screenshots.spec.ts')).toBe(false);
  });

  it('name only devices that exist, each once', () => {
    const all = ALL_DEVICES.map((device) => device.name);
    for (const name of [...PR_DEVICES, ...PROOF_DEVICES]) expect(all).toContain(name);
    expect(new Set([...PR_DEVICES, ...PROOF_DEVICES]).size).toBe(
      PR_DEVICES.length + PROOF_DEVICES.length,
    );
  });

  // A PR that brings new baselines is checked against them before it merges, so every device
  // the baselines are made for must run visual.spec.ts on a pull request.
  it('cover every device the look comparisons use, on a pull request too', () => {
    const spec = readFileSync(join(__dirname, '..', 'e2e', 'visual.spec.ts'), 'utf8');
    const compared = spec.match(/^const DEVICES = \[(.+)\];$/m)?.[1]?.match(/[a-z-]+/g);
    expect(compared?.length).toBeGreaterThan(0);
    for (const name of compared ?? []) expect(names('pr')).toContain(name);
  });

  // CLAUDE.md: a PR that changes a screen shows it on a phone, a tablet and a desktop.
  it('give a pull request’s screenshot proof a phone, a tablet and a desktop', () => {
    const kinds = projectsFor('pr').map((project) => {
      const width = project.use?.viewport?.width ?? 0;
      return width < 600 ? 'phone' : width < 1100 ? 'tablet' : 'desktop';
    });
    expect(new Set(kinds)).toEqual(new Set(['phone', 'tablet', 'desktop']));
  });
});

describe('a part of the browser tests in CI (#622)', () => {
  const config = readFileSync(join(import.meta.dirname, '..', 'playwright.config.ts'), 'utf8');

  it('stops after ten failed tests, and runs to the end on a person’s machine', () => {
    expect(MAX_FAILURES).toBe(10);
    expect(config).toContain('maxFailures: process.env.CI ? MAX_FAILURES : 0');
  });

  it('never stops at the first failure: one run shows every test a change breaks', () => {
    expect(MAX_FAILURES).toBeGreaterThan(1);
  });
});

describe('the walks to each screen (#622)', () => {
  const read = (file: string) => readFileSync(join(import.meta.dirname, '..', 'e2e', file), 'utf8');
  const screens = read('screens.ts');
  const checks = read('checks.ts');

  it('pass the test build’s server work on the page’s clock, not the wall’s', () => {
    // The screens that walk were 92% of the browser tests' time, most of it waiting: a résumé
    // checked (6 s), a link read (8 s), a résumé tailored (6 s), before almost every screen. A walk that waits with a time limit of
    // its own is waiting for the server's work, so it goes through serverWork.
    expect(screens).toContain('hasOwnClock(page);');
    expect(screens.match(/serverWork\(/g)?.length).toBeGreaterThan(20);
    expect(checks.match(/await serverWork\(/g)).toHaveLength(2);
  });

  it('keep the wall clock’s pace only for a résumé’s stages on the way to Ready', () => {
    // Two waits: the set-up's and the Résumés page's "Checking it for malware". Moved on in
    // steps, their row was caught with the focus already on it. A new plain wait with a limit
    // fails here: use serverWork, or say why not and raise this count.
    expect(screens.match(/\.waitFor\(\{\s*timeout:/g)).toHaveLength(2);
  });
});
