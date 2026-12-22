import { useEffect } from 'react';
import { copy } from '@/copy/index.ts';
import type { SignInMode } from '@/lib/auth/index.ts';

/**
 * #434: the screen between a Sign in or Get started free click and managed login. It covers the
 * page at once, in the boot loader's look (the paper, the logo, a line under it), so the wait for
 * the sign-in page is never a dead click and the trip there and back reads as one. The logo
 * breathes. Under reduced motion it is a file that never moves (`jobdeputy-still.svg`, #650): Chrome
 * plays the story again when `#settled` is shown a second time, and the boot loader showed it first. The page under it does not scroll: the app's scroll lock
 * (lib/scroll-lock.ts, the mark Radix's dialogs set) holds it while the handoff shows.
 */
export function SignInHandoff({ mode }: { mode: SignInMode }) {
  useEffect(() => {
    const body = document.body;
    if (body.hasAttribute('data-scroll-locked')) return;
    body.setAttribute('data-scroll-locked', '1');
    return () => body.removeAttribute('data-scroll-locked');
  }, []);
  return (
    <div
      className="fixed inset-0 z-100 grid place-items-center bg-paper bg-radial-[circle_at_50%_44%] from-white from-0% via-surface via-28% to-transparent to-62% p-8 motion-safe:animate-fade-in"
      role="status"
    >
      <div className="grid w-full max-w-[520px] justify-items-center">
        <picture className="contents">
          <source media="(prefers-reduced-motion: reduce)" srcSet="/jobdeputy-still.svg" />
          <img
            className="aspect-[610/377] w-full motion-safe:animate-pulse"
            src="/jobdeputy-animated.svg#settled"
            alt=""
            width="610"
            height="377"
          />
        </picture>
        <p className="-mt-2 text-xs tracking-[0.02em] text-muted-foreground">
          {copy.handoff[mode]}
        </p>
      </div>
    </div>
  );
}
