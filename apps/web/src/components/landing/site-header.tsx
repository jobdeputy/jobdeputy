import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { BrandMark } from '@/components/brand-mark.tsx';
import { useNightMode } from '@/components/landing/day-night.tsx';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';
import { AuthButton, type AuthControl } from './auth-button.tsx';

/** The sections the header links to, by their element IDs (the landing's section files). */
/** In the page's order: the AI section comes first, then the features. */
const SECTIONS = ['integrations', 'features', 'tools'] as const;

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
  toggle,
}: {
  /** The landing's day and night switch, before the buttons. */
  toggle?: React.ReactNode;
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
  const night = useHeroNight();
  // Night mode: the page is dark, so the logo turns light (the header's words follow the tokens).
  const darkPage = useNightMode();
  const inView = useSectionInView();
  return (
    <header
      ref={header}
      data-lit={night ? 'night' : undefined}
      className={cn(
        // #602: never wider than the page's content (1280px, as the footer's), so a zoomed-out page
        // keeps its logo and buttons over the content, not at the far edges.
        'sticky top-3 z-20 mx-[max(12px,calc((100%-1280px)/2))] mt-3 flex min-h-(--header-height) flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[36px] border px-[17px] py-1.5 transition-[background-color,border-color,box-shadow,backdrop-filter] duration-300 motion-reduce:transition-none sm:mx-[max(24px,calc((100%-1280px)/2))] sm:px-6',
        // #563: at the top it melts into the page (the hero shows through); once the page
        // scrolls, its frosted surface, shadow and a faint green edge come in.
        // Over the hero's night: no outline, like the other chapters; light words, and once the page
        // scrolls a dark glass behind them so the hero's words never show through.
        night
          ? scrolled
            ? 'border-transparent bg-night-glass text-paper backdrop-blur-[18px] backdrop-saturate-180'
            : 'border-transparent bg-transparent text-paper'
          : scrolled
            ? 'border-green-line bg-header-surface shadow-[0_10px_30px_rgba(55,48,36,0.08)] backdrop-blur-[18px] backdrop-saturate-180'
            : 'border-transparent bg-transparent',
      )}
    >
      <a
        href="/"
        onClick={away ? (event) => followLink(event, '/') : backToTop}
        className="group inline-flex min-h-11 min-w-0 items-center gap-2 rounded-[15px] py-0.5 pe-2.5 transition-colors duration-180 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
      >
        <BrandMark onDark={night || darkPage} />
      </a>
      {/* #408: not on the public pages, which keep to the brand and signing in. */}
      {!away && (
        <>
          {/* From laptops up: links to the page's sections (phones keep the bar to the brand and
          sign-in). Plain anchors: the address stays `/`, so the app's router is not involved. */}
          <nav
            aria-label={copy.landing.nav.label}
            // Centred on the header itself, whatever the widths of the brand and the buttons.
            className="absolute top-1/2 left-1/2 hidden -translate-x-1/2 -translate-y-1/2 items-center gap-1 lg:flex"
          >
            {SECTIONS.map((id) => (
              <a
                key={id}
                href={`#${id}`}
                aria-current={inView === id ? 'location' : undefined}
                className={cn(
                  'inline-flex min-h-11 items-center rounded-[15px] px-4 text-[0.9375rem] font-bold transition-colors duration-180 hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid',
                  night
                    ? 'text-paper hover:bg-white/10'
                    : inView === id
                      ? 'text-green-ink'
                      : 'text-ink-soft hover:text-ink',
                )}
              >
                {copy.landing.nav[id]}
              </a>
            ))}
          </nav>
        </>
      )}
      <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end-safe gap-2 md:gap-3.5">
        {toggle}
        {!actions ? null : auth ? (
          <>
            <AuthButton
              control={auth}
              mode="sign-in"
              variant="outline"
              className={
                night ? 'border-white/40 bg-transparent text-paper hover:bg-white/10' : undefined
              }
            >
              {copy.landing.signIn}
            </AuthButton>
            <AuthButton
              control={auth}
              mode="sign-up"
              className={cn('hidden md:inline-flex', night && 'bg-paper text-ink hover:bg-white')}
            >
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

/**
 * #563: whether the header is over the hero at night (the hero marks the root with
 * `data-hero-night` while it is, hero.tsx).
 */
function useHeroNight(): boolean {
  const [night, setNight] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setNight('heroNight' in root.dataset);
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-hero-night'] });
    return () => observer.disconnect();
  }, []);
  return night;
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
