// #602, #922: before the first paint, mark the page for night when the browser is set to dark, so
// the boot loader and the page edge are dark from the start. A file, not inline: the site's policy
// allows scripts from itself only. Mirrors day-night.tsx (the browser's setting only, no toggle).
(() => {
  try {
    if (matchMedia('(prefers-color-scheme: dark)').matches) {
      document.documentElement.dataset.bootMode = 'night';
    }
  } catch {
    // No matchMedia: the loader stays light; the page still follows its own setting.
  }
})();
