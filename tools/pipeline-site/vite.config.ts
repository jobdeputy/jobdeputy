import { defineConfig } from 'vite';

// Served from GitHub Pages under /<repo>/: relative paths work there and on a local preview.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
});
