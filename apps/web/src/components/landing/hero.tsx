import { Fragment, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AuthButton, type AuthControl } from './auth-button.tsx';
import { HeroFilm } from './hero-film.tsx';

/**
 * The landing hero (#563, the split hero): what JobDeputy is on the left, the deputy's film playing
 * in a loop on the right (on phones the words come first, the film under them). The hero's colours
 * follow the film: each chapter lights one of the colour fields (finds: blue, tailors: orange,
 * applies: green), and at night the whole hero turns a deep navy, its words turning light with it. The
 * hero is as tall as its content (#563), with its two columns centred in the page, and starts at the
 * top of the page, under the floating header, which lets its colours show through until the page
 * scrolls.
 */
export function Hero({
  auth,
  nightStyle = 'mix',
}: {
  auth: AuthControl;
  /**
   * How the film's night chapter shows: `mix` (#778: the hero stays light under an evening blue,
   * with golden stars) or `black` (the earlier ink night, its words turning light).
   */
  nightStyle?: 'mix' | 'black';
}) {
  const { landing } = copy;
  const [chapter, setChapter] = useState(1);
  /** The colour field lit for the film's chapter. */
  const lit: Lit = LIT[chapter - 1] ?? 'blue';
  /** The whole hero turns ink only in the black style; the others keep it light. */
  const night = lit === 'night' && nightStyle === 'black';
  const dusk = lit === 'night' && nightStyle === 'mix';
  /** The words fade with the hero's colour, light at night. */
  const fade = 'transition-colors duration-1000 motion-reduce:transition-none';
  // Over dusk's evening blue the grey deepens, so it keeps its contrast.
  // Darker than muted by day: the words sit on the hero's colour fields.
  const muted = night ? 'text-on-ink-muted' : 'text-ink-soft';
  const section = useRef<HTMLElement>(null);
  const words = useRef<HTMLDivElement>(null);
  useNightHeader(section, night);
  useWordsEdge(section, words);
  return (
    <section
      ref={section}
      data-lit={night ? 'night' : lit === 'night' ? 'blue' : lit}
      data-night-style={nightStyle}
      aria-labelledby="hero-title"
      className="relative isolate flex flex-col items-center justify-center overflow-clip bg-[linear-gradient(145deg,var(--color-paper),var(--color-paper-deep))] -mt-(--hero-under-header) px-6 pt-[calc(var(--hero-under-header)+1.5rem)] pb-4 [--hero-under-header:calc(var(--header-offset,var(--header-height))+0.75rem)] lg:px-12 lg:pt-[calc(var(--hero-under-header)+4rem)] lg:pb-8"
    >
      {/* Dusk and stars: a gentle evening blue instead of ink, the words staying dark. */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-0 -z-[5] bg-linear-to-b from-blue-soft via-blue-soft/60 to-transparent transition-opacity duration-1000 motion-reduce:transition-none',
          dusk ? 'opacity-100' : 'opacity-0',
        )}
      />
      {/* Night (the film's fourth chapter): the whole hero turns a deep navy, over the colour fields. */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-0 -z-[5] bg-night transition-opacity duration-1000 motion-reduce:transition-none',
          night ? 'opacity-100' : 'opacity-0',
        )}
      >
        {/* Stars, twinkling (still under reduced motion), kept off the words: under them on
            phones and tablets, right of them from laptops up (--words-bottom and --words-right,
            where the words end, are measured below). */}
        <div className="absolute inset-0 [mask-image:linear-gradient(to_bottom,transparent_0_var(--words-bottom,60%),black_calc(var(--words-bottom,60%)+2rem))] lg:[mask-image:linear-gradient(to_right,transparent_0_var(--words-right,50%),black_calc(var(--words-right,50%)+2rem))]">
          {SKY.map(([x, y, size, delay]) => (
            <span
              key={`${x}-${y}`}
              className="absolute rounded-full bg-paper sm:motion-safe:animate-[film-twinkle_2.6s_ease-in-out_infinite]"
              style={{
                left: `${x}%`,
                top: `${y}%`,
                width: `${size * 2}px`,
                height: `${size * 2}px`,
                animationDelay: `-${delay}s`,
              }}
            />
          ))}
        </div>
      </div>
      {/* The organic colour fields behind everything. While the film plays, the one for its
          chapter lights up (finds: blue, tailors: orange, applies: green) and the others fade
          back; at night the hero is ink. Placed in the frame the hero had before #563 (from under
          the header, at least 600px tall on laptops), so they sit where they used to. */}
      <div className="pointer-events-none absolute inset-x-0 top-(--hero-under-header) bottom-0 -z-10 lg:min-h-[600px]">
        <div
          aria-hidden="true"
          className={cn(
            FIELD,
            'top-[-20%] right-[-40%] aspect-[1.28] w-[110vw] -rotate-11 rounded-[48%_52%_59%_41%/43%_38%_62%_57%] bg-orange-soft sm:right-[-6%] sm:w-[min(42vw,610px)]',
            fieldLook(lit, 'orange'),
          )}
        />
        <div
          aria-hidden="true"
          className={cn(
            FIELD,
            'bottom-[-30%] left-[-50%] aspect-[1.42] w-[130vw] rotate-8 rounded-[48%_52%_41%_59%/60%_38%_62%_40%] bg-blue-soft sm:left-[-12%] sm:w-[min(52vw,760px)]',
            // Blue stays light: the chapter labels sit over it, and deeper blue fails their contrast.
            fieldLook(lit, 'blue', 'opacity-70', 'opacity-25'),
          )}
        />
        <div
          aria-hidden="true"
          className={cn(
            FIELD,
            'right-[-5%] bottom-[-5%] aspect-square w-[60vw] -rotate-8 rounded-[51%_49%_58%_42%/44%_59%_41%_56%] bg-green-soft sm:right-[10%] sm:bottom-[2%] sm:w-[min(23vw,340px)]',
            fieldLook(lit, 'green'),
          )}
        />
      </div>

      {/* Centred: two equal columns from laptops up, the film beside the words and centred on
          them; on smaller screens the words first, the film under them. */}
      <div className="relative z-10 mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] items-center gap-8 lg:grid-cols-2 lg:gap-16">
        <div ref={words} className="flex flex-col gap-6">
          <p
            className={cn(
              'inline-flex w-fit items-center gap-2 rounded-full border px-3 py-1 text-sm font-semibold',
              fade,
              night ? 'border-white/25 text-paper' : 'border-ink/10 bg-paper/80 text-ink',
            )}
          >
            <span
              aria-hidden="true"
              className="size-2 rounded-full bg-green motion-safe:animate-pulse"
            />
            {landing.label}
          </p>
          <h1
            id="hero-title"
            className={cn(
              'font-display text-[clamp(2.25rem,6vw,3.5rem)] leading-[1.05] font-medium tracking-[-0.05em]',
              fade,
              night ? 'text-paper' : 'text-ink',
            )}
          >
            {/* Each line its own box, balanced so no word is left alone on a line; the last is
                in the brand colours. */}
            {landing.titleLines.map((line, index) => {
              const last = index === landing.titleLines.length - 1;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed title; lines may repeat in a translation.
                <Fragment key={index}>
                  {index > 0 && ' '}
                  <span className="inline-block text-balance">
                    {last ? (
                      // The brand colours run through the words (finds blue, tailors orange, applies
                      // green), line by line if the line wraps.
                      <span
                        className={cn(
                          'box-decoration-clone bg-linear-to-r bg-clip-text text-transparent',
                          // By night lighter stops, so every letter stays clear on the navy.
                          night
                            ? 'from-headline-night-from via-headline-night-via to-headline-night-to'
                            : 'from-blue via-orange to-green-ink',
                        )}
                      >
                        {line}
                      </span>
                    ) : (
                      line
                    )}
                  </span>
                </Fragment>
              );
            })}
          </h1>
          <p className={cn('-mt-1 max-w-[46ch] text-lg leading-relaxed sm:text-xl', fade, muted)}>
            {landing.subtitle}
          </p>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-3">
              <AuthButton
                control={auth}
                mode="sign-up"
                size="lg"
                className={night ? 'bg-paper text-ink hover:bg-white' : undefined}
              >
                {landing.getStarted}
              </AuthButton>
              <AuthButton
                control={auth}
                mode="sign-in"
                size="lg"
                variant="outline"
                className={
                  night ? 'border-white/40 bg-transparent text-paper hover:bg-white/10' : undefined
                }
              >
                {landing.signIn}
              </AuthButton>
            </div>
            <p className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-sm', fade, muted)}>
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 font-semibold',
                  night ? 'text-paper' : 'text-ink',
                )}
              >
                <svg
                  viewBox="0 0 24 24"
                  className="size-4 shrink-0 text-green"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" />
                  <path d="M9 12l2 2 4-4" />
                </svg>
                {landing.youApprove}
              </span>
            </p>
          </div>
        </div>
        <HeroFilm className="w-full" onChapter={setChapter} inkNight={nightStyle === 'black'} />
      </div>
    </section>
  );
}

type Lit = 'blue' | 'orange' | 'green' | 'night';

/** Which colour field each chapter lights: finds, tailors, applies, works 24/7 (night), good morning (the sunrise). */
const LIT: readonly Lit[] = ['blue', 'orange', 'green', 'night', 'orange'];

const FIELD =
  'absolute -z-10 blur-[1px] transition-[opacity,scale] duration-1000 motion-reduce:transition-none';

/** A field's look: lit (`full`, and a little larger), or dimmed while another is lit. */
function fieldLook(lit: Lit, colour: Lit, full = 'opacity-100', dim = 'opacity-45'): string {
  if (lit === colour) return `${full} scale-110`;
  return lit === 'night' ? 'opacity-20' : dim;
}

/** The night sky's stars: left and top (% of the hero), radius (px), twinkle offset (s). */
const SKY: readonly (readonly [number, number, number, number])[] = [
  [9.0, 52.3, 1.5, 1.5],
  [89.3, 22.8, 1, 1.1],
  [8.7, 11.3, 2, 0.2],
  [56.3, 90.2, 1, 1.5],
  [40.1, 92.8, 1, 1.4],
  [14.8, 41.6, 1, 1.5],
  [70.4, 54.9, 1, 1.3],
  [90.7, 36.3, 1, 2.1],
  [52.4, 83.5, 1.5, 1.6],
  [9.0, 50.1, 1, 2.0],
  [16.6, 48.0, 1, 2.5],
  [9.5, 54.3, 1.5, 0.9],
  [35.6, 48.7, 1, 2.2],
  [92.7, 46.6, 1, 0.2],
  [69.3, 62.5, 2, 0.7],
  [7.7, 73.7, 1, 1.9],
  [18.0, 40.0, 1.5, 2.3],
  [80.7, 82.5, 1.5, 1.8],
  [96.7, 65.8, 2, 2.5],
  [16.5, 19.2, 1, 1.7],
  [3.2, 79.5, 1, 0.7],
  [2.4, 41.5, 1.5, 1.6],
  [32.6, 14.5, 1, 1.2],
  [85.6, 90.6, 2, 1.0],
  [20.3, 93.6, 2, 0.4],
  [34.6, 7.8, 1, 1.5],
  [53.5, 90.3, 1, 0.2],
  [22.0, 37.6, 1.5, 2.5],
  [48.9, 93.0, 2, 1.3],
  [10.2, 12.4, 1.5, 1.9],
  [21.7, 90.6, 1.5, 0.4],
  [54.1, 5.5, 1.5, 2.5],
  [84.9, 67.1, 1.5, 1.3],
  [89.2, 35.7, 1, 1.4],
  [76.8, 33.3, 1, 1.6],
  [77.7, 72.8, 1, 2.1],
  [80.6, 71.1, 1, 0.5],
  [49.3, 70.3, 1.5, 1.2],
  [20.6, 58.7, 1.5, 1.2],
  [92.0, 93.9, 1.5, 0.2],
  [11.8, 46.2, 1.5, 0.5],
  [61.9, 85.8, 2, 2.4],
  [35.0, 62.2, 1, 2.4],
  [77.1, 72.0, 2, 2.3],
];

/**
 * #563: while the hero is at night and the floating header is over it, the header turns to dark
 * glass with light words (site-header.tsx reads `data-hero-night` on the root).
 */
function useNightHeader(section: React.RefObject<HTMLElement | null>, night: boolean) {
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const hero = section.current?.getBoundingClientRect();
      const header = document.querySelector('header')?.getBoundingClientRect();
      const over = Boolean(hero && header && header.bottom > hero.top && header.top < hero.bottom);
      if (night && over) root.dataset.heroNight = '';
      else delete root.dataset.heroNight;
    };
    update();
    addEventListener('scroll', update, { passive: true });
    return () => {
      removeEventListener('scroll', update);
      delete root.dataset.heroNight;
    };
  }, [section, night]);
}

/**
 * #563: where the words end within the hero, for the night's stars to keep off them: their bottom
 * (`--words-bottom`, when the film is under them) and their right edge (`--words-right`, beside it).
 */
function useWordsEdge(
  section: React.RefObject<HTMLElement | null>,
  words: React.RefObject<HTMLDivElement | null>,
) {
  useEffect(() => {
    const hero = section.current;
    const column = words.current;
    if (!hero || !column || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const outer = hero.getBoundingClientRect();
      const inner = column.getBoundingClientRect();
      hero.style.setProperty('--words-bottom', `${Math.round(inner.bottom - outer.top)}px`);
      hero.style.setProperty('--words-right', `${Math.round(inner.right - outer.left)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(hero);
    observer.observe(column);
    return () => observer.disconnect();
  }, [section, words]);
}
