import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  brandingSvg,
  LOGIN_BRANDING_SETTINGS,
  loginBackgroundSvg,
  squareSvg,
} from '../lib/constructs/login-branding.js';
import { REPO_ROOT } from '../lib/constructs/node-function.js';

const tokens = readFileSync(join(REPO_ROOT, 'apps/web/src/styles/tokens.css'), 'utf8');
const mark = readFileSync(join(REPO_ROOT, 'apps/web/public/jobdeputy-mark.svg'), 'utf8');

/** `RRGGBBAA` colours anywhere in the settings. */
function colours(value: unknown): string[] {
  if (typeof value === 'string') return /^[0-9a-f]{8}$/.test(value) ? [value] : [];
  if (value && typeof value === 'object') return Object.values(value).flatMap(colours);
  return [];
}

describe('managed login branding (#54, #111)', () => {
  it("uses only the web app's colours (tokens.css), solid or as ink at an opacity", () => {
    const solid = new Set(
      [...tokens.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/g)].map(([, hex = '']) =>
        hex.length === 3 ? [...hex].map((digit) => digit + digit).join('') : hex,
      ),
    );
    for (const colour of new Set(colours(LOGIN_BRANDING_SETTINGS))) {
      const [rgb, alpha] = [colour.slice(0, 6), colour.slice(6)];
      if (alpha === 'ff') {
        // dangerWash is the one tint: danger ink on white at about 8%.
        if (colour !== 'fdf0ebff') expect(solid, colour).toContain(rgb);
      } else {
        // Lines: ink at an opacity by day, white at an opacity at night (#910).
        expect(['1b1a18', 'ffffff'], colour).toContain(rgb);
        const opacity = (Number.parseInt(alpha, 16) / 255).toFixed(2);
        const channel = rgb === 'ffffff' ? '255, 255, 255' : '27, 26, 24';
        expect(tokens, colour).toContain(`rgba(${channel}, ${opacity})`);
      }
    }
  });

  it('follows the browser, day or night (#910)', () => {
    expect(LOGIN_BRANDING_SETTINGS.categories.global.colorSchemeMode).toBe('DYNAMIC');
  });

  it('gives every part that has day colours its night colours too (#910)', () => {
    const missing: string[] = [];
    const walk = (value: unknown, path: string) => {
      if (!value || typeof value !== 'object') return;
      const node = value as Record<string, unknown>;
      if ('lightMode' in node && !('darkMode' in node)) missing.push(path);
      for (const [key, child] of Object.entries(node)) walk(child, `${path}.${key}`);
    };
    walk(LOGIN_BRANDING_SETTINGS, 'settings');
    expect(missing).toEqual([]);
  });

  it('keeps night text readable on the night form and page (#910)', () => {
    const lum = (hex: string) => {
      const [r, g, b] = [0, 2, 4].map((i) => {
        const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
      return (x + 0.05) / (y + 0.05);
    };
    const { components, componentClasses } = LOGIN_BRANDING_SETTINGS;
    const form = components.form.darkMode.backgroundColor;
    const page = components.pageBackground.darkMode.color;
    const text = [
      componentClasses.inputLabel.darkMode.textColor,
      componentClasses.inputDescription.darkMode.textColor,
      componentClasses.link.darkMode.defaults.textColor,
      components.pageText.darkMode.bodyColor,
      components.pageText.darkMode.descriptionColor,
    ];
    for (const colour of text) {
      expect(contrast(colour, form), colour).toBeGreaterThanOrEqual(4.5);
      expect(contrast(colour, page), colour).toBeGreaterThanOrEqual(4.5);
    }
    const button = components.primaryButton.darkMode.defaults;
    expect(contrast(button.textColor, button.backgroundColor)).toBeGreaterThanOrEqual(4.5);
  });

  it('drops only what managed login refuses from the mark', () => {
    const clean = brandingSvg(mark);
    expect(clean).not.toMatch(/<svg\b[^>]*\b(?:role|aria-[a-z]+)=/);
    expect(clean).not.toMatch(/feDropShadow|<filter|\sfilter=|\sdata-[a-z-]+=/);
    // The artwork stays: the same shapes, title, and viewBox.
    expect(clean.match(/<(?:path|circle|ellipse|rect)\b/g)?.length).toBe(
      mark.match(/<(?:path|circle|ellipse|rect)\b/g)?.length,
    );
    expect(clean).toContain('<title id="mark-title">JobDeputy</title>');
    expect(clean).toContain('viewBox="70 15 400 290"');
  });

  it('squares the favicon around the art', () => {
    expect(squareSvg('<svg viewBox="70 15 400 290">')).toBe('<svg viewBox="70 -40 400 400">');
    expect(squareSvg('<svg viewBox="0 0 10 20">')).toBe('<svg viewBox="-5 0 20 20">');
    expect(squareSvg('<svg viewBox=" 0,0, 20 10">')).toBe('<svg viewBox="0 -5 20 20">');
    expect(() => squareSvg('<svg width="10">')).toThrow(/viewBox/);
  });
});

describe('loginBackgroundSvg (#440)', () => {
  const svg = loginBackgroundSvg();
  it('draws the soft shapes in the tokens colours, with no filter managed login refuses', () => {
    for (const name of ['paper', 'orange-soft', 'green-soft', 'blue-soft']) {
      const token = `--color-${name}`;
      const hex = new RegExp(`${token}:\\s*#([0-9a-fA-F]{6})`).exec(tokens)?.[1]?.toLowerCase();
      expect(hex, token).toBeDefined();
      expect(svg.toLowerCase()).toContain(`#${hex}`);
    }
    expect(svg).not.toMatch(/filter|<script|href="http/);
    expect(LOGIN_BRANDING_SETTINGS.components.pageBackground.image.enabled).toBe(true);
  });

  it('draws the night background in the night tokens (#910)', () => {
    const night = loginBackgroundSvg('night').toLowerCase();
    const block = tokens.slice(tokens.indexOf('[data-mode="night"]'));
    for (const name of ['paper', 'orange-soft', 'green-soft', 'blue-soft']) {
      const hex = new RegExp(`--color-${name}:\\s*#([0-9a-fA-F]{6})`)
        .exec(block)?.[1]
        ?.toLowerCase();
      expect(hex, name).toBeDefined();
      expect(night).toContain(`#${hex}`);
    }
  });
});
