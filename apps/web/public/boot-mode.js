// #602: before the first paint, mark the page for night when the visitor chose night, or has not
// chosen and their browser is dark, so the boot loader and the page edge are dark from the start.
// A file, not inline: the site's policy allows scripts from itself only. Mirrors day-night.tsx.
(() => {
  try {
    const kept = localStorage.getItem('jd-landing-mode');
    const night = kept ? kept === 'night' : matchMedia('(prefers-color-scheme: dark)').matches;
    if (night) document.documentElement.dataset.bootMode = 'night';
  } catch {
    // Storage blocked: the loader stays light; the page still follows its own setting.
  }
})();
