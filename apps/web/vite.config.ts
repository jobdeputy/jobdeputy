import { fileURLToPath } from 'node:url';
import { siteCsp } from '@jobdeputy/shared/web-csp';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { coverage } from '../../vitest.shared.ts';
import { htmlCopy } from './html-copy.ts';
import { prerender } from './prerender.ts';
import { searchFiles } from './search-files.ts';

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), htmlCopy(), searchFiles(), prerender()],
  // #164: the build's commit (CI sets GITHUB_SHA), which a report of a problem attaches; the
  // test build's is fixed, so its screenshots never differ by commit.
  define: {
    __APP_VERSION__: JSON.stringify(
      mode === 'e2e'
        ? 'e2e'
        : // APP_VERSION when CI names the commit (a pull request's head), else the build's.
          (process.env.APP_VERSION || process.env.GITHUB_SHA)?.slice(0, 12) || 'local',
    ),
  },
  // Always this port: dev stacks let managed login return only to it (LOCAL_WEB_ORIGIN, #111).
  server: { port: 5173, strictPort: true },
  // Preview would follow the dev server's strictPort; it may move to a free port as before.
  // The test build is served under the site's own policy, so a browser test fails on what the
  // deployed site would refuse. Its API is the test's own, on this origin.
  preview: {
    strictPort: false,
    ...(mode === 'e2e' ? { headers: { 'Content-Security-Policy': siteCsp() } } : {}),
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    rolldownOptions: {
      // The component gallery (src/gallery/) is built only for tests (`--mode e2e`, allowed by
      // name so any other mode leaves it out) and served by the dev server. It never ships.
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        ...(mode === 'e2e'
          ? { gallery: fileURLToPath(new URL('./gallery.html', import.meta.url)) }
          : {}),
      },
    },
    modulePreload: {
      // Code loaded when it is needed (signing in, the signed-in pages) is imported without
      // preload links: after one fails, Safari waits for it for good, so Try again never works.
      resolveDependencies: (_file, deps, { hostType }) => (hostType === 'js' ? [] : deps),
    },
    // The test build has its own folder, so a deploy (which uploads dist/) can never pick it up.
    ...(mode === 'e2e' ? { outDir: 'dist-e2e' } : {}),
  },
  test: {
    coverage,
    environment: 'happy-dom',
    // A US time zone, as most of the launch's users are in (and never UTC, which hides bugs that
    // read a UTC date in the viewer's zone, #49). Workers inherit it.
    env: { TZ: 'America/New_York' },
    // Playwright owns e2e/; Vitest runs only the unit tests.
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    // A whole test may wait on several of those under load (docs/testing.md: generous timeouts).
    testTimeout: 15_000,
  },
}));
