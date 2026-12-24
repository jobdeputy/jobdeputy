import { useLayoutEffect, useSyncExternalStore } from 'react';
import { copy } from '@/copy';
import { PENDING_DELAY_MS, PENDING_MIN_MS } from '@/lib/use-delayed-pending.ts';

/** The loader's fade-out: the prototype's 618 ms secondary motion (index.html's duration-[618ms]). */
export const BOOT_EXIT_MS = 618;

/** Fired on window when the page shows from under the boot loader (or at once, if it never did). */
const REVEALED = 'jobdeputy:revealed';

/** Whether the page can be seen: no boot loader over it, or one already fading. */
export function isRevealed(): boolean {
  const loader = document.getElementById('boot-loader');
  return !loader || loader.dataset.state === 'done';
}

/** Calls `onChange` when the page is revealed; returns the unsubscribe (useSyncExternalStore). */
export function onRevealed(onChange: () => void): () => void {
  window.addEventListener(REVEALED, onChange);
  return () => window.removeEventListener(REVEALED, onChange);
}

/**
 * How long the boot loader must stay before it ends, given how far its reveal animation has run
 * (`null`: unknown) and when that reveal is over (`revealEnd`), both counted with its delay.
 * Before the 300 ms delay it was never seen, so it goes at once (`'never-shown'`). Still fading
 * in, it goes back out from where it is, with no hold (#980: held, it would finish fading in over
 * a page that is ready). Fully shown, it stays until 500 ms after the delay (useDelayedPending's
 * minimum).
 */
export function bootHoldMs(
  revealElapsed: number | null,
  revealEnd: number,
): number | 'never-shown' {
  if (revealElapsed === null || revealElapsed < PENDING_DELAY_MS) return 'never-shown';
  if (revealElapsed < revealEnd) return 0;
  return Math.max(0, PENDING_DELAY_MS + PENDING_MIN_MS - revealElapsed);
}

/** The loader's CSS reveal (`boot-reveal`), if the browser can report it. */
function revealOf(loader: HTMLElement): Animation | undefined {
  return loader
    .getAnimations?.({ subtree: true })
    .find((animation) => (animation as CSSAnimation).animationName === 'boot-reveal');
}

/**
 * When the reveal is over, its delay included: 680 ms, or 301 ms under reduced motion. Read from
 * the animation, so the CSS alone says it; if it can't be, the loader counts as shown once its
 * delay is over.
 */
function revealEnd(reveal: Animation | undefined): number {
  const end = reveal?.effect?.getComputedTiming().endTime;
  return typeof end === 'number' ? end : PENDING_DELAY_MS;
}

/**
 * How long ago the reveal started, delay included, or null. Measured from its start time, not its
 * `currentTime`, which stops at the animation's end.
 */
function revealElapsed(reveal: Animation | undefined): number | null {
  const start = reveal?.startTime;
  // The document timeline and performance.now() share the page's time origin.
  return typeof start === 'number' ? performance.now() - start : null;
}

/**
 * Ends the boot loader (index.html) once the app has rendered. Never seen: it is removed at once.
 * Still fading in: it stops where it is and fades back out at once, its logo gone (#980).
 * Fully shown: the app stays inert under it for the rest of its 500 ms, then the logo jumps to its
 * settled frame, the track fills, and it fades out, inert (the app usable at once), with a polite
 * "ready", while the page rises in under it on the same timing.
 * We never wait for the story to finish. Safe to call more than once.
 */
export function finishBoot(): void {
  const loader = document.getElementById('boot-loader');
  if (!loader || loader.dataset.state) return;
  loader.dataset.state = 'ending';

  const reveal = revealOf(loader);
  const hold = bootHoldMs(revealElapsed(reveal), revealEnd(reveal));
  if (hold === 'never-shown') {
    loader.remove();
    window.dispatchEvent(new Event(REVEALED));
    return;
  }
  const root = document.getElementById('root');
  const handOver = () => {
    // Usable at once, as the page rises in under the fade (index.html's #root, a CSS animation).
    if (root) root.inert = false;
    // #496: the page rises 13 px under the fade. A page that fits the window would be 13 px too
    // tall while it does, and a scrollbar would flash (the page narrowing, then widening, just
    // after sign-up). Clipped only then; a longer page already has its scrollbar.
    const html = document.documentElement;
    const clip = html.scrollHeight <= window.innerHeight;
    if (clip) html.style.overflowY = 'clip';
    loader.dataset.state = 'done';
    window.dispatchEvent(new Event(REVEALED));
    // Inert while it fades: out of the accessibility tree, and its Reload link (shown after 8 s)
    // gives up focus, which goes back to the page as on any fresh load.
    if (loader.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    loader.inert = true;
    const status = document.getElementById('boot-status');
    if (status) status.textContent = copy.boot.ready;
    removeWhenSettled(loader, root, () => {
      if (clip) html.style.removeProperty('overflow-y');
    });
  };
  if (hold === 0) {
    // Now, not on a timer: a frame could be painted before it, the logo over the drawn page. A
    // reveal still running stops, so the loader never grows any clearer as it fades out.
    if (reveal?.playState === 'running') reveal.pause();
    handOver();
    return;
  }
  if (root) root.inert = true;
  setTimeout(handOver, hold);
}

/**
 * Removes the loader once its fade and the page's rise (keyed to the loader, so removing it would
 * cut the rise short) have both ended or been cancelled; at once when there are none (reduced
 * motion). getAnimations() settles styles first, so both exist the moment the fade starts. No
 * timer: in a hidden tab they wait and run when it is back, and a cancelled one settles too.
 */
function removeWhenSettled(
  loader: HTMLElement,
  root: HTMLElement | null,
  after: () => void = () => {},
) {
  const moving = [loader, ...(root ? [root] : [])].flatMap((element) =>
    (element.getAnimations?.() ?? []).map((animation) => settled(animation, element)),
  );
  if (moving.length === 0) {
    loader.remove();
    after();
    return;
  }
  const remove = () => {
    loader.remove();
    after();
  };
  void Promise.all(moving).then(remove);
  // A backstop at twice the fade: Linux WebKit settles neither the promise nor the events for this
  // fade. Only a start delayed past it (a long stall) could cut the rise short.
  setTimeout(remove, BOOT_EXIT_MS * 2);
}

/**
 * When an animation on `element` has ended or been cancelled: its `finished` promise, or the
 * element's own end or cancel event for that same transition or animation, whichever comes first
 * (WebKit does not always settle `finished`; the events it does fire).
 */
function settled(animation: Animation, element: HTMLElement): Promise<void> {
  // No promise to wait on (a stub, an old engine): nothing to wait for.
  if (!animation.finished) return Promise.resolve();
  // A CSS transition names its property; a CSS animation, its keyframes.
  const property = (animation as Partial<CSSTransition>).transitionProperty;
  const name = (animation as Partial<CSSAnimation>).animationName;
  const kind = property ? 'transition' : 'animation';
  return new Promise((resolve) => {
    const done = (event?: Event) => {
      if (event) {
        if (event.target !== element) return;
        const ended =
          (event as TransitionEvent).propertyName ?? (event as AnimationEvent).animationName;
        if ((property ?? name) && ended && ended !== (property ?? name)) return;
      }
      element.removeEventListener(`${kind}end`, done);
      element.removeEventListener(`${kind}cancel`, done);
      resolve();
    };
    element.addEventListener(`${kind}end`, done);
    element.addEventListener(`${kind}cancel`, done);
    animation.finished.then(
      () => done(),
      () => done(),
    );
  });
}

/** Whether the page can be seen yet: what starts motion the visitor should watch (the story). */
export function useRevealed(): boolean {
  return useSyncExternalStore(onRevealed, isRevealed, () => true);
}

/**
 * Ends the boot loader once `ready` (the app's first screen can show). Today: on first render.
 * Before the browser paints that screen (a layout effect), so it is never seen under the loader.
 */
export function useFinishBoot(ready = true): void {
  useLayoutEffect(() => {
    if (ready) finishBoot();
  }, [ready]);
}
