import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CRAWLER_PAGE_URL, CRAWLER_USER_AGENT } from '@jobdeputy/shared/crawler';
import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ICON_SIZES } from '../scripts/icon-sizes.ts';
import { CreditsPage } from '../src/components/public/credits-page.tsx';
import { HelpPage } from '../src/components/public/help-page.tsx';
import { PrivacyPage } from '../src/components/public/privacy-page.tsx';
import {
  BOT_PATH,
  CREDITS_PATH,
  isPublicPage,
  publicPageAt,
  SITE_ORIGIN,
} from '../src/components/public/public-paths.ts';
import { SiteFooter } from '../src/components/public/site-footer.tsx';
import { copy } from '../src/copy/index.ts';
import { createFakeApi } from '../src/lib/api/fake.ts';
import { createFakeAuth } from '../src/lib/auth/fake.ts';
import { ChatContext } from '../src/lib/chat/service.ts';
import { type McpConnect, PROD_CONNECT } from '../src/lib/config.ts';
import { withTemplates } from '../src/lib/template-words.ts';
import { column, fakePdf } from './fake-pdf.ts';
import { DASHBOARD_TITLE, renderApp } from './render-app.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const VALUES: McpConnect = {
  url: 'https://api.example/mcp',
  clientId: 'client-123',
  claudeCodeClientId: 'code-456',
};

function renderHelp(values: McpConnect | null, read = async () => values, chat = false) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queries}>
      <ChatContext.Provider
        value={async () => (chat ? { url: 'https://chat.example', fetch } : null)}
      >
        <HelpPage read={read} />
      </ChatContext.Provider>
    </QueryClientProvider>,
  );
}

describe('the public pages (#304)', () => {
  it('shows prod’s steps at once on prod, before its config answers, and nowhere else', () => {
    const unanswered = () => new Promise<McpConnect | null>(() => {});
    renderHelp(null, unanswered);
    expect(screen.queryByText(PROD_CONNECT.url)).toBeNull();
    expect(screen.getByText(copy.connectPage.loading)).toBeTruthy();
    cleanup();
    vi.stubGlobal('location', { ...window.location, origin: SITE_ORIGIN });
    renderHelp(null, unanswered);
    expect(screen.getAllByText(PROD_CONNECT.url).length).toBeGreaterThan(0);
    // The cell's own client ID isn't known yet: its command's place is kept, unseen.
    expect(screen.getByText(/--client-id x+ /).closest('.invisible')).toBeTruthy();
    expect(screen.queryByText(copy.connectPage.loading)).toBeNull();
  });

  it('makes the kept command’s box as tall as the real one, once the config answers', async () => {
    // As if every 10 characters took a line.
    const tall = vi
      .spyOn(HTMLTextAreaElement.prototype, 'scrollHeight', 'get')
      .mockImplementation(function (this: HTMLTextAreaElement) {
        return Math.ceil(this.value.length / 10) * 20;
      });
    try {
      vi.stubGlobal('location', { ...window.location, origin: SITE_ORIGIN });
      const id = 'a-client-id-longer-than-the-place-kept-for-it';
      renderHelp({ ...VALUES, claudeCodeClientId: id });
      const command = await screen.findByText<HTMLTextAreaElement>(new RegExp(`--client-id ${id}`));
      expect(command.style.height).toBe(`${Math.ceil(command.value.length / 10) * 20 + 2}px`);
    } finally {
      tall.mockRestore();
    }
  });

  it('keeps prod’s steps when its config can’t be read, with no empty place left in them', async () => {
    vi.stubGlobal('location', { ...window.location, origin: SITE_ORIGIN });
    renderHelp(null, () => Promise.reject(new Error('offline')));
    await waitFor(() => expect(screen.queryByText(/--client-id/)).toBeNull());
    expect(screen.getAllByText(PROD_CONNECT.url).length).toBeGreaterThan(0);
  });

  it('are /privacy and /help, with or without a trailing slash, and nothing else', () => {
    expect(isPublicPage('/privacy')).toBe(true);
    expect(isPublicPage('/help/')).toBe(true);
    expect(isPublicPage('/')).toBe(false);
    expect(isPublicPage('/privacy-x')).toBe(false);
    expect(isPublicPage('/settings/connect')).toBe(false);
    expect(publicPageAt('/privacy/')).toBe('/privacy');
    expect(publicPageAt('/help')).toBe('/help');
  });

  it('shows the privacy policy signed out, without the landing page taking the address', async () => {
    window.history.replaceState(null, '', '/privacy');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy policy.' })).toBeTruthy();
    expect(window.location.pathname).toBe('/privacy');
    expect(document.title).toBe('Privacy · JobDeputy');
  });

  it('shows the same page to someone signed in', async () => {
    // The site's config (the connect values): none here.
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    window.history.replaceState(null, '', '/help');
    await renderApp(createFakeAuth({ signedInAs: 'ada@example.com' }), {}, undefined, {
      waitForPage: false,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Connect your assistant.' }),
    ).toBeTruthy();
    expect(window.location.pathname).toBe('/help');
  });

  it('sends the résumé tool’s step 2 to the full-size templates below, not a second picker (#602)', async () => {
    window.history.replaceState(null, '', '/resume-templates');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    const card = (await screen.findByText(copy.resumeTemplatesPage.stepDesign)).closest('form');
    expect(card).not.toBeNull();
    // No design list or sample menu in the card: the six are chosen in the gallery.
    expect(within(card as HTMLElement).queryByRole('radio')).toBeNull();
    expect(within(card as HTMLElement).queryByRole('combobox')).toBeNull();
    const gallery = document.getElementById('resume-gallery');
    expect(gallery).not.toBeNull();
    const scroll = vi.fn();
    (gallery as HTMLElement).scrollIntoView = scroll;
    fireEvent.click(
      within(card as HTMLElement).getByRole('button', {
        name: withTemplates(copy.resumeTemplatesPage.seeTemplates),
      }),
    );
    expect(scroll).toHaveBeenCalled();
  });

  it.each(['/ats-checker', '/cover-letter', '/resume-templates'])(
    '%s follows the landing’s colour flow and ends with its closing section, signed out (#602)',
    async (path) => {
      window.history.replaceState(null, '', path);
      await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
      expect(
        await screen.findByRole('heading', { level: 2, name: copy.landing.closing.title }),
      ).toBeTruthy();
      // The landing's drifting washes sit behind the page, after the hero's colour fields.
      const fields = document.querySelectorAll('[data-testid="colour-field"]');
      expect(fields.length).toBe(3);
      const layer = fields[0]?.parentElement;
      expect(layer?.querySelectorAll('[style*="radial-gradient"]').length).toBeGreaterThan(0);
    },
  );

  it('ends every public page with the landing’s rounded footer', async () => {
    for (const path of ['/cover-letter', '/privacy']) {
      window.history.replaceState(null, '', path);
      const { unmount } = await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
      await screen.findByRole('heading', { level: 1 });
      const footer = document.querySelector('footer');
      expect(footer?.parentElement?.className, path).toContain('[&>footer]:rounded-t-[48px]');
      unmount();
    }
  });

  it('opens at night in a dark browser, remembering the mode only once it is flipped (#602)', async () => {
    localStorage.removeItem('jd-landing-mode');
    const before = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      window.history.replaceState(null, '', '/privacy');
      const { unmount } = await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
      await screen.findByRole('heading', { level: 1 });
      expect(document.querySelector('[data-mode="night"]')).not.toBeNull();
      // Nothing kept yet: the browser keeps deciding on later visits.
      expect(localStorage.getItem('jd-landing-mode')).toBeNull();
      fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { pressed: true }));
      expect(localStorage.getItem('jd-landing-mode')).toBe('day');
      unmount();
    } finally {
      window.matchMedia = before;
      localStorage.removeItem('jd-landing-mode');
    }
  });

  it('gives every public page the landing’s night, with its toggle, keeping the footer and dark band dark', async () => {
    for (const path of ['/cover-letter', '/privacy']) {
      localStorage.setItem('jd-landing-mode', 'night');
      window.history.replaceState(null, '', path);
      const { unmount } = await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
      await screen.findByRole('heading', { level: 1 });
      expect(document.querySelector('[data-mode="night"]'), path).not.toBeNull();
      // The header's toggle turns it back to day, and the page follows.
      const toggle = within(screen.getByRole('banner')).getByRole('button', { pressed: true });
      fireEvent.click(toggle);
      expect(document.querySelector('[data-mode="night"]'), path).toBeNull();
      expect(document.querySelector('[data-mode="day"]'), path).not.toBeNull();
      // The footer keeps its day colours inside a night page, so it never turns light.
      expect(document.querySelector('footer')?.hasAttribute('data-keep-day'), path).toBe(true);
      unmount();
      localStorage.removeItem('jd-landing-mode');
    }
    // The tool pages' dark band stays dark at night too.
    localStorage.setItem('jd-landing-mode', 'night');
    window.history.replaceState(null, '', '/cover-letter');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    const band = (
      await screen.findByRole('heading', { name: copy.coverLetterPage.moreTitle })
    ).closest('section');
    expect(band?.hasAttribute('data-keep-day')).toBe(true);
    localStorage.removeItem('jd-landing-mode');
  });

  it('writes a cover letter from the job post alone, then points to the other tools (#602)', async () => {
    window.history.replaceState(null, '', '/cover-letter');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    const text = copy.coverLetterPage;
    fireEvent.change(await screen.findByRole('textbox', { name: new RegExp(text.stepJob) }), {
      target: {
        value: 'Acme is hiring a Machine Learning Engineer. Requirements: Python, SQL and PyTorch.',
      },
    });
    fireEvent.click(screen.getByRole('button', { name: text.make }));
    const related = await screen.findByRole(
      'navigation',
      { name: copy.toolLinks.label },
      { timeout: 8000 },
    );
    expect(
      within(related)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/ats-checker', '/resume-templates']);
    localStorage.clear();
  });

  it('opens a résumé template only once a résumé is in, asking for one first (#602)', async () => {
    window.history.replaceState(null, '', '/resume-templates');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    const gallery = await waitFor(() => {
      const found = document.getElementById('resume-gallery')?.closest('section');
      if (!found) throw new Error('no gallery');
      return found;
    });
    fireEvent.click(within(gallery).getByRole('button', { name: 'Use Banner' }));
    expect(await screen.findByText(copy.resumeTemplatesPage.needFile)).toBeTruthy();
    expect(
      screen.queryByRole('heading', { name: copy.resumeTemplatesPage.previewLabel }),
    ).toBeNull();
  });

  it('says what it could not read in a résumé, until the text is put right (#912)', async () => {
    window.history.replaceState(null, '', '/resume-templates');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    const page = copy.resumeTemplatesPage;
    const file = new File(
      [fakePdf(column(40, 60, ['Kim Sample', 'kim@example.com', 'Clerk at Example Shop']))],
      'resume.pdf',
      { type: 'application/pdf' },
    );
    fireEvent.change(await screen.findByLabelText(page.stepResume), { target: { files: [file] } });
    await screen.findByText('resume.pdf');
    fireEvent.click(await screen.findByRole('button', { name: 'Use Banner' }));
    expect(
      await screen.findByText(page.readProblems.sections, {}, { timeout: 10_000 }),
    ).toBeTruthy();
    const editor = screen.getByRole('textbox', { name: new RegExp(page.editLabel) });
    const typed = ['EXPERIENCE', 'Clerk, Example Shop', 'SKILLS', 'Tills'];
    fireEvent.change(editor, { target: { value: ['info@example.com', ...typed].join('\n') } });
    expect(screen.queryByText(page.readProblems.sections)).toBeNull();
    expect(screen.getByText(page.readProblems.name)).toBeTruthy();
    fireEvent.change(editor, { target: { value: ['Kim Sample', ...typed].join('\n') } });
    expect(screen.queryByText(page.readProblems.name)).toBeNull();
  });

  it('leaves the closing sign-up off a tool page for someone signed in (#602)', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    window.history.replaceState(null, '', '/cover-letter');
    await renderApp(createFakeAuth({ signedInAs: 'ada@example.com' }), {}, undefined, {
      waitForPage: false,
    });
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: copy.landing.closing.title })).toBeNull();
  });

  it('opens the app from a public page without reloading', async () => {
    window.history.replaceState(null, '', '/privacy');
    await renderApp(createFakeAuth({ signedInAs: 'ada@example.com' }), {}, undefined, {
      waitForPage: false,
    });
    fireEvent.click(await screen.findByRole('link', { name: 'Go to my dashboard' }));
    expect(window.location.pathname).toBe('/');
    // A new account lands in its set-up.
    expect(
      await screen.findByRole('heading', { level: 1, name: /begin with your résumé/ }),
    ).toBeTruthy();
  });

  it('offers Sign in and Get started free on a public page when signed out (#408)', async () => {
    window.history.replaceState(null, '', '/terms');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    await screen.findByRole('heading', { level: 1, name: 'Terms of service.' });
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Get started free' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Go to my dashboard' })).toBeNull();
  });
});

describe('the privacy policy (#304)', () => {
  it('lists every section as a numbered question, each with its own anchor', () => {
    render(<PrivacyPage />);
    const list = screen.getByRole('list', { name: 'Privacy policy sections' });
    copy.privacyPage.sections.forEach((section, index) => {
      const heading = screen.getByRole('heading', { level: 2, name: section.title });
      const item = heading.closest('li');
      expect(item?.id).toBe(`privacy-${section.id}`);
      expect(item?.parentElement).toBe(list);
      expect(item?.textContent).toContain(`${index + 1}.`);
    });
  });

  // #857: what a policy says of the chat holds on every stage: it says so before it happens.
  it('says what the chat sends, to whom, and what is kept', () => {
    const { container } = render(<PrivacyPage />);
    for (const words of [
      'when you agreed to use it, to use it for the chat, and to use it for interview practice.',
      'and an open chat conversation or interview practice in the tab’s storage until you close the tab or sign out in it.',
      'a task’s text goes to that provider instead, and so do your chat messages and interview practice.',
      'The chat works only with your own key: each message you send, the recent messages of that conversation, and what the chat looks up to answer it (your profile, jobs, résumés and applications) go to that provider.',
      'JobDeputy passes your messages on and doesn’t keep them: a conversation stays in your browser tab and is gone when you close the tab or sign out in it.',
      'JobDeputy doesn’t receive your conversations with an assistant you connect',
      '(The chat inside JobDeputy is different: see “Which AI models see it?”.)',
    ]) {
      expect(container.textContent).toContain(words);
    }
  });

  // #1213: the same for interview practice (apps/api/src/practice.ts, packages/llm/src/practice.ts).
  it('says what interview practice sends, to whom, and what is kept', () => {
    const { container } = render(<PrivacyPage />);
    for (const words of [
      `Effective ${copy.privacyPage.date}`,
      'Interview practice, too, works only with your own key: the job’s posting, your résumé (not the name and contact details at its top), the skills you confirmed, the questions and your answers go to that provider.',
      'JobDeputy passes your answers on and doesn’t keep them, the questions or the feedback: they stay in your browser tab and are gone when you close the tab or sign out in it.',
      'before the chat first uses it, and before interview practice first uses it',
    ]) {
      expect(container.textContent).toContain(words);
    }
  });

  it('links the support address and the maintainers', () => {
    render(<PrivacyPage />);
    const email = screen.getAllByRole('link', { name: copy.support.email });
    expect(email[0]?.getAttribute('href')).toBe(`mailto:${copy.support.email}`);
    const maintainers = screen.getAllByRole('link', { name: copy.privacyPage.maintainersLabel });
    for (const link of maintainers) {
      expect(link.getAttribute('href')).toBe(copy.privacyPage.maintainersUrl);
    }
  });

  it('names the support address, and leaves no slot unfilled', () => {
    const { container } = render(<PrivacyPage />);
    expect(container.textContent).toContain(copy.support.email);
    expect(container.textContent).not.toMatch(/\{\w+\}/);
  });
});

describe('the help page (#304)', () => {
  it('gives Claude’s steps with the site’s server and client ID', async () => {
    renderHelp(VALUES);
    await screen.findByLabelText('Server address');
    const claude = screen.getByRole('region', { name: 'Claude.' });
    expect(within(claude).getByLabelText<HTMLInputElement>('Server address').value).toBe(
      VALUES.url,
    );
    expect(within(claude).getByLabelText<HTMLInputElement>('OAuth Client ID').value).toBe(
      VALUES.clientId,
    );
  });

  it('says where to find the values where the site has none', async () => {
    renderHelp(null);
    expect(await screen.findByText(copy.helpPage.claude.signInForValues)).toBeTruthy();
  });

  it('answers “Can I chat with my deputy?” only where the site has the chat (#857)', async () => {
    renderHelp(VALUES);
    await screen.findByLabelText('Server address');
    expect(screen.queryByRole('heading', { name: 'Can I chat with my deputy?' })).toBeNull();
    cleanup();
    renderHelp(VALUES, undefined, true);
    const heading = await screen.findByRole('heading', { name: 'Can I chat with my deputy?' });
    expect(heading.closest('li')?.textContent).toContain('You can send up to 50 messages a day.');
  });

  it('answers “Can I practise an interview?” only where the site has the chat (#1213)', async () => {
    const question = { name: 'Can I practise an interview?' };
    renderHelp(VALUES);
    await screen.findByLabelText('Server address');
    expect(screen.queryByRole('heading', question)).toBeNull();
    cleanup();
    renderHelp(VALUES, undefined, true);
    const item = (await screen.findByRole('heading', question)).closest('li');
    expect(item?.textContent).toContain('with your own OpenAI or Anthropic key');
    expect(item?.textContent).toContain('asks you 6 questions');
    expect(item?.textContent).toContain('about 5 practices a day');
    expect(item?.textContent).not.toMatch(/[{}]/);
  });

  it('explains every permission an assistant can be given', async () => {
    renderHelp(VALUES);
    const heading = await screen.findByRole('heading', { name: copy.helpPage.permissions.title });
    const permissions = heading.closest('li') as HTMLElement;
    for (const scope of AGENT_SCOPES) {
      expect(within(permissions).getByText(copy.agentScopes[scope])).toBeTruthy();
      expect(within(permissions).getByText(copy.helpPage.permissions.scopes[scope])).toBeTruthy();
    }
  });

  it('asks its topics as a numbered list, like the privacy policy, with Claude’s steps open', async () => {
    renderHelp(VALUES);
    await screen.findByLabelText('Server address');
    const list = screen.getByRole('list', { name: copy.helpPage.sectionsLabel });
    const titles = [
      copy.helpPage.claude.title,
      copy.helpPage.chatgpt.title,
      copy.helpPage.extension.title,
      copy.helpPage.permissions.title,
      copy.helpPage.contact.title,
    ];
    titles.forEach((title, index) => {
      const item = screen.getByRole('heading', { level: 2, name: title }).closest('li');
      expect(item?.parentElement).toBe(list);
      expect(item?.textContent).toContain(`${index + 1}.`);
    });
    const claude = screen.getByRole('heading', { name: copy.helpPage.claude.title }).closest('li');
    expect(claude?.querySelector('details')?.open).toBe(true);
  });
});

describe('the footer (#304)', () => {
  it('opens Privacy in a new tab from the set-up, and Help beside the question', async () => {
    await renderApp(createFakeAuth({ signedInAs: 'ada@example.com' }));
    const footer = within(await screen.findByRole('navigation', { name: 'Help and privacy' }));
    expect(footer.getByRole('link', { name: 'Terms (opens in a new tab)' })).toBeTruthy();
    const privacy = footer.getByRole('link', { name: 'Privacy policy (opens in a new tab)' });
    expect(privacy.getAttribute('target')).toBe('_blank');
    expect(privacy.getAttribute('rel')).toBe('noopener');
    expect(footer.getByRole('link', { name: 'Contact support' }).getAttribute('href')).toBe(
      'mailto:support@jobdeputy.com',
    );
    // Help explains the question on screen, in a panel; the panel links the Help page.
    fireEvent.click(footer.getByRole('button', { name: 'Help' }));
    const panel = within(await screen.findByRole('dialog', { name: 'Help with this question' }));
    expect(
      panel.getByRole('link', { name: 'More help (opens in a new tab)' }).getAttribute('target'),
    ).toBe('_blank');
    // The set-up's Help is that button, never a link away.
    expect(footer.queryByRole('link', { name: /^Help/ })).toBeNull();
  });

  it('is on no signed-in app page: its links are in the account menu and Settings (#1211)', async () => {
    const api = createFakeApi({ delay: 0, checkMs: 0 });
    await api.request('PUT', '/me/profile', { version: 0, firstName: 'Alex', lastName: 'Morgan' });
    await renderApp(createFakeAuth({ delay: 0, signedInAs: 'ada@example.com' }), {}, api);
    await screen.findByRole('heading', { level: 1, name: DASHBOARD_TITLE });
    expect(screen.queryByRole('contentinfo')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Help and privacy' })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Social media' })).toBeNull();
  });

  it.each(['/', '/help'])('is the full one on the public page %s (#846)', async (path) => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    window.history.replaceState(null, '', path);
    await renderApp(createFakeAuth());
    const footer = within(screen.getByRole('contentinfo'));
    expect(footer.getByRole('list', { name: 'Social media' })).toBeTruthy();
    expect(footer.getByRole('navigation', { name: 'Product' })).toBeTruthy();
    expect(footer.getByRole('link', { name: 'Credits' })).toBeTruthy();
  });

  it('shows no signed-in app on a public page', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    window.history.replaceState(null, '', '/help');
    await renderApp(createFakeAuth({ signedInAs: 'ada@example.com' }), {}, undefined, {
      waitForPage: false,
    });
    await screen.findByRole('heading', { level: 1, name: 'Connect your assistant.' });
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
  });

  it('keeps the header and footer as wide as the content when the page is zoomed out (#602)', async () => {
    window.history.replaceState(null, '', '/privacy');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    await screen.findByRole('heading', { level: 1 });
    // Wider than its content, a zoomed-out page centres both, never stretching them edge to edge.
    expect(document.querySelector('header')?.className).toContain(
      'mx-[max(12px,calc((100%-1280px)/2))]',
    );
    expect(document.querySelector('footer')?.className).toContain('max-w-[1440px]');
  });

  it('links Privacy, Terms, Help and the support address', () => {
    render(<SiteFooter />);
    const footer = within(screen.getByRole('navigation', { name: 'Help and privacy' }));
    expect(footer.getByRole('link', { name: 'Help' }).getAttribute('href')).toBe('/help');
    expect(footer.getByRole('link', { name: 'Privacy policy' }).getAttribute('href')).toBe(
      '/privacy',
    );
    expect(footer.getByRole('link', { name: 'Terms' }).getAttribute('href')).toBe('/terms');
    // #376: the data credits the job-title lists require, a footer link away.
    expect(footer.getByRole('link', { name: 'Credits' }).getAttribute('href')).toBe('/credits');
    expect(screen.getByRole('link', { name: copy.support.email }).getAttribute('href')).toBe(
      `mailto:${copy.support.email}`,
    );
  });

  it('orders the footer’s columns Product, Free tools, then Guides (#602)', () => {
    render(<SiteFooter sections />);
    const columns = screen
      .getAllByRole('navigation')
      .map((nav) => nav.getAttribute('aria-label'))
      .filter((name) => ['Product', 'Free tools', 'Guides'].includes(name ?? ''));
    expect(columns).toEqual(['Product', 'Free tools', 'Guides']);
  });

  it('links our pages on other sites, each in a new tab', () => {
    render(<SiteFooter />);
    const social = within(screen.getByRole('list', { name: 'Social media' }));
    for (const [name, href] of [
      ['JobDeputy on LinkedIn', 'https://www.linkedin.com/company/jobdeputy'],
      ['JobDeputy on YouTube', 'https://www.youtube.com/@jobdeputy'],
      ['JobDeputy on GitHub', 'https://github.com/jobdeputy'],
      ['JobDeputy on Instagram', 'https://www.instagram.com/jobdeputy'],
    ]) {
      const link = social.getByRole('link', { name: `${name} (opens in a new tab)` });
      expect(link.getAttribute('href')).toBe(href);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener');
    }
    // Every logo is a link: none is left as a picture only.
    expect(social.getAllByRole('link')).toHaveLength(4);
  });

  it('marks the page you are on, not as a link (#408)', () => {
    window.history.replaceState(null, '', '/terms');
    render(<SiteFooter />);
    const footer = within(screen.getByRole('navigation', { name: 'Help and privacy' }));
    expect(footer.queryByRole('link', { name: 'Terms' })).toBeNull();
    expect(footer.getByText('Terms').getAttribute('aria-current')).toBe('page');
    window.history.replaceState(null, '', '/');
  });
});

describe('the crawler’s page (#384)', () => {
  it('is /bot, with or without a trailing slash', () => {
    expect(BOT_PATH).toBe('/bot');
    expect(isPublicPage('/bot')).toBe(true);
    expect(isPublicPage('/bot/')).toBe(true);
    expect(isPublicPage('/bots')).toBe(false);
    expect(publicPageAt('/bot/')).toBe('/bot');
  });

  it('is the page the user agent links to', () => {
    expect(CRAWLER_PAGE_URL).toBe(`https://jobdeputy.com${BOT_PATH}`);
    expect(CRAWLER_USER_AGENT).toBe(`JobDeputyBot/0.1 (+${CRAWLER_PAGE_URL})`);
  });

  it('shows signed out: the user agent, robots.txt, and how to ask us to stop', async () => {
    window.history.replaceState(null, '', '/bot');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Our crawler, JobDeputyBot.' }),
    ).toBeTruthy();
    expect(document.title).toBe('JobDeputyBot · JobDeputy');
    expect(screen.getByText(CRAWLER_USER_AGENT)).toBeTruthy();
    // #618: not read until Workday answers our permission request (#503).
    expect(document.body.textContent).toContain('such as Greenhouse, Lever, Ashby and Workable');
    expect(document.body.textContent).not.toContain('Workday');
    const robots = [...document.querySelectorAll('pre')].map((pre) => pre.textContent);
    expect(robots).toContain('User-agent: JobDeputyBot\nDisallow: /');
    const stop = within(document.getElementById('bot-stop') as HTMLElement);
    expect(stop.getByRole('heading', { name: 'How do I ask JobDeputyBot to stop?' })).toBeTruthy();
    expect(stop.getByRole('link', { name: copy.support.email }).getAttribute('href')).toBe(
      `mailto:${copy.support.email}`,
    );
    // Every answer is shown in full: nothing to unfold.
    expect(document.querySelector('details')).toBeNull();
    expect(screen.getByRole('link', { name: 'its code on GitHub' }).getAttribute('href')).toBe(
      'https://github.com/jobdeputy/jobdeputy',
    );
  });

  it('names a contact address on the site’s own domain', () => {
    // The maintainer approves it before the page goes live (#384); never an example address.
    expect(copy.support.email).toMatch(/^[a-z0-9.+-]+@jobdeputy\.com$/);
  });
});

/**
 * The quoted credits of a data README (`  > …` lines), as the page must show them: the text with
 * each Markdown link as its label, and the links in order. Markdown's `\*` is a plain `*`.
 */
/** A README's text with LF line ends, whatever the checkout's (a Windows checkout has CRLF). */
function readReadme(path: string): string {
  return readFileSync(join(import.meta.dirname, '../../../', path), 'utf8').replaceAll(
    '\r\n',
    '\n',
  );
}

function readmeCredits(path: string): { text: string; links: [string, string][] }[] {
  const readme = readReadme(path);
  return readme
    .split('\n')
    .filter((line) => line.startsWith('  > '))
    .map((line) => {
      const markdown = line.slice(4).replaceAll('\\*', '*');
      const links = [...markdown.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map(
        ([, label, href]) => [label, href] as [string, string],
      );
      return { text: markdown.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'), links };
    });
}

describe('the credits page (#376)', () => {
  const titles = readmeCredits('packages/catalog/data/titles/README.md');
  const places = readmeCredits('packages/catalog/data/places/README.md');

  it('is /credits, with or without a trailing slash', () => {
    expect(CREDITS_PATH).toBe('/credits');
    expect(isPublicPage('/credits/')).toBe(true);
    expect(publicPageAt('/credits/')).toBe('/credits');
  });

  it('shows each publisher’s credit word for word, with its links, as the READMEs give it', () => {
    // O*NET, the UK index and ESCO, then GeoNames: the READMEs' own order.
    expect(titles).toHaveLength(3);
    expect(places).toHaveLength(1);
    render(<CreditsPage />);
    // The data publishers' credits (the template's own credit is tested below).
    const quotes = [...document.querySelectorAll('blockquote')].filter(
      (quote) => !quote.closest('#credits-jakes-resume'),
    );
    const expected = [...titles, ...places];
    expect(quotes).toHaveLength(expected.length);
    quotes.forEach((quote, index) => {
      expect(quote.textContent).toBe(expected[index]?.text);
      const links = [...quote.querySelectorAll('a')].map((a) => [
        a.textContent,
        a.getAttribute('href'),
      ]);
      expect(links).toEqual(expected[index]?.links);
    });
  });

  it('credits the Proven template to Jake’s Resume with its whole MIT notice (#602)', () => {
    render(<CreditsPage />);
    const section = within(document.getElementById('credits-jakes-resume') as HTMLElement);
    expect(section.getByRole('link', { name: 'Jake’s Resume' }).getAttribute('href')).toBe(
      'https://github.com/jakegut/resume',
    );
    expect(section.getByText('Copyright (c) 2020 Jake Gutierrez')).toBeTruthy();
    expect(
      section.getByText(/shall be included in all copies or substantial portions of the Software/),
    ).toBeTruthy();
    expect(section.getByText(/THE SOFTWARE IS PROVIDED "AS IS"/)).toBeTruthy();
  });

  it('names the ONS source beside its credit, and links what we changed', () => {
    render(<CreditsPage />);
    const uk = within(document.getElementById('credits-uk-soc') as HTMLElement);
    expect(
      uk.getByText('Source: Office for National Statistics, SOC 2020 Volume 2, the coding index.'),
    ).toBeTruthy();
    for (const id of ['credits-onet', 'credits-uk-soc', 'credits-esco']) {
      const section = within(document.getElementById(id) as HTMLElement);
      expect(
        section.getByRole('link', { name: copy.creditsPage.titlesChanged }).getAttribute('href'),
      ).toBe(
        'https://github.com/jobdeputy/jobdeputy/blob/main/packages/catalog/data/titles/README.md#what-we-changed',
      );
    }
    const geonames = within(document.getElementById('credits-geonames') as HTMLElement);
    expect(
      geonames.getByRole('link', { name: copy.creditsPage.placesChanged }).getAttribute('href'),
    ).toBe(
      'https://github.com/jobdeputy/jobdeputy/blob/main/packages/catalog/data/places/README.md#what-we-changed',
    );
  });

  it('links a section of each README that exists', () => {
    for (const path of ['titles', 'places']) {
      const readme = readReadme(`packages/catalog/data/${path}/README.md`);
      expect(readme).toContain('\n## What we changed\n');
    }
  });

  it('shows signed out at its address, and the footer links it', async () => {
    window.history.replaceState(null, '', '/credits');
    await renderApp(createFakeAuth(), {}, undefined, { waitForPage: false });
    expect(await screen.findByRole('heading', { level: 1, name: 'Data credits.' })).toBeTruthy();
    expect(document.title).toBe('Credits · JobDeputy');
    // The four data publishers' credits and the Proven template's (#602).
    expect(screen.getAllByRole('blockquote')).toHaveLength(5);
    // The footer marks the page you are on; from any other page it is a link.
    const footer = within(screen.getByRole('navigation', { name: 'Help and privacy' }));
    expect(footer.getByText('Credits').getAttribute('aria-current')).toBe('page');
  });
});

describe('the store icons (#304)', () => {
  it('are square PNGs of every size listed', () => {
    for (const size of ICON_SIZES) {
      const png = readFileSync(join(import.meta.dirname, `../public/icons/jobdeputy-${size}.png`));
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      // The IHDR chunk: width, then height, big-endian, at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }
  });
});
