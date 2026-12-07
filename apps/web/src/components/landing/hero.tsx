import { Fragment, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AuthButton, type AuthControl } from './auth-drawer.tsx';
import { HeroFilm } from './hero-film.tsx';

/**
 * The landing hero (the v3 design): the deputy's film playing in a loop in the middle, and under
 * it the promise and the two ways in, always shown. The hero's colours follow the film: each
 * chapter lights one of the colour fields (finds: blue, tailors: orange, applies: green), and at
 * night the whole hero turns ink, its words turning light with it. The page shell (App.tsx) makes
 * the hero fill the screen under the floating header; the film is sized from the screen's height
 * so the words still fit under it, and the hero grows rather than clips when text is enlarged.
 */
export function Hero({ auth }: { auth: AuthControl }) {
  const { landing } = copy;
  const [chapter, setChapter] = useState(1);
  /** The colour field lit for the film's chapter. */
  const lit: Lit = LIT[chapter - 1] ?? 'blue';
  const night = lit === 'night';
  /** The words under the film, measured: the film takes the height they leave (fonts differ). */
  const text = useRef<HTMLDivElement>(null);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const words = text.current;
    const hero = section.current;
    if (!words || !hero || typeof ResizeObserver === 'undefined') return;
    const measure = () => hero.style.setProperty('--hero-text', `${words.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(words);
    return () => observer.disconnect();
  }, []);
  return (
    <section
      ref={section}
      aria-labelledby="hero-title"
      className="relative isolate flex flex-col items-center justify-center gap-3 overflow-clip bg-[linear-gradient(145deg,var(--color-paper),var(--color-paper-deep))] px-[21px] pt-6 pb-6 lg:pt-8 sm:px-[34px] lg:min-h-[600px] lg:gap-4"
    >
      {/* Night (the film's last chapter): the whole hero turns ink, over the colour fields. */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-0 -z-[5] bg-ink transition-opacity duration-1000 motion-reduce:transition-none',
          lit === 'night' ? 'opacity-100' : 'opacity-0',
        )}
      >
        {/* Stars across the whole night sky, twinkling (still under reduced motion). */}
        {SKY.map(([x, y, size, delay]) => (
          <span
            key={`${x}-${y}`}
            className="absolute rounded-full bg-paper motion-safe:animate-[film-twinkle_2.6s_ease-in-out_infinite]"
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
      {/* The organic colour fields behind everything. While the film plays, the one for its
          chapter lights up (finds: blue, tailors: orange, applies: green) and the others fade
          back; at night the hero is ink. */}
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

      <HeroFilm className="w-full" onChapter={setChapter} />

      <div
        ref={text}
        className="relative z-10 mt-4 flex max-w-[760px] flex-col items-center text-center sm:mt-5"
      >
        <h1
          id="hero-title"
          className={cn(
            'font-display text-[clamp(2rem,8vw,2.5rem)] leading-[0.98] font-medium tracking-[-0.055em] text-balance transition-colors duration-1000 sm:text-[clamp(2.5rem,6vw,3.5rem)]',
            night ? 'text-paper' : 'text-ink',
          )}
        >
          {/* Each line stays whole; the space between them is where the title may break. */}
          {landing.titleLines.map((line, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed two-line title; lines may repeat in a translation.
            <Fragment key={index}>
              {index > 0 && ' '}
              <span className="inline-block">{line}</span>
            </Fragment>
          ))}
        </h1>
        <p
          className={cn(
            'mt-2 max-w-[60ch] text-[0.9375rem] leading-[1.4] tracking-[-0.02em] text-balance transition-colors duration-1000 sm:mt-3 sm:text-lg',
            night ? 'text-on-ink-muted' : 'text-muted-foreground',
          )}
        >
          <Highlighted text={landing.body} words={landing.bodyHighlight} />
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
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
      </div>
    </section>
  );
}

/** `text` with `words` set in a soft orange pill that pops up every 2.5 s (just the text, if they are not in it). */
function Highlighted({ text, words }: { text: string; words: string }) {
  const at = text.indexOf(words);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span className="inline-block rounded-full bg-orange-soft px-2 py-0.5 font-semibold whitespace-nowrap text-danger-ink motion-safe:animate-[hero-pop_2.5s_cubic-bezier(0.34,1.56,0.64,1)_0.8s_infinite_both]">
        {words}
      </span>
      {text.slice(at + words.length)}
    </>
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
