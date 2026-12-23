import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ClaudeGuidePage, CodingAppsGuidePage } from '../src/components/public/guide-page.tsx';
import { GUIDES, guideFaqData } from '../src/components/public/guides.ts';
import { pageHead } from '../src/components/public/page-head.ts';
import {
  GUIDE_CLAUDE_PATH,
  GUIDE_CODING_APPS_PATH,
  GUIDE_PATHS,
  GUIDE_TAILORING_PATH,
  isPublicPage,
  PUBLIC_PATHS,
  publicPageAt,
} from '../src/components/public/public-paths.ts';
import { SiteFooter } from '../src/components/public/site-footer.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import type { McpConnect } from '../src/lib/config.ts';
import { renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const VALUES: McpConnect = {
  url: 'https://api.example/mcp',
  clientId: 'client-123',
  claudeCodeClientId: 'code-456',
};

function renderGuide(values: McpConnect | null) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ClaudeGuidePage read={async () => values} />
    </QueryClientProvider>,
  );
}

describe('the guide pages (#788)', () => {
  it('are public pages, each with its own words, name and description', () => {
    expect(GUIDE_CLAUDE_PATH).toBe('/job-search-with-claude');
    expect(GUIDE_CODING_APPS_PATH).toBe('/job-search-with-cursor-vscode-codex');
    expect(GUIDE_TAILORING_PATH).toBe('/tailor-resume-with-ai');
    for (const path of GUIDE_PATHS) {
      expect(PUBLIC_PATHS).toContain(path);
      expect(isPublicPage(path)).toBe(true);
      expect(isPublicPage(`${path}/`)).toBe(true);
      expect(publicPageAt(`${path}/`)).toBe(path);
      const guide = GUIDES[path];
      const head = pageHead(path);
      expect(head.title).toBe(`${guide.tabTitle} · JobDeputy`);
      expect(head.url).toBe(`https://jobdeputy.com${path}`);
      // A search engine cuts a longer description short.
      expect(head.description).toBe(guide.metaDescription);
      expect(head.description.length).toBeLessThanOrEqual(160);
      // Each question has its own anchor.
      const ids = guide.sections.map((section) => section.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    for (const name of ['tabTitle', 'footerName', 'title'] as const) {
      const names = GUIDE_PATHS.map((path) => GUIDES[path][name]);
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('gives a search engine every question with its answer as plain text', () => {
    for (const path of GUIDE_PATHS) {
      const data = JSON.parse(guideFaqData(path));
      expect(data['@type']).toBe('FAQPage');
      expect(data.mainEntity.map((one: { name: string }) => one.name)).toEqual(
        GUIDES[path].sections.map((section) => section.title),
      );
      for (const question of data.mainEntity) {
        expect(question.acceptedAnswer.text.length).toBeGreaterThan(0);
        // No link slot is left as it is written in the copy.
        expect(question.acceptedAnswer.text).not.toMatch(/[{}]/);
      }
    }
    const claude = JSON.parse(guideFaqData(GUIDE_CLAUDE_PATH));
    const texts: string[] = claude.mainEntity.map(
      (one: { acceptedAnswer: { text: string } }) => one.acceptedAnswer.text,
    );
    expect(texts.some((text) => text.includes('on the Help page'))).toBe(true);
    expect(texts.some((text) => text.includes('“Where do I stand with my job search?”'))).toBe(
      true,
    );
    // Paragraphs stay apart, and a link to another guide reads as that guide's name.
    const coding = JSON.parse(guideFaqData(GUIDE_CODING_APPS_PATH));
    const others = coding.mainEntity.find(
      (one: { name: string }) => one.name === 'What about Claude and ChatGPT?',
    );
    expect(others.acceptedAnswer.text).toBe(
      'Claude and Claude Code connect in their own way, with a guide of their own: Job search with Claude. ChatGPT is coming soon.',
    );
  });

  it('are listed in the footer, by name', () => {
    render(<SiteFooter sections="home" />);
    const guides = within(screen.getByRole('navigation', { name: 'Guides' }));
    expect(guides.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      ...GUIDE_PATHS,
    ]);
    expect(guides.getByRole('link', { name: 'Job search with Claude' }).getAttribute('href')).toBe(
      '/job-search-with-claude',
    );
    expect(
      guides.getByRole('link', { name: 'Cursor, VS Code and Codex' }).getAttribute('href'),
    ).toBe('/job-search-with-cursor-vscode-codex');
    expect(guides.getByRole('link', { name: 'Tailor a résumé with AI' }).getAttribute('href')).toBe(
      '/tailor-resume-with-ai',
    );
  });
});

describe('the Claude guide (#788)', () => {
  it('shows signed out at its address, every question answered in full', async () => {
    window.history.replaceState(null, '', GUIDE_CLAUDE_PATH);
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Run your job search from Claude.' }),
    ).toBeTruthy();
    expect(document.title).toBe('Job search with Claude · JobDeputy');
    const list = within(screen.getByRole('list', { name: 'Job search with Claude' }));
    for (const section of copy.guides.claude.sections) {
      expect(list.getByRole('heading', { level: 2, name: section.title })).toBeTruthy();
      expect(document.getElementById(`guide-${section.id}`)).toBeTruthy();
    }
    // What to ask, quoted, as a list of its own.
    const asks = within(screen.getByRole('list', { name: 'Things to ask' }));
    expect(asks.getAllByRole('listitem')).toHaveLength(7);
    expect(asks.getByText('“Tailor my résumé for the job at Acme.”')).toBeTruthy();
    // The answers link Help and the privacy policy, and leave no slot unfilled.
    const allow = within(document.getElementById('guide-allow') as HTMLElement);
    expect(allow.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
    const data = within(document.getElementById('guide-data') as HTMLElement);
    expect(data.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    const main = document.querySelector('main') as HTMLElement;
    expect(main.textContent).not.toMatch(/\{(help|privacy|item)\}/);
    // What the site promises elsewhere, said the same way here.
    expect(main.textContent).toContain('You review the form and click Submit yourself');
    expect(main.textContent).toContain('sign-up is by invitation only for now');
  });

  it('gives Claude’s and Claude Code’s steps with the site’s own server address', async () => {
    renderGuide(VALUES);
    await screen.findAllByText(VALUES.url);
    const connect = within(document.getElementById('guide-connect') as HTMLElement);
    expect(
      connect.getByRole('heading', { name: 'How do I connect JobDeputy to Claude?' }),
    ).toBeTruthy();
    expect(connect.getByText(VALUES.url)).toBeTruthy();
    const code = within(document.getElementById('guide-claude-code') as HTMLElement);
    expect(code.getByText(/claude mcp add/)).toBeTruthy();
    expect(code.getByText(/claude mcp add/).textContent).toContain(VALUES.url);
  });

  it('says where to find the values, once, where the site has none', async () => {
    renderGuide(null);
    expect(await screen.findAllByText(copy.helpPage.claude.signInForValues)).toHaveLength(1);
  });
});

describe('the Cursor, VS Code and Codex guide (#788)', () => {
  function renderCoding(values: McpConnect | null) {
    const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queries}>
        <CodingAppsGuidePage read={async () => values} />
      </QueryClientProvider>,
    );
  }

  it('shows signed out at its address, every question answered in full', async () => {
    window.history.replaceState(null, '', GUIDE_CODING_APPS_PATH);
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Run your job search from Cursor, VS Code or Codex.',
      }),
    ).toBeTruthy();
    expect(document.title).toBe('Job search with Cursor, VS Code and Codex · JobDeputy');
    for (const section of copy.guides.codingApps.sections) {
      expect(screen.getByRole('heading', { level: 2, name: section.title })).toBeTruthy();
    }
    // It links the Claude guide by name, and Help and the privacy policy.
    const others = within(document.getElementById('guide-others') as HTMLElement);
    expect(others.getByRole('link', { name: 'Job search with Claude' }).getAttribute('href')).toBe(
      '/job-search-with-claude',
    );
    const allow = within(document.getElementById('guide-allow') as HTMLElement);
    expect(allow.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
    const main = document.querySelector('main') as HTMLElement;
    expect(main.textContent).not.toMatch(/\{[a-zA-Z]+\}/);
    // These apps never apply on their own, as the Connect page says of them.
    expect(main.textContent).toContain('JobDeputy never lets them apply on their own');
  });

  it('shows the server address to copy, and never the shared client ID', async () => {
    renderCoding({ ...VALUES, genericClientId: 'generic-789' });
    const connect = within(document.getElementById('guide-connect') as HTMLElement);
    expect(await connect.findByText(VALUES.url)).toBeTruthy();
    expect(connect.getByRole('button', { name: /Copy/ })).toBeTruthy();
    expect(document.body.textContent).not.toContain('generic-789');
    expect(
      connect.getByText(
        /Sign in to JobDeputy and open Settings, then AI assistants, then “Another app”, to copy it/,
      ),
    ).toBeTruthy();
  });

  it('says where to find the address where the site has none', async () => {
    renderCoding(null);
    expect(await screen.findByText(copy.helpPage.claude.signInForValues)).toBeTruthy();
  });
});

describe('the résumé tailoring guide (#788)', () => {
  it('shows signed out at its address, every question answered in full', async () => {
    window.history.replaceState(null, '', GUIDE_TAILORING_PATH);
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Tailor your résumé to a job, and keep it true.',
      }),
    ).toBeTruthy();
    expect(document.title).toBe('Tailor your résumé with AI · JobDeputy');
    for (const section of copy.guides.tailoring.sections) {
      expect(screen.getByRole('heading', { level: 2, name: section.title })).toBeTruthy();
    }
    // It links the free checker, the Claude guide and the privacy policy.
    const ats = within(document.getElementById('guide-ats') as HTMLElement);
    expect(ats.getByRole('link', { name: 'free ATS checker' }).getAttribute('href')).toBe(
      '/ats-checker',
    );
    const how = within(document.getElementById('guide-how') as HTMLElement);
    expect(how.getByRole('link', { name: 'Job search with Claude' }).getAttribute('href')).toBe(
      '/job-search-with-claude',
    );
    const data = within(document.getElementById('guide-data') as HTMLElement);
    expect(data.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    const main = document.querySelector('main') as HTMLElement;
    expect(main.textContent).not.toMatch(/\{[a-zA-Z]+\}/);
    // The app's own names for what the guide points to.
    expect(main.textContent).toContain(copy.matchesPage.tailor.start);
    expect(main.textContent).toContain(`“${copy.matchesPage.tailor.have}”`);
  });
});
