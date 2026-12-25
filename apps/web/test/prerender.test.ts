// @vitest-environment node
// The build renders these pages in Node: with no window here, a page that needs one fails the test.
import { readFileSync } from 'node:fs';
import { PROD_MCP_URL } from '@jobdeputy/shared/mcp';
import { APP_ONLY_PATHS } from '@jobdeputy/shared/web-paths';
import { Window } from 'happy-dom';
import { describe, expect, it } from 'vitest';
import { fillHtmlCopy } from '../html-copy.ts';
import { pageHtml } from '../prerender.ts';
import { PUBLIC_PATHS } from '../src/components/public/public-paths.ts';
import { copy } from '../src/copy/index.ts';
import { plainMarkup, prerenderedPages } from '../src/prerender.tsx';

const shell = fillHtmlCopy(readFileSync(new URL('../index.html', import.meta.url), 'utf8'));
const pages = prerenderedPages();
const file = (name: string) => {
  const page = pages.find((one) => one.file === name);
  if (!page) throw new Error(`No ${name}`);
  return pageHtml(shell, page);
};
const parse = (html: string) => new new Window().DOMParser().parseFromString(html, 'text/html');
const text = (html: string) => parse(html).body.textContent;

describe('the public pages’ own HTML (#603)', () => {
  it('is written for the landing and every public page', () => {
    expect(pages.map((page) => page.file)).toEqual([
      'home.html',
      ...PUBLIC_PATHS.map((path) => `${path.slice(1)}.html`),
    ]);
  });

  it('gives each page its own title and description, one h1, and the app’s script', () => {
    const heads = pages.map((page) => {
      const html = pageHtml(shell, page);
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html.match(/<title>/g)).toHaveLength(1);
      expect(html.match(/<meta name="description"/g)).toHaveLength(1);
      expect(html).toContain('src="/src/main.tsx"');
      return `${page.title}|${page.description}`;
    });
    expect(new Set(heads).size).toBe(pages.length);
  });

  it('names its one address on prod, and what a shared link to it shows (#605)', () => {
    const paths = ['/', ...PUBLIC_PATHS];
    pages.forEach((page, i) => {
      const html = pageHtml(shell, page);
      const url = `https://jobdeputy.com${paths[i]}`;
      const og = (name: string) => {
        const found = [
          ...html.matchAll(new RegExp(`<meta property="og:${name}" content="([^"]*)"`, 'g')),
        ];
        expect(found, `${page.file} og:${name}`).toHaveLength(1);
        return found[0]?.[1];
      };
      expect(html.match(/<link rel="canonical"/g)).toHaveLength(1);
      expect(html).toContain(`<link rel="canonical" href="${url}" />`);
      expect(og('url')).toBe(url);
      expect(og('title')).toBe(/<title>(.*?)<\/title>/.exec(html)?.[1]);
      expect(og('description')).toBeTruthy();
      expect(og('type')).toBe('website');
      expect(og('image:alt')).toBeTruthy();
      expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
      // The picture is one we ship, at the size the tags say, and robots.txt leaves it open.
      const image = new URL(og('image') ?? '');
      expect(image.origin).toBe('https://jobdeputy.com');
      const png = readFileSync(new URL(`../public${image.pathname}`, import.meta.url));
      expect(png.subarray(1, 4).toString()).toBe('PNG');
      expect([png.readUInt32BE(16), png.readUInt32BE(20)].map(String)).toEqual([
        og('image:width'),
        og('image:height'),
      ]);
      expect(APP_ONLY_PATHS.some((path) => image.pathname.startsWith(path))).toBe(false);
    });
    expect(shell).not.toContain('canonical');
  });

  it('tells search engines the site’s name and logo, on the home page only', () => {
    const data = (html: string) =>
      [...parse(html).querySelectorAll('script[type="application/ld+json"]')].map((one) =>
        JSON.parse(one.textContent),
      );
    const [site, ...more] = data(file('home.html'));
    expect(more).toEqual([]);
    expect(site).toMatchObject({
      '@type': 'WebSite',
      name: 'JobDeputy',
      url: 'https://jobdeputy.com/',
      publisher: { '@type': 'Organization', name: 'JobDeputy', url: 'https://jobdeputy.com/' },
    });
    // Our pages on other sites, so a search engine ties them to this one; the page links each.
    expect(site.publisher.sameAs).toEqual([
      'https://www.linkedin.com/company/jobdeputy',
      'https://www.youtube.com/@jobdeputy',
      'https://github.com/jobdeputy',
      'https://www.instagram.com/jobdeputy',
    ]);
    for (const page of site.publisher.sameAs) {
      expect(file('home.html')).toContain(`href="${page}"`);
    }
    // Google's backup name: the bare domain, last and in lower case.
    expect(site.alternateName.at(-1)).toBe('jobdeputy.com');
    // The logo is one we ship, at least the 112 px Google asks for, and robots.txt leaves it open.
    const logo = new URL(site.publisher.logo);
    expect(logo.origin).toBe('https://jobdeputy.com');
    const png = readFileSync(new URL(`../public${logo.pathname}`, import.meta.url));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(Math.min(png.readUInt32BE(16), png.readUInt32BE(20))).toBeGreaterThanOrEqual(112);
    expect(APP_ONLY_PATHS.some((path) => logo.pathname.startsWith(path))).toBe(false);
    for (const page of pages.filter((one) => one.file !== 'home.html')) {
      expect(data(pageHtml(shell, page)).map((one) => one['@type'])).not.toContain('WebSite');
    }
  });

  it('says on the home page that the companies strip shows examples (#1031)', () => {
    const page = parse(file('home.html'));
    const rows = [...page.querySelectorAll('li')].filter((row) => /% fit/.test(row.textContent));
    expect(rows).toHaveLength(copy.landing.companies.finds.length * 2);
    for (const row of rows) expect(row.textContent).toMatch(/example/i);
    const titles = [...page.querySelectorAll('h2')].map((one) => one.textContent.trim());
    expect(titles).toContain(copy.landing.companies.title);
    expect(copy.landing.companies.title).toMatch(/\bexample/i);
    expect(text(file('home.html'))).not.toMatch(/found \d+\s?[mh] ago/);
  });

  it('carries the ATS checker’s words and questions', () => {
    const html = file('ats-checker.html');
    expect(html).toContain(`<title>${copy.atsPage.tabTitle} · JobDeputy</title>`);
    expect(parse(html).querySelector('h1')?.textContent.trim()).toBe(
      copy.atsPage.titleLines.join(' '),
    );
    const data = JSON.parse(
      parse(html).querySelector('script[type="application/ld+json"]')?.textContent ?? '',
    );
    expect(data['@type']).toBe('FAQPage');
    expect(data.mainEntity).toHaveLength(copy.atsPage.faq.length);
    expect(file('help.html')).not.toContain('ld+json');
  });

  it('carries the cover letter page’s words and questions, every slot filled (#943)', () => {
    const page = parse(file('cover-letter.html'));
    const data = JSON.parse(
      page.querySelector('script[type="application/ld+json"]')?.textContent ?? '',
    );
    expect(data['@type']).toBe('FAQPage');
    const asked = data.mainEntity.map((one: { name: string }) => one.name);
    expect(asked).toEqual(copy.coverLetterPage.faq.map(([question]) => question));
    expect(asked.slice(0, 2)).toEqual(['Do I need a cover letter?', 'How long should it be?']);
    // What a search engine is told is what the page says.
    const words = page.body.textContent ?? '';
    for (const { name, acceptedAnswer } of data.mainEntity) {
      expect(words).toContain(name);
      expect(words).toContain(acceptedAnswer.text);
    }
    for (const title of [copy.coverLetterPage.linesTitle, copy.coverLetterPage.storiesTitle])
      expect(words).toContain(title);
    for (const name of ['cover-letter.html', 'resume-templates.html', 'ats-checker.html'])
      expect(file(name)).not.toMatch(/\{\w+\}(?!")/);
  });

  it('carries the Claude guide’s words, its connect steps and its questions (#788)', () => {
    const html = file('job-search-with-claude.html');
    expect(html).toContain(`<title>${copy.guides.claude.tabTitle} · JobDeputy</title>`);
    expect(html).toContain(
      '<link rel="canonical" href="https://jobdeputy.com/job-search-with-claude"',
    );
    const page = parse(html);
    expect(page.querySelector('h1')?.textContent.trim()).toBe(copy.guides.claude.title);
    expect([...page.querySelectorAll('h2')].map((one) => one.textContent?.trim())).toEqual(
      expect.arrayContaining(copy.guides.claude.sections.map((section) => section.title)),
    );
    // Prod's own server address, readable without a script.
    expect(html).toContain('https://api.jobdeputy.com/mcp');
    const data = JSON.parse(
      page.querySelector('script[type="application/ld+json"]')?.textContent ?? '',
    );
    expect(data['@type']).toBe('FAQPage');
    expect(data.mainEntity).toHaveLength(copy.guides.claude.sections.length);
    // Every page's footer links it, so a search engine finds it from any of them.
    for (const one of pages) {
      expect(one.body).toContain('href="/job-search-with-claude"');
    }
  });

  it('carries the Cursor, VS Code and Codex guide’s words and questions (#788)', () => {
    const html = file('job-search-with-cursor-vscode-codex.html');
    expect(html).toContain(`<title>${copy.guides.codingApps.tabTitle} · JobDeputy</title>`);
    const page = parse(html);
    expect(page.querySelector('h1')?.textContent.trim()).toBe(copy.guides.codingApps.title);
    // Prod's own server address, readable without a script.
    expect(html).toContain('https://api.jobdeputy.com/mcp');
    const data = JSON.parse(
      page.querySelector('script[type="application/ld+json"]')?.textContent ?? '',
    );
    expect(data.mainEntity).toHaveLength(copy.guides.codingApps.sections.length);
    for (const one of pages) {
      expect(one.body).toContain('href="/job-search-with-cursor-vscode-codex"');
    }
  });

  it('carries the résumé tailoring guide’s words and questions (#788)', () => {
    const html = file('tailor-resume-with-ai.html');
    expect(html).toContain(`<title>${copy.guides.tailoring.tabTitle} · JobDeputy</title>`);
    const page = parse(html);
    expect(page.querySelector('h1')?.textContent.trim()).toBe(copy.guides.tailoring.title);
    const data = JSON.parse(
      page.querySelector('script[type="application/ld+json"]')?.textContent ?? '',
    );
    expect(data.mainEntity).toHaveLength(copy.guides.tailoring.sections.length);
    for (const one of pages) {
      expect(one.body).toContain('href="/tailor-resume-with-ai"');
    }
  });

  it('keeps apart words that stand on lines of their own', () => {
    for (const page of pages) {
      expect(text(page.body)).toContain('JobDeputy Your job search partner');
      expect(text(page.body)).not.toMatch(/JobDeputyYour|ClaudeChat|GoogleSoftware/);
    }
  });

  it('says how to connect Claude, never that it is loading', () => {
    const help = text(file('help.html'));
    expect(help).toContain('claude mcp add --transport http --scope user jobdeputy');
    expect(help).toContain(PROD_MCP_URL);
    for (const page of pages) {
      expect(text(page.body)).not.toContain(copy.connectPage.loading);
      expect(text(page.body)).not.toMatch(/Loading/);
    }
  });

  it('keeps the text out of sight and free of what the CSP refuses', () => {
    for (const page of pages) {
      expect(pageHtml(shell, page)).toMatch(/<div id="root"[^>]*><div class="hidden">/);
      const body = parse(page.body).body;
      expect(body.querySelector('script, svg, img')).toBeNull();
      const attributes = [...body.querySelectorAll('*')].flatMap((one) => one.getAttributeNames());
      expect(new Set(attributes)).toEqual(new Set(['href']));
    }
  });

  it('fails the build when index.html lacks a place to write to', () => {
    const [page] = pages;
    if (!page) throw new Error('No pages');
    expect(() => pageHtml(shell.replace('id="root"', 'id="app"'), page)).toThrow('has no #root');
    expect(() => pageHtml('<title>x</title>', page)).toThrow('has no description');
  });

  it('writes text as text: a title cannot close its tag, nor the data its script', () => {
    const [landing] = pages;
    if (!landing) throw new Error('No pages');
    const html = pageHtml(shell, {
      ...landing,
      file: 'x.html',
      title: 'a </title><b>',
      description: '"><b>',
      body: '<p>$& $1</p>',
      jsonLd: '{"a":"</script><b>"}',
    });
    expect(html).not.toContain('<b>');
    expect(html).toContain('<p>$& $1</p>');
  });
});

describe('plainMarkup', () => {
  it('keeps text, headings and links, and drops the rest', () => {
    expect(
      plainMarkup(
        '<h2 class="a" id="b">Hi &lt;you&gt;</h2><div><span style="x"><svg a="1"><path d=""></path></svg></span></div><img src="/a.png"/><a class="c" href="/help">Help</a>',
      ),
    ).toBe('<h2>Hi &lt;you&gt;</h2> <a href="/help">Help</a>');
  });
});
