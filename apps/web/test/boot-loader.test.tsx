import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fillHtmlCopy } from '../html-copy.ts';
import { en } from '../src/copy/en.ts';
import { BOOT_EXIT_MS, bootHoldMs, finishBoot, useFinishBoot } from '../src/lib/boot-loader.ts';
import { PENDING_DELAY_MS, PENDING_MIN_MS } from '../src/lib/use-delayed-pending.ts';
import { renderApp } from './render-app.tsx';

// Read from disk (Vitest runs in apps/web): Vitest does not load CSS, and the page is not a module.
const indexHtml = fillHtmlCopy(readFileSync('index.html', 'utf8'));
const animationsCss = readFileSync('src/styles/animations.css', 'utf8');

/** The real page body (loader, status, root) as built, without its script. */
function mountIndexBody() {
  const page = document.createElement('template');
  page.innerHTML = /<body>([\s\S]*)<\/body>/.exec(indexHtml)?.[1] ?? '';
  for (const script of page.content.querySelectorAll('script')) script.remove();
  document.body.innerHTML = page.innerHTML;
  expect(document.querySelector('script')).toBeNull();
}

/** When the loader is fully shown: its 300 ms delay and 380 ms fade-in; 1 ms with reduced motion. */
const SHOWN_MS = 680;
const SHOWN_STILL_MS = 301;

/**
 * Makes the loader's CSS reveal report it started `elapsed` ms ago (delay included). Its
 * currentTime is what a browser reports: stopped at the end (680 ms) once it has finished.
 */
function revealAt(elapsed: number, end = SHOWN_MS) {
  const loader = document.getElementById('boot-loader') as HTMLElement;
  const reveal = {
    animationName: 'boot-reveal',
    startTime: performance.now() - elapsed,
    currentTime: Math.min(elapsed, end),
    playState: elapsed < end ? 'running' : 'finished',
    effect: { getComputedTiming: () => ({ endTime: end }) },
    pause: vi.fn(),
  };
  loader.getAnimations = () => [reveal] as unknown as Animation[];
  return reveal;
}

/** How far a CSS cubic-bezier has got (0 to 1) at `time` (0 to 1) of its run. */
function easedAt([x1, y1, x2, y2]: [number, number, number, number], time: number): number {
  const along = (a: number, b: number, t: number) =>
    3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let [from, to] = [0, 1];
  for (let step = 0; step < 40; step += 1) {
    const middle = (from + to) / 2;
    if (along(x1, x2, middle) < time) from = middle;
    else to = middle;
  }
  return along(y1, y2, from);
}

const loader = () => document.getElementById('boot-loader');
const root = () => document.getElementById('root') as HTMLElement;
const status = () => document.getElementById('boot-status')?.textContent;

beforeEach(() => {
  vi.useFakeTimers();
  mountIndexBody();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('bootHoldMs', () => {
  it('counts a loader as never seen before the delay ends, or when its reveal is unknown', () => {
    expect(bootHoldMs(null, SHOWN_MS)).toBe('never-shown');
    expect(bootHoldMs(0, SHOWN_MS)).toBe('never-shown');
    expect(bootHoldMs(PENDING_DELAY_MS - 1, SHOWN_MS)).toBe('never-shown');
  });

  it('never holds a loader still fading in (#980)', () => {
    expect(bootHoldMs(PENDING_DELAY_MS, SHOWN_MS)).toBe(0);
    expect(bootHoldMs(PENDING_DELAY_MS + 120, SHOWN_MS)).toBe(0);
    expect(bootHoldMs(SHOWN_MS - 1, SHOWN_MS)).toBe(0);
  });

  it('keeps a fully shown loader up for the rest of its minimum, and no longer', () => {
    expect(bootHoldMs(SHOWN_MS, SHOWN_MS)).toBe(PENDING_DELAY_MS + PENDING_MIN_MS - SHOWN_MS);
    expect(bootHoldMs(PENDING_DELAY_MS + PENDING_MIN_MS, SHOWN_MS)).toBe(0);
    expect(bootHoldMs(5000, SHOWN_MS)).toBe(0);
    // Reduced motion shows it at once, so nearly the whole minimum is left.
    expect(bootHoldMs(SHOWN_STILL_MS, SHOWN_STILL_MS)).toBe(PENDING_MIN_MS - 1);
  });
});

describe('finishBoot', () => {
  it('removes a loader that was never seen at once, without a word or an inert app', () => {
    revealAt(PENDING_DELAY_MS - 1);
    finishBoot();
    expect(loader()).toBeNull();
    expect(root().inert).toBe(false);
    expect(status()).toBe('');
  });

  it('removes the loader at once when the browser cannot report its reveal', () => {
    finishBoot();
    expect(loader()).toBeNull();
  });

  it('removes the loader at once while its reveal has not started yet', () => {
    (loader() as HTMLElement).getAnimations = () =>
      [{ animationName: 'boot-reveal', startTime: null }] as unknown as Animation[];
    finishBoot();
    expect(loader()).toBeNull();
  });

  it('turns a loader still fading in back at once: no hold, stopped where it is (#980)', async () => {
    const reveal = revealAt(PENDING_DELAY_MS + 120);
    const element = loader() as HTMLElement;
    finishBoot();
    // In the same task, so no frame shows the logo over the drawn page.
    expect(element.dataset.state).toBe('done');
    expect(reveal.pause).toHaveBeenCalledOnce();
    expect(root().inert).toBe(false);
    expect(element.inert).toBe(true);
    expect(status()).toBe(en.boot.ready);
    await vi.waitFor(() => expect(loader()).toBeNull());
  });

  it('holds a fully shown loader for its minimum over an inert app, then settles, announces, and fades', async () => {
    const reveal = revealAt(SHOWN_MS + 20);
    finishBoot();
    expect(reveal.pause).not.toHaveBeenCalled();
    expect(root().inert).toBe(true);
    expect(loader()?.dataset.state).toBe('ending');

    vi.advanceTimersByTime(PENDING_DELAY_MS + PENDING_MIN_MS - SHOWN_MS - 21);
    expect(root().inert).toBe(true);
    expect(loader()?.dataset.state).toBe('ending');
    expect(status()).toBe('');

    const element = loader() as HTMLElement;
    vi.advanceTimersByTime(1);
    expect(root().inert).toBe(false);
    expect(element.dataset.state).toBe('done');
    expect(element.inert).toBe(true);
    expect(status()).toBe(en.boot.ready);
    // Its only animation (the stubbed reveal) has settled: it goes.
    await vi.waitFor(() => expect(loader()).toBeNull());
  });

  it('holds the still loader of reduced motion from the moment it shows', () => {
    revealAt(PENDING_DELAY_MS + 100, SHOWN_STILL_MS);
    finishBoot();
    vi.advanceTimersByTime(PENDING_MIN_MS - 101);
    expect(loader()?.dataset.state).toBe('ending');
    vi.advanceTimersByTime(1);
    expect(loader()?.dataset.state ?? 'gone').not.toBe('ending');
  });

  it('takes focus off its Reload link as it hands over', () => {
    const reload = document.querySelector<HTMLAnchorElement>('#boot-loader a') as HTMLAnchorElement;
    reload.focus();
    expect(document.activeElement).toBe(reload);
    revealAt(PENDING_DELAY_MS + PENDING_MIN_MS);
    finishBoot();
    vi.advanceTimersByTime(0);
    expect(document.activeElement).not.toBe(reload);
  });

  it('ends a loader seen past its minimum without a hold, long after its reveal finished', () => {
    revealAt(PENDING_DELAY_MS + PENDING_MIN_MS + 2000);
    finishBoot();
    vi.advanceTimersByTime(0);
    expect(loader()?.dataset.state).toBe('done');
  });

  it("goes once its fade and the page's rise have both settled", async () => {
    const settle = { fade: () => {}, rise: () => {} };
    const fade = new Promise<void>((resolve) => {
      settle.fade = resolve;
    });
    const rise = new Promise<void>((resolve) => {
      settle.rise = resolve;
    });
    // The loader's reveal (seen long enough) and its fade, both reported by getAnimations.
    const seen = { animationName: 'boot-reveal', startTime: performance.now() - 2000 };
    (loader() as HTMLElement).getAnimations = () =>
      [{ ...seen, finished: fade }] as unknown as Animation[];
    root().getAnimations = () => [{ finished: rise }] as unknown as Animation[];
    finishBoot();
    vi.advanceTimersByTime(0);
    settle.fade();
    // Every pending promise run: the fade alone has settled, the rise has not.
    await vi.advanceTimersByTimeAsync(0);
    expect(loader()).not.toBeNull();
    settle.rise();
    await vi.waitFor(() => expect(loader()).toBeNull());
  });

  it("goes on the elements' own end events when an engine never settles `finished`", async () => {
    const never = new Promise<void>(() => {});
    const seen = { animationName: 'boot-reveal', startTime: performance.now() - 2000 };
    // The reveal (seen long enough, already over) and the fade, a transition of opacity.
    (loader() as HTMLElement).getAnimations = () =>
      [seen, { transitionProperty: 'opacity', finished: never }] as unknown as Animation[];
    root().getAnimations = () =>
      [{ animationName: 'boot-rise', finished: never }] as unknown as Animation[];
    finishBoot();
    vi.advanceTimersByTime(0);
    root().dispatchEvent(Object.assign(new Event('animationend'), { animationName: 'boot-rise' }));
    // An end event from inside the loader, or for another property, is not its fade: it stays.
    const inner = loader()?.querySelector('p');
    inner?.dispatchEvent(new Event('transitionend', { bubbles: true }));
    loader()?.dispatchEvent(
      Object.assign(new Event('transitionend'), { propertyName: 'transform' }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(loader()).not.toBeNull();
    loader()?.dispatchEvent(Object.assign(new Event('transitionend'), { propertyName: 'opacity' }));
    await vi.waitFor(() => expect(loader()).toBeNull());
  });

  it('goes at the latest at twice its fade, where an engine settles nothing (Linux WebKit)', () => {
    const never = new Promise<void>(() => {});
    const seen = { animationName: 'boot-reveal', startTime: performance.now() - 2000 };
    (loader() as HTMLElement).getAnimations = () =>
      [seen, { transitionProperty: 'opacity', finished: never }] as unknown as Animation[];
    finishBoot();
    vi.advanceTimersByTime(BOOT_EXIT_MS * 2 - 1);
    expect(loader()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(loader()).toBeNull();
  });

  it('goes when its animations are cancelled too', async () => {
    const seen = { animationName: 'boot-reveal', startTime: performance.now() - 2000 };
    const cancelled = Promise.reject(new DOMException('cancelled', 'AbortError'));
    cancelled.catch(() => {});
    (loader() as HTMLElement).getAnimations = () =>
      [{ ...seen, finished: cancelled }] as unknown as Animation[];
    finishBoot();
    vi.advanceTimersByTime(0);
    await vi.waitFor(() => expect(loader()).toBeNull());
  });

  it('runs once, however often it is called', async () => {
    revealAt(SHOWN_MS);
    finishBoot();
    vi.advanceTimersByTime(PENDING_MIN_MS);
    // A second call during the fade must not end it again (or restart the hold).
    revealAt(PENDING_DELAY_MS);
    finishBoot();
    expect(root().inert).toBe(false);
    await vi.waitFor(() => expect(loader()).toBeNull());
    expect(() => finishBoot()).not.toThrow();
  });
});

describe('useFinishBoot', () => {
  function Screen({ ready }: { ready: boolean }) {
    useFinishBoot(ready);
    return null;
  }

  it('waits until the app is ready', () => {
    const view = render(<Screen ready={false} />, { container: root() });
    expect(loader()).not.toBeNull();
    view.rerender(<Screen ready />);
    expect(loader()).toBeNull();
  });

  it('is what the landing page ends the boot with', async () => {
    // Real timers: the page waits for its session check before it can end the boot.
    vi.useRealTimers();
    await renderApp(undefined, { container: root() });
    // Ended by an effect just after the page renders.
    await vi.waitFor(() => expect(loader()).toBeNull());
  });
});

describe('boot loader markup (index.html)', () => {
  it('says what en.ts says', () => {
    expect(document.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(
      en.boot.progressLabel,
    );
    // happy-dom parses <noscript> as markup; a browser running scripts does not show it.
    const lines = [...document.querySelectorAll('#boot-loader p')]
      .filter((line) => !line.closest('noscript'))
      .map((line) => line.textContent?.replace(/\s+/g, ' ').trim());
    expect(lines).toEqual([en.boot.status, `${en.boot.slow} ${en.boot.reload}`]);
    expect(document.querySelector('#boot-loader noscript')?.textContent?.trim()).toBe(
      en.boot.noScript,
    );
  });

  it('rises the page in as it fades, on its timing, unless motion is reduced', () => {
    expect(loader()?.classList.contains('peer')).toBe(true);
    expect(root().classList.contains('peer-data-[state=done]:motion-safe:animate-boot-rise')).toBe(
      true,
    );
    expect(animationsCss).toContain(`--animate-boot-rise: boot-rise ${BOOT_EXIT_MS}ms`);
  });

  it('keeps the page unseen until the loader ends, so it never fades in over one (#980)', () => {
    expect(root().classList.contains('peer-[:not([data-state])]:opacity-0')).toBe(true);
  });

  it('fades out over BOOT_EXIT_MS', () => {
    expect(loader()?.className).toContain(`duration-[${BOOT_EXIT_MS}ms]`);
  });

  it('fades in slowly at first, so an app ready early in the fade shows no logo blink (#980)', () => {
    const tokensCss = readFileSync('src/styles/tokens.css', 'utf8');
    const [, duration, easing] =
      /--animate-boot-reveal: boot-reveal (\d+)ms (.+) 300ms both;/.exec(animationsCss) ?? [];
    // A token is followed to its curve.
    const token = /^var\((--[\w-]+)\)$/.exec(easing ?? '')?.[1];
    const curve = token ? tokensCss.split(`${token}: `)[1] : easing;
    const points = /^cubic-bezier\(([^)]+)\)/
      .exec(curve ?? '')?.[1]
      ?.split(',')
      .map(Number);
    expect(points).toHaveLength(4);
    const shown = (ms: number) =>
      easedAt(points as [number, number, number, number], ms / Number(duration));
    expect(shown(100)).toBeLessThan(0.1);
    expect(shown(150)).toBeLessThan(0.2);
    expect(shown(Number(duration))).toBeCloseTo(1);
  });

  it('reveals after the shared loading delay, with or without motion', () => {
    const delays = [
      ...animationsCss.matchAll(/--animate-boot-reveal[\w-]*: boot-reveal .* (\d+)ms both;/g),
    ];
    expect(delays.map((match) => Number(match[1]))).toEqual([PENDING_DELAY_MS, PENDING_DELAY_MS]);
  });
});

// #650: the logo that never moves, for people who ask for less motion.
it('the still logo is the animated one, its settled rules always on', () => {
  const animated = readFileSync('public/jobdeputy-animated.svg', 'utf8');
  const reduced = '@media (prefers-reduced-motion: reduce) {';
  expect(animated.split(reduced)).toHaveLength(2);
  expect(readFileSync('public/jobdeputy-still.svg', 'utf8')).toBe(
    animated.replace(reduced, '@media all {'),
  );
});
