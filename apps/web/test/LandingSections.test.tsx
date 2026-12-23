import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edgeColour } from '../src/components/landing/strips.tsx';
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
      'Companies whose roles you can apply to',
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
      'Roles we find at companies like these',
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

  it('draws no black bar in the AI strip: a black brand’s edge is a soft grey', () => {
    expect(edgeColour('#0D0D0D')).toBe('var(--color-line-strong)');
    expect(edgeColour('#1B1A18')).toBe('var(--color-line-strong)');
    expect(edgeColour('#4285F4')).toBe('#4285F4');
    expect(edgeColour('#D97757')).toBe('#D97757');
    expect(edgeColour(undefined)).toBeUndefined();
  });

  it('gives no chip in the AI strip a black top edge', async () => {
    await renderApp();
    const strip = document.getElementById('integrations') as HTMLElement;
    const edges = [...strip.querySelectorAll<HTMLElement>('[style*="border-top-color"]')].map(
      (chip) => chip.style.borderTopColor,
    );
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges)
      expect(edge).not.toMatch(/^(rgb\((0|13|27), (0|13|26), (0|13|24)\)|#0d0d0d|#000000)$/i);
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
});
