import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
      '47 tabs open. 5 résumé versions. Which one did you send?',
      'From search to interview, handled.',
      'Put your deputy to work. Free.',
      'Roles we find at companies like these',
      'Your whole search, in one place.',
      'Questions, answered.',
      'Your next job, with a deputy.',
    ]);
  });
});
