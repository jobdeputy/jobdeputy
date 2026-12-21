import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type Plugin } from 'vite';
import { escapeHtml } from './html-copy.ts';
import { SOCIAL_CARD_SIZE } from './scripts/social-card-size.ts';
import type { PageHead } from './src/components/public/page-head.ts';
import { en } from './src/copy/en.ts';
import type { PrerenderedPage } from './src/prerender.tsx';

/** Replaces the one match of `pattern`; a page without it fails the build, never ships half done. */
function replaceOne(html: string, pattern: RegExp, by: string, what: string): string {
  if (!pattern.test(html)) throw new Error(`index.html has no ${what} to prerender into.`);
  return html.replace(pattern, () => by);
}

/** #605: a page's canonical link, and what a link to it shows in Slack, LinkedIn, X and others. */
function linkTags({ title, description, url, image }: PageHead): string {
  const og = {
    site_name: en.shell.wordmark.join(''),
    type: 'website',
    title,
    description,
    url,
    image: image.url,
    'image:width': String(SOCIAL_CARD_SIZE.width),
    'image:height': String(SOCIAL_CARD_SIZE.height),
    'image:alt': image.alt,
  };
  return [
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    ...Object.entries(og).map(
      ([name, value]) => `<meta property="og:${name}" content="${escapeHtml(value)}" />`,
    ),
    // X takes the rest from the Open Graph tags.
    '<meta name="twitter:card" content="summary_large_image" />',
  ].join('\n    ');
}

/**
 * The built index.html as one page's own file: its title, description, link tags and text. The text is not
 * displayed (the boot loader shows, as on any page), and the app replaces it as it starts.
 */
export function pageHtml(shell: string, page: PrerenderedPage): string {
  const jsonLd = page.jsonLd
    ? // `<` as \u003c, so no text can close the script.
      `\n    <script type="application/ld+json">${page.jsonLd.replaceAll('<', '\\u003c')}</script>`
    : '';
  let html = replaceOne(
    shell,
    /<title>[^<]*<\/title>/,
    `<title>${escapeHtml(page.title)}</title>\n    ${linkTags(page)}${jsonLd}`,
    'title',
  );
  html = replaceOne(
    html,
    /<meta name="description" content="[^"]*"\s*\/?>/,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    'description',
  );
  const root = /(<div id="root"[^>]*>)<\/div>/;
  const open = root.exec(html)?.[1] ?? '';
  return replaceOne(html, root, `${open}<div class="hidden">${page.body}</div></div>`, '#root');
}

/**
 * #603: after the app is built, renders each public page (src/prerender.tsx, built for Node with
 * this same config) and writes it beside index.html, which stays the plain app for every other
 * address. CloudFront serves them (infra/lib/web-stack.ts, `viewerRequestCode`).
 */
export function prerender(): Plugin {
  let outDir = '';
  let skip = false;
  return {
    name: 'jobdeputy-prerender',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
      // Its own build for Node comes through here too.
      skip = Boolean(config.build.ssr);
    },
    async closeBundle(error?: Error) {
      if (skip || error) return;
      const here = fileURLToPath(new URL('.', import.meta.url));
      // Under node_modules, so its imports resolve and git ignores it; one per run, so two builds
      // at once never share it.
      const ssrDir = join(here, `node_modules/.prerender-${process.pid}`);
      try {
        await build({
          configFile: join(here, 'vite.config.ts'),
          root: here,
          logLevel: 'warn',
          // Never the test build's mode, whose fake sign-in needs a browser's storage.
          mode: 'production',
          build: {
            ssr: 'src/prerender.tsx',
            outDir: ssrDir,
            emptyOutDir: true,
            copyPublicDir: false,
          },
        });
        const { prerenderedPages } = (await import(
          pathToFileURL(join(ssrDir, 'prerender.js')).href
        )) as typeof import('./src/prerender.tsx');
        const shell = await readFile(join(outDir, 'index.html'), 'utf8');
        for (const page of prerenderedPages()) {
          await writeFile(join(outDir, page.file), pageHtml(shell, page));
        }
      } finally {
        await rm(ssrDir, { recursive: true, force: true });
      }
    },
  };
}
