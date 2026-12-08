import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';
import { AuthButton, type AuthControl } from './auth-button.tsx';

/** The sections the header links to, by their element IDs (the landing's section files). */
/** In the page's order: the AI section comes first, then the features. */
const SECTIONS = ['integrations', 'features'] as const;

/**
 * The floating top bar (rounded and frosted: content scrolling under it shows through, blurred),
 * 0.75rem from the top and sides: the brand on the left, the section links in the middle, sign-in and sign-up on the right. Phones keep only
 * "Sign in" here; the hero right below offers "Get started free". At least --header-height tall,
 * it grows and wraps to a second row when enlarged text no longer fits on one.
 */
export function SiteHeader({
  auth,
  away = false,
  actions = true,
}: {
  /** Sign in and Get started free; without it (#408: signed in, on a public page), Go to my dashboard. */
  auth?: AuthControl;
  /** #408: on another page (privacy, terms, help): no section links; the brand opens the home page. */
  away?: boolean;
  /** #408: false while it isn't known yet whether anyone is signed in: no buttons yet. */
  actions?: boolean;
}) {
  const header = useRef<HTMLElement>(null);
  useHeaderOffset(header);
  const scrolled = useScrolled();
  const inView = useSectionInView();
  return (
    <header
      ref={header}
      className={cn(
        'sticky top-3 z-20 mx-3 mt-3 flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[36px] border bg-header-surface px-[17px] py-1.5 shadow-[0_10px_30px_rgba(55,48,36,0.08)] backdrop-blur-[18px] backdrop-saturate-180 transition-colors duration-300 sm:mx-6 sm:px-6',
        // Once the page scrolls, a faint green edge.
        scrolled ? 'border-green-line' : 'border-line-soft',
      )}
    >
      <a
        href="/"
        onClick={away ? (event) => followLink(event, '/') : backToTop}
        className="group inline-flex min-h-11 min-w-0 items-center gap-2 rounded-[15px] py-0.5 pe-2.5 transition-colors duration-180 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
      >
        <BrandMark />
      </a>
      {/* #408: not on the public pages, which keep to the brand and signing in. */}
      {!away && (
        <>
          {/* From laptops up: links to the page's sections (phones keep the bar to the brand and
          sign-in). Plain anchors: the address stays `/`, so the app's router is not involved. */}
          <nav
            aria-label={copy.landing.nav.label}
            className="mx-auto hidden items-center gap-1 lg:flex"
          >
            {SECTIONS.map((id) => (
              <a
                key={id}
                href={`#${id}`}
                aria-current={inView === id ? 'location' : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-[15px] px-4 text-[0.9375rem] font-bold transition-colors duration-180 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid',
                  inView === id ? 'text-green-ink' : 'text-ink-soft hover:text-ink',
                )}
              >
                {copy.landing.nav[id]}
              </a>
            ))}
          </nav>
        </>
      )}
      <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-2 md:gap-3.5">
        {!actions ? null : auth ? (
          <>
            <AuthButton control={auth} mode="sign-in" variant="outline">
              {copy.landing.signIn}
            </AuthButton>
            <AuthButton control={auth} mode="sign-up" className="hidden md:inline-flex">
              {copy.landing.getStarted}
            </AuthButton>
          </>
        ) : (
          <a href="/" onClick={(event) => followLink(event, '/')} className={buttonVariants()}>
            {copy.publicPages.open}
          </a>
        )}
      </div>
    </header>
  );
}

/**
 * The brand (the header's, and the footer's on the landing) returns to the start of the landing
 * page without a reload: it scrolls to the top
 * (instantly when reduced motion is preferred) and drops any `#section` from the address.
 * Modified clicks (new tab, new window) keep the browser's default.
 */
export function backToTop(event: React.MouseEvent<HTMLAnchorElement>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
  if (window.location.hash) window.history.pushState(null, '', '/');
}

/**
 * Publishes the header's real height as `--header-offset` on the page root, so the scroll padding
 * follows it when enlarged text makes the header grow or wrap. CSS falls back to
 * `--header-height`, the minimum, before this runs.
 */
function useHeaderOffset(header: React.RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = header.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    let published = -1;
    // The observed border box, unrounded; written only when the height changes (a width-only
    // resize leaves the page's styles alone).
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize;
      if (height === undefined || height === published) return;
      published = height;
      root.style.setProperty('--header-offset', `${height}px`);
    });
    observer.observe(element, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty('--header-offset');
    };
  }, [header]);
}

/** Whether the page has scrolled away from the top. */
function useScrolled(): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(scrollY > 8);
    update();
    addEventListener('scroll', update, { passive: true });
    return () => removeEventListener('scroll', update);
  }, []);
  return scrolled;
}

/** Which of the header's sections is in the middle of the screen, if any. */
function useSectionInView(): (typeof SECTIONS)[number] | undefined {
  const [inView, setInView] = useState<(typeof SECTIONS)[number]>();
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const shown = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) shown.add(entry.target.id);
          else shown.delete(entry.target.id);
        }
        setInView(SECTIONS.find((id) => shown.has(id)));
      },
      // A band across the middle of the screen.
      { rootMargin: '-45% 0px -50% 0px' },
    );
    for (const id of SECTIONS) {
      const section = document.getElementById(id);
      if (section) observer.observe(section);
    }
    return () => observer.disconnect();
  }, []);
  return inView;
}
