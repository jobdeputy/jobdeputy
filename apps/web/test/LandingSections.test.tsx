import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_THEMES } from '../src/components/landing/brand-logos.ts';
import { chipColours, edgeColour } from '../src/components/landing/strips.tsx';
import { copy } from '../src/copy/index.ts';
import { renderApp } from './render-app.tsx';

afterEach(cleanup);

describe('App (landing sections)', () => {
  it('takes the brand link back to the top of the start page without a reload', async () => {
    await renderApp();
    window.history.replaceState(null, '', '/#features');
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const brand = screen.getByRole('banner').querySelector('a[href="/"]') as HTMLAnchorElement;
    const notCancelled = fireEvent.click(brand);
    expect(notCancelled).toBe(false);
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
    expect(window.location.hash).toBe('');
    scrollTo.mockRestore();
  });

  it('links the header to the How it works and Integrations sections', async () => {
    await renderApp();
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    for (const [name, id] of [
      ['How it works', 'features'],
      ['Integrations', 'integrations'],
    ] as const) {
      expect(within(nav).getByRole('link', { name }).getAttribute('href')).toBe(`#${id}`);
      expect(document.getElementById(id)?.tagName).toBe('SECTION');
    }
  });

  it('lists each strip once for assistive technology, with a hidden copy for the loop', async () => {
    await renderApp();
    for (const label of [
      'Things people ask their deputy',
      'Example roles at companies you can apply to',
    ]) {
      const list = screen.getByRole('list', { name: label });
      const copyOfIt = list.nextElementSibling;
      expect(copyOfIt?.getAttribute('aria-hidden')).toBe('true');
      expect(copyOfIt?.children.length).toBe(list.children.length);
    }
    expect(
      within(screen.getByRole('list', { name: 'Things people ask their deputy' })).getByText(
        'Claude Code',
      ),
    ).toBeTruthy();
  });

  it('says the companies strip shows examples: its title, its name and every row (#1031)', async () => {
    await renderApp();
    const section = document.getElementById('companies-title')?.closest('section') as HTMLElement;
    expect(within(section).getByRole('heading', { level: 2 }).textContent).toMatch(/\bexample/i);
    const list = within(section).getByRole('list');
    expect(list.getAttribute('aria-label')).toMatch(/\bexample/i);
    // Both rows of the loop: the one read aloud and its hidden copy, which is on screen too.
    const rows = [...section.querySelectorAll('li')];
    expect(rows).toHaveLength(copy.landing.companies.finds.length * 2);
    for (const row of rows) {
      expect(row.textContent).toMatch(/% fit/);
      expect(row.textContent).toMatch(/example/i);
      // Nor a time, which reads as a live find.
      expect(row.textContent).not.toMatch(/\bago\b|\bfound\b|just now/i);
    }
  });

  it('keeps the hero the only section that is a direct child of main', async () => {
    await renderApp();
    expect(document.querySelectorAll('main > section')).toHaveLength(1);
  });

  it('shows the sections under the hero in order', async () => {
    await renderApp();
    const titles = within(screen.getByRole('main'))
      .getAllByRole('heading', { level: 2 })
      .map((heading) => heading.textContent);
    expect(titles).toEqual([
      'Applying to 100 jobs manually? Those days are over.',
      'Example roles at companies like these',
      '47 tabs open. 5 résumé versions. Which one did you send?',
      'From search to interview, handled.',
      'Put your deputy to work. Free.',
      'Questions, answered.',
      'Your next job, with a deputy.',
    ]);
  });

  it('has no deputy walking down a thread beside the sections: the sections stand alone', async () => {
    await renderApp();
    const flow = document.querySelector('main > section + div') as HTMLElement;
    // Behind the sections only the colour washes (one hidden layer); no thread, no extra panda.
    const decorations = [...flow.children].filter((child) => child.tagName !== 'SECTION');
    expect(decorations).toHaveLength(1);
    expect(flow.querySelectorAll(':scope > div svg')).toHaveLength(0);
  });

  it('answers storage in the FAQ as safe in the cloud, never naming a country or Region', () => {
    const { items } = copy.landing.faq;
    const storage = items.find((item) => item.question.startsWith('Who can see'));
    expect(storage?.answer).toContain('stored safely in the cloud');
    for (const item of items) expect(item.answer).not.toMatch(/United States|us-east|Region|AWS/);
    for (const question of [
      'How long does it take to set up?',
      'Does it work for my field, not just tech?',
      'What if I don’t like a tailored résumé?',
      'Will my current employer find out I’m looking?',
      'Can I use it outside the US?',
    ])
      expect(items.map((item) => item.question)).toContain(question);
  });

  it('gives every AI app that is light by day its own dark chat window at night (#602)', () => {
    const light = (hex: string) => {
      const n = Number.parseInt(hex.slice(1), 16);
      return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 128;
    };
    for (const theme of ASSISTANT_THEMES) {
      if (!light(theme.bg)) continue;
      expect(theme.night, theme.name).toBeDefined();
      expect(light(theme.night?.bg ?? '#ffffff'), theme.name).toBe(false);
      expect(light(theme.night?.text ?? '#000000'), theme.name).toBe(true);
    }
  });

  it('draws no black bar in the AI strip: a black brand’s edge is a soft grey', () => {
    expect(edgeColour('#0D0D0D')).toBe('var(--color-line-strong)');
    expect(edgeColour('#1B1A18')).toBe('var(--color-line-strong)');
    expect(edgeColour('#4285F4')).toBe('#4285F4');
    expect(edgeColour('#D97757')).toBe('#D97757');
    expect(edgeColour(undefined)).toBeUndefined();
  });

  it('colours each AI chip all the way round in its app’s colour, never black', async () => {
    await renderApp();
    const strip = document.getElementById('integrations') as HTMLElement;
    // jsdom drops color-mix() styles, so the chips are found by their border (chipColours, tested
    // below, gives the colours).
    const chips = [...strip.querySelectorAll<HTMLElement>('[class*="border-2 "]')];
    expect(chips.length).toBeGreaterThan(0);
    for (const chip of chips) {
      expect(chip.className).not.toContain('border-t-[3px]');
      expect(chip.getAttribute('style') ?? '').not.toMatch(/#0d0d0d|#000000|#1b1a18/i);
    }
  });

  it('lets the strips’ chip shadows fade out instead of ending in a hard line', async () => {
    await renderApp();
    for (const strip of document.querySelectorAll('[class*="group/marquee"]')) {
      // Clipped (overflow hidden), so it needs room below for an 8px-offset, 22px shadow.
      expect(strip.className).toContain('pb-9');
      // …pulled back by a negative margin, so the sections keep their spacing.
      expect(strip.className).toMatch(/(^|\s)-mb-\d+(\s|$)/);
      expect(strip.className).not.toMatch(/(^|\s)py-2(\s|$)/);
    }
  });

  it('tints a chip faintly in its app’s colour, with a softer border of it', () => {
    expect(chipColours('#4285F4')).toEqual({
      borderColor: 'color-mix(in srgb, #4285F4 80%, transparent)',
      backgroundColor: 'color-mix(in srgb, #4285F4 10%, var(--color-white))',
    });
    expect(chipColours(undefined)).toBeUndefined();
  });
});
