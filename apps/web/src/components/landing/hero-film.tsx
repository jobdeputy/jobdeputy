import { fill } from '@jobdeputy/shared/text';
import { type CSSProperties, Fragment, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

/** How long each chapter plays, in seconds (finds, tailors, applies, keeps going). */
const CHAPTER_SECONDS = [5.2, 5.3, 5.3, 4, 4] as const;
const CHAPTERS = CHAPTER_SECONDS.length;
/** The night chapter (works 24/7), when the hero turns ink. */
export const NIGHT = 4;
/** #563: the chapter buttons' second row starts here (Works 24/7, Good morning). */
const ROW_BREAK = 3;
/** The good-morning chapter, when the sun rises. */
const MORNING = 5;
/** How far the rising sun drifts left on its way up. */
const SUN_DRIFT = 10;
/**
 * #563: where the risen sun sits in the film (0 to 640 across, 0 to 360 down): below and right of the mug
 * the panda raises, where it rose on the full-width film. Fixed, so the tabs wrapping in the hero's
 * column can't move it.
 */
const SUN_X = 562;
const SUN_Y = 286;

/**
 * The landing hero's film (the v3 design): the deputy finds roles, tailors a résumé, applies once
 * you approve, and keeps searching at night. One SVG, posed and animated by `styles/hero-film.css`;
 * this component only keeps time. It plays its four chapters in a loop (no pause control), and
 * tells the hero each chapter so its colours can follow; the chapter buttons under it jump to a
 * chapter. Its left and right edges fade, so cards slide in and out softly. Under reduced motion
 * it does not play: each chapter is a still picture the buttons step through.
 */
export function HeroFilm({
  className,
  onChapter,
  inkNight = true,
  hold,
  speech,
  status,
}: {
  className?: string;
  /** Told each chapter (1 to 4) as it starts, so the hero can colour itself to match. */
  onChapter?: (chapter: number) => void;
  /** Whether the hero turns ink at night (the chapter buttons turn light with it). */
  inkNight?: boolean;
  /**
   * Inside the app: the one chapter to show, held (no story bar, no moving on), so the panda acts
   * out what the deputy is really doing. With it, `speech` and `status` replace that chapter's words.
   */
  hold?: number | undefined;
  speech?: string | undefined;
  status?: string | undefined;
}) {
  const { film } = copy.landing;
  const reduced = useReducedMotion();
  const [playingChapter, setChapter] = useState(1);
  const chapter = hold ?? playingChapter;
  const playing = !reduced;
  const score = useCount(chapter === 2 && playing, 62, 97, 2800, 2200);
  const told = useRef(onChapter);
  told.current = onChapter;

  useEffect(() => {
    told.current?.(chapter);
  }, [chapter]);

  // Moves on when the chapter's time is up; after the last chapter, starts over.
  useEffect(() => {
    if (reduced || hold !== undefined) return;
    const timer = window.setTimeout(
      () => setChapter((chapter % CHAPTERS) + 1),
      seconds(chapter) * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [reduced, chapter, hold]);

  return (
    <figure className={cn('relative m-0 flex flex-col items-center', className)}>
      <div className="aspect-video w-[min(100%,1240px,calc((100dvh-var(--header-offset,var(--header-height))-var(--hero-text,10rem)-9.75rem)*16/9))] min-w-[min(100%,320px)]">
        <svg
          viewBox="0 0 640 360"
          role="img"
          aria-label={film.label}
          className="hero-film block size-full"
          data-ch={chapter}
          data-paused={playing ? undefined : ''}
        >
          <Defs />
          {/* No backdrop of its own by day: the film plays on the hero's own colours, and its edges
              sit on the hero's colour, so it reads as part of the hero rather than a box in it. */}
          <Night />
          {/* Remounted per chapter, so its keyframes start over. */}
          <g key={chapter}>
            {chapter === 1 && <Finds />}
            {chapter === 2 && <Tailors score={score} />}
            {chapter === 3 && <Applies />}
            {chapter === 4 && <KeepsGoing />}
            {chapter === MORNING && <Morning />}
          </g>
          <FilmPanda />
          {film.chapters.map((item, index) => {
            const held = hold === index + 1;
            return (
              <g key={item.name} className={`chap c${index + 1}`}>
                <Speech text={held && speech ? speech : item.speech} dark={index === NIGHT - 1} />
                <Status text={held && status ? status : item.status} dark={index === NIGHT - 1} />
              </g>
            );
          })}
        </svg>
      </div>
      {/* The chapters, as a story bar: the current one is ink and semibold, with a green bar
          under it filling over its time (empty under reduced motion, where the film holds).
          Choosing one shows that chapter, and the film plays on from there. */}
      {hold === undefined && (
        <ol
          aria-label={film.chaptersLabel}
          // #563: two centred rows, never scrolled: the day's work (finds, tailors, applies) above,
          // the night and the morning below.
          className="mt-1 flex max-w-full flex-wrap justify-center gap-x-3 gap-y-1 sm:gap-x-6"
        >
          {film.chapters.map((item, index) => {
            const current = chapter === index + 1;
            const night = inkNight && chapter === NIGHT;
            return (
              <Fragment key={item.name}>
                {/* The break between the two rows (no list item of its own to a screen reader). */}
                {index === ROW_BREAK && <li aria-hidden="true" className="basis-full" />}
                <li>
                  <button
                    type="button"
                    aria-current={current ? 'step' : undefined}
                    onClick={() => setChapter(index + 1)}
                    className={cn(
                      'grid min-h-10 content-center gap-1.5 rounded-md text-[0.8125rem] whitespace-nowrap transition-colors sm:text-[0.9375rem] duration-500 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid',
                      current ? 'font-semibold' : 'font-medium',
                      night
                        ? current
                          ? 'text-paper'
                          : 'text-on-ink-muted'
                        : current
                          ? 'text-ink'
                          : // Darker than muted: the labels sit on the hero's colour fields.
                            'text-ink-soft',
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <ChapterIcon index={index} />
                      {item.name}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'h-0.5 overflow-hidden rounded-full',
                        // #563: only the chapter playing has its track; the others are plain words.
                        !current && 'invisible',
                        night ? 'bg-white/15' : 'bg-line',
                      )}
                    >
                      {current && playing ? (
                        <span
                          key={chapter}
                          className="block h-full origin-left animate-[film-progress_linear_forwards] bg-green"
                          style={{ animationDuration: `${seconds(chapter)}s` }}
                        />
                      ) : null}
                    </span>
                  </button>
                </li>
              </Fragment>
            );
          })}
        </ol>
      )}
    </figure>
  );
}

/** A small line icon for each chapter: search, pencil, bolt, moon, sun (16px, the text's colour). */
function ChapterIcon({ index }: { index: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      // #563: off on the narrowest phones (under 360 px), so the day's three steps fit one row.
      className="size-4 shrink-0 max-[22.5rem]:hidden"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {index === 0 && (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path d="m20 20-4.2-4.2" />
        </>
      )}
      {index === 1 && <path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4" />}
      {index === 2 && <path d="M13 3 5 13.5h6L10 21l8-10.5h-6L13 3z" />}
      {index === 3 && <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />}
      {index === 4 && (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </>
      )}
    </svg>
  );
}

/** A chapter's length in seconds (1-based). */
function seconds(chapter: number): number {
  return CHAPTER_SECONDS[chapter - 1] ?? CHAPTER_SECONDS[0];
}

/** Counts from `from` to `to` (eased) after `delay` ms over `span` ms while `on`; else `from`. */
function useCount(on: boolean, from: number, to: number, delay: number, span: number): number {
  const [value, setValue] = useState(from);
  useEffect(() => {
    setValue(from);
    if (!on) return;
    const start = performance.now() + delay;
    let frame = 0;
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - start) / span));
      setValue(Math.round(from + (to - from) * (1 - (1 - k) ** 3)));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [on, from, to, delay, span]);
  return value;
}

function Defs() {
  return (
    <defs data-keep-day="">
      {/* The morning sun: a hot white core through yellow to the glow's soft edge. */}
      <radialGradient id="film-sun-core" cx="0.42" cy="0.4" r="0.6">
        <stop offset="0" stopColor="var(--color-white)" />
        <stop offset="0.35" stopColor="var(--color-sun-soft)" />
        <stop offset="1" stopColor="var(--color-sun)" />
      </radialGradient>
      <radialGradient id="film-sun-glow">
        <stop offset="0.4" stopColor="var(--color-sun)" stopOpacity="0.5" />
        <stop offset="1" stopColor="var(--color-sun-soft)" stopOpacity="0" />
      </radialGradient>
      <filter id="film-blur" x="-60%" y="-60%" width="220%" height="220%">
        <feGaussianBlur stdDeviation="26" />
      </filter>
      <filter id="film-shadow" x="-30%" y="-30%" width="160%" height="190%">
        <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#1b1a18" floodOpacity="0.1" />
      </filter>
      <clipPath id="film-eye-l">
        <ellipse cx="167" cy="162" rx="13.6" ry="14.4" />
      </clipPath>
      <clipPath id="film-eye-r">
        <ellipse cx="253" cy="162" rx="13.6" ry="14.4" />
      </clipPath>
      <mask id="film-moon">
        <rect width="640" height="360" fill="#fff" />
        <circle cx="530" cy="85" r="20" fill="#000" />
      </mask>
      <radialGradient id="film-felt" cx="0.38" cy="0.3" r="0.62">
        <stop offset="0" stopColor="#2d2b27" />
        <stop offset="0.55" stopColor="#2d2b27" stopOpacity="0.45" />
        <stop offset="1" stopColor="#2d2b27" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

const STARS = [
  [50, 60],
  [110, 26],
  [190, 84],
  [560, 190],
  [600, 30],
  [420, 26],
  [80, 170],
  [340, 70],
  [470, 140],
] as const;

function Night() {
  return (
    <g className="night">
      <g>
        {STARS.map(([x, y]) => (
          <circle key={`${x}-${y}`} className="star fill-paper" cx={x} cy={y} r="1.8" />
        ))}
      </g>
      {/* #563: in the open sky to the right, clear of his speech bubble and his status pill. */}
      <circle cx="520" cy="92" r="22" mask="url(#film-moon)" className="fill-paper" />
    </g>
  );
}

/** His speech bubble, centred at the top (its width follows the text). */
function Speech({ text, dark }: { text: string; dark: boolean }) {
  const width = text.length * 7.4 + 36;
  return (
    <g filter="url(#film-shadow)">
      <rect
        x={320 - width / 2}
        y="12"
        width={width}
        height="34"
        rx="17"
        className={dark ? 'fill-ink-soft stroke-white/12' : 'fill-white stroke-line'}
      />
      <text
        x="320"
        y="34"
        textAnchor="middle"
        className={cn('font-display text-[14.5px] italic', dark ? 'fill-white' : 'fill-ink')}
      >
        {text}
      </text>
    </g>
  );
}

/** His status pill, top right. */
function Status({ text, dark }: { text: string; dark: boolean }) {
  const width = text.length * 6.6 + 34;
  const x = 620 - width;
  return (
    <g>
      <rect
        x={x}
        y="14"
        width={width}
        height="28"
        rx="14"
        className={dark ? 'fill-paper' : 'fill-ink'}
      />
      <circle cx={x + 14} cy="28" r="4" className="fill-green" />
      <text
        x={x + 25}
        y="32.5"
        className={cn('font-text text-[11.5px] font-bold', dark ? 'fill-ink' : 'fill-white')}
      >
        {text}
      </text>
    </g>
  );
}

/** Which of the four job cards fit (the rest are skipped), in the order they are checked. */
const KEEPS = [true, false, true, true] as const;

/** The fit of each overnight match, beside its title (copy.landing.film.keepsGoing.jobs). */
const FITS = [94, 89, 78] as const;

/** 1 · Finds jobs: four job cards are stamped FITS or SKIP and swiped away; fits fly to the tray. */
function Finds() {
  const { finds } = copy.landing.film;
  return (
    <g>
      {finds.cards.map((card, index) => {
        const keep = KEEPS[index] ?? false;
        return (
          <g key={card.title} transform={`translate(40 ${104 + index * 50})`}>
            <g
              className="sw"
              style={
                {
                  '--in': `${index * 0.15}s`,
                  '--t': `${0.7 + index * 0.65}s`,
                  '--fy': `${-24 - index * 50}px`,
                } as CSSProperties
              }
            >
              <g className={keep ? 'go keep' : 'go skip'}>
                <g filter="url(#film-shadow)">
                  <rect width="168" height="42" rx="11" className="fill-white stroke-line" />
                </g>
                <circle
                  cx="16"
                  cy="21"
                  r="6"
                  className={keep ? 'fill-green-soft' : 'fill-paper-deep'}
                />
                <text x="30" y="18" className="fill-ink font-text text-[10.5px] font-bold">
                  {card.title}
                </text>
                <text x="30" y="32" className="fill-muted-foreground font-text text-[9px]">
                  {card.where}
                </text>
                <g className="stamp">
                  <rect
                    x="112"
                    y="11"
                    width="48"
                    height="20"
                    rx="6"
                    strokeWidth="2"
                    className={
                      keep ? 'fill-green-soft stroke-green' : 'fill-orange-soft stroke-orange'
                    }
                  />
                  <text
                    x="136"
                    y="25"
                    textAnchor="middle"
                    className={cn(
                      'font-text text-[9.5px] font-extrabold',
                      keep ? 'fill-green-ink' : 'fill-danger-ink',
                    )}
                  >
                    {keep ? finds.fits : finds.skip}
                  </text>
                </g>
              </g>
            </g>
          </g>
        );
      })}
      <g className="tray">
        <g filter="url(#film-shadow)">
          <rect
            x="482"
            y="76"
            width="134"
            height="72"
            rx="15"
            className="fill-white stroke-green/50"
          />
        </g>
        <text
          x="498"
          y="99"
          letterSpacing="1"
          className="fill-green-ink font-text text-[9.5px] font-[750]"
        >
          {finds.trayLabel}
        </text>
        <text x="498" y="124" className="fill-ink font-display text-[19px]">
          {finds.tray}
        </text>
        {[1, 2, 3].map((n) => (
          <g key={n}>
            <circle cx={491 + n * 12} cy="137" r="4" className="fill-paper-deep" />
            <circle cx={491 + n * 12} cy="137" r="4" className={`tc tc${n} fill-green`} />
          </g>
        ))}
      </g>
    </g>
  );
}

/** The tape measure's ticks: one every 10 units, every fifth one longer. */
const TICKS = Array.from({ length: 19 }, (_, index) => index);

const SPARKS = [
  [-50, -40],
  [50, -36],
  [0, -58],
  [46, 30],
] as const;

/** 2 · Tailors résumé: a tape measures it, scissors trim a line, keywords pop in, the score fills. */
function Tailors({ score }: { score: number }) {
  const { tailors } = copy.landing.film;
  const [k1, k2, k3] = tailors.keywords;
  return (
    <g>
      {/* The résumé, its tape and the scissors, moved left so they clear the panda's bamboo. */}
      <g transform="translate(-30 0)">
        <g transform="rotate(-3 120 190)">
          <g filter="url(#film-shadow)">
            <rect
              x="36"
              y="70"
              width="176"
              height="232"
              rx="16"
              className="fill-white stroke-line"
            />
          </g>
          <text x="54" y="98" className="fill-ink font-text text-[11.5px] font-[750]">
            {tailors.resume}
          </text>
          <path
            d="M54 120H190"
            className="stroke-ink-soft"
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          <path
            d="M54 140H180M54 157H188M54 174H164"
            className="stroke-quiet"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeOpacity="0.6"
          />
          <g className="trim">
            <path
              d="M54 191H200"
              className="stroke-orange"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeOpacity="0.7"
            />
          </g>
          <Keyword className="k1" x={54} y={214} width={66} text={k1} />
          <Keyword className="k2" x={126} y={214} width={70} text={k2} />
          <Keyword className="k3" x={54} y={242} width={96} text={k3} />
        </g>
        <g className="tape">
          <rect
            x="30"
            y="56"
            width="192"
            height="14"
            rx="3"
            strokeWidth="1.5"
            className="fill-orange-soft stroke-orange"
          />
          {TICKS.map((index) => (
            <path
              key={index}
              d={`M${36 + index * 10} 56v${index % 5 ? 5 : 8}`}
              className="stroke-danger-ink"
              strokeWidth="1.2"
            />
          ))}
        </g>
        <g transform="translate(212 92)">
          <g className="scis">
            <g className="blade">
              <path
                d="M0 0L-26 -6"
                className="stroke-ink-soft"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <circle cx="6" cy="2" r="6" fill="none" className="stroke-orange" strokeWidth="3.5" />
            </g>
            <path
              d="M0 0L-26 6"
              className="stroke-ink-soft"
              strokeWidth="4"
              strokeLinecap="round"
            />
            <circle cx="6" cy="10" r="6" fill="none" className="stroke-orange" strokeWidth="3.5" />
          </g>
        </g>
      </g>
      <g transform="translate(548 170)">
        <circle r="44" className="fill-white" filter="url(#film-shadow)" />
        <circle r="38" fill="none" className="stroke-paper-deep" strokeWidth="8" />
        <circle
          className="ring stroke-green"
          r="42"
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          transform="rotate(-90) scale(.905)"
        />
        <text y="7" textAnchor="middle" className="fill-ink font-display text-[21px]">
          {score}%
        </text>
        <text
          y="66"
          textAnchor="middle"
          letterSpacing="1"
          className="fill-muted-foreground font-text text-[10px] font-[750]"
        >
          {tailors.match}
        </text>
        <g className="spark">
          {SPARKS.map(([x, y]) => (
            <path
              key={`${x}-${y}`}
              d={`M${x} ${y - 6}V${y + 6}M${x - 6} ${y}H${x + 6}`}
              className="stroke-orange"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          ))}
        </g>
      </g>
    </g>
  );
}

/** A keyword the tailoring adds to the résumé, popping in. */
function Keyword(props: { className: string; x: number; y: number; width: number; text: string }) {
  return (
    <g className={cn('chip', props.className)}>
      <rect
        x={props.x}
        y={props.y}
        width={props.width}
        height="22"
        rx="11"
        className="fill-green-soft"
      />
      <text
        x={props.x + 9}
        y={props.y + 15}
        className="fill-green-ink font-text text-[10px] font-bold"
      >
        {props.text}
      </text>
    </g>
  );
}

const BURST = [
  [-40, -30, 'fill-green'],
  [38, -36, 'fill-orange'],
  [-34, 40, 'fill-blue'],
  [44, 30, 'fill-green'],
  [0, -52, 'fill-orange'],
] as const;

/** 3 · Quick apply: you click Approve, the application folds into a plane and lands at the company. */
function Applies() {
  const { applies } = copy.landing.film;
  return (
    <g>
      <path
        className="trail stroke-blue"
        d="M300 225 C 250 120, 160 70, 92 150"
        fill="none"
        strokeWidth="2.5"
      />
      <g filter="url(#film-shadow)">
        <rect x="40" y="110" width="104" height="132" rx="20" className="fill-white stroke-line" />
      </g>
      <path d="M58 130h68v-8l-34-14-34 14z" className="fill-paper-deep" />
      <text
        x="92"
        y="152"
        textAnchor="middle"
        letterSpacing="1"
        className="fill-muted-foreground font-text text-[9.5px] font-[750]"
      >
        {applies.site}
      </text>
      <g className="pcheck">
        <circle cx="92" cy="192" r="25" className="fill-green" />
        <path
          d="M81 192L89 200L104 184"
          className="stroke-white"
          strokeWidth="5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g className="burst">
        {BURST.map(([dx, dy, fill]) => (
          <circle
            key={`${dx}-${dy}`}
            cx="92"
            cy="192"
            r="4.5"
            className={fill}
            style={{ '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties}
          />
        ))}
      </g>
      <g className="sheet">
        <g filter="url(#film-shadow)">
          <rect
            x="496"
            y="120"
            width="120"
            height="132"
            rx="12"
            className="fill-white stroke-line"
          />
        </g>
        <text x="512" y="144" className="fill-ink font-text text-[10.5px] font-[750]">
          {applies.application}
        </text>
        <path
          d="M512 162H598M512 178H582M512 194H592"
          className="stroke-quiet"
          strokeWidth="4"
          strokeLinecap="round"
          strokeOpacity="0.55"
        />
      </g>
      <g className="plane">
        <path
          d="M-22 -10L22 0L-22 10L-14 0Z"
          className="fill-white stroke-blue"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M-14 0L22 0" className="stroke-blue" strokeWidth="1.5" />
      </g>
      <g className="btn">
        <g filter="url(#film-shadow)">
          <rect x="474" y="268" width="146" height="38" rx="19" className="fill-ink" />
        </g>
        <text
          className="todo fill-white font-text text-[12.5px] font-bold"
          x="547"
          y="292"
          textAnchor="middle"
        >
          {applies.approve}
        </text>
        <text
          className="done fill-green-soft font-text text-[12.5px] font-bold"
          x="547"
          y="292"
          textAnchor="middle"
        >
          {applies.approved}
        </text>
      </g>
      <g className="cursor">
        <path
          d="M560 294 l0 20 l5.5 -5.5 l4.5 10 l4.5 -2 l-4.5 -10 l8 0 z"
          className="fill-white stroke-ink"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}

const DROPS = ['fill-green-soft', 'fill-blue-soft', 'fill-orange-soft'] as const;

/** 4 · Works 24/7: through the night (the hero is ink), new matches drop in and z's rise. */
function KeepsGoing() {
  return (
    <g>
      {DROPS.map((dot, index) => (
        <g key={dot} transform={`translate(${18 + index * 6} ${128 + index * 44})`}>
          <g className={`drop d${index + 1}`}>
            <MatchCard index={index} />
          </g>
        </g>
      ))}
      <text className="z fill-paper font-display text-[17px] font-bold" x="430" y="96">
        z
      </text>
      <text className="z z2 fill-paper font-display text-[13px] font-bold" x="430" y="96">
        z
      </text>
      <text className="z z3 fill-paper font-display text-[10px] font-bold" x="430" y="96">
        z
      </text>
    </g>
  );
}

/** A match found overnight: its title and its fit, green when it is a strong fit (above 85%). */
function MatchCard({ index }: { index: number }) {
  const { keepsGoing } = copy.landing.film;
  const title = keepsGoing.jobs[index];
  const fit = FITS[index] ?? 0;
  if (!title) return null;
  const strong = fit > 85;
  return (
    <g>
      <rect width="160" height="38" rx="10" className="fill-white stroke-line" />
      <circle cx="16" cy="19" r="6" className={DROPS[index]} />
      <text x="30" y="23.5" className="fill-ink font-text text-[10.5px] font-bold">
        {title}
      </text>
      <rect
        x="108"
        y="9"
        width="46"
        height="20"
        rx="10"
        className={strong ? 'fill-green-soft' : 'fill-paper-deep'}
      />
      <text
        x="131"
        y="22.5"
        textAnchor="middle"
        className={cn(
          'font-text text-[9.5px] font-extrabold',
          strong ? 'fill-green-ink' : 'fill-muted-foreground',
        )}
      >
        {fill(keepsGoing.fit, { percent: String(fit) })}
      </text>
    </g>
  );
}

/** The sun's rays, every 30°, long and short in turn. */
const SUN_RAYS = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];

/** 5 · Good morning: the moon is gone, the sun comes up, and the night's matches are ready. */
function Morning() {
  const { keepsGoing } = copy.landing.film;
  return (
    <g>
      {/* The sun rises from below the frame in one smooth movement to its spot just below the mug,
          a touch to the left (drawn at 556,236, shown at 75%). */}
      <g data-keep-day="" className="sun" style={{ '--sun-dx': `${SUN_DRIFT}px` } as CSSProperties}>
        <g transform={`translate(${SUN_X - SUN_DRIFT} ${SUN_Y}) scale(0.75) translate(-556 -236)`}>
          {/* A warm yellow glow, slow-turning rays, and a glowing core. */}
          <circle cx="556" cy="236" r="66" fill="url(#film-sun-glow)" className="sun-glow" />
          <g className="sun-rays">
            {SUN_RAYS.map((angle, index) => (
              <line
                key={angle}
                x1="556"
                y1={index % 2 ? 196 : 192}
                x2="556"
                y2={index % 2 ? 184 : 174}
                transform={`rotate(${angle} 556 236)`}
                className="stroke-sun"
                strokeWidth="4.5"
                strokeLinecap="round"
              />
            ))}
          </g>
          <circle cx="556" cy="236" r="28" fill="url(#film-sun-core)" />
        </g>
      </g>
      <g className="ready">
        {DROPS.map((dot, index) => (
          <g key={dot} transform={`translate(${18 + index * 6} ${128 + index * 44})`}>
            <MatchCard index={index} />
          </g>
        ))}
      </g>
      <g className="morning">
        <g filter="url(#film-shadow)">
          <rect
            x="430"
            y="96"
            width="190"
            height="70"
            rx="16"
            className="fill-paper stroke-green/50"
          />
        </g>
        <text
          x="448"
          y="120"
          letterSpacing="1"
          className="fill-green-ink font-text text-[9.5px] font-[750]"
        >
          {keepsGoing.label}
        </text>
        <text x="448" y="148" className="fill-ink font-display text-[19px]">
          {keepsGoing.matches}
        </text>
      </g>
    </g>
  );
}

/** The bamboo he leans on (panda.tsx's, smaller). */
function Bamboo() {
  return (
    <g transform="translate(-69 0) rotate(13 117 386) translate(117 386) scale(.72) translate(-117 -386)">
      <path d="M122 220L117 386" className="stroke-green" strokeWidth="12" strokeLinecap="round" />
      <path
        d="M113.73 262H127.73M112.47 304H126.47M111.14 348H125.14"
        className="stroke-green-ink"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M121.46 238C100.46 216 78.46 222 82.46 242C96.46 248 110.46 246 121.46 238Z"
        className="fill-green"
      />
      <path
        d="M120.46 252C98.46 252 86.46 268 94.46 280C108.46 278 118.46 266 120.46 252Z"
        className="fill-green-soft"
      />
      <circle cx="122" cy="220" r="9" className="fill-green-soft" />
      <circle cx="122" cy="220" r="3.6" className="fill-green" />
    </g>
  );
}

function Eye({ cx, clip }: { cx: number; clip: string }) {
  return (
    <g className="p-eye">
      <ellipse cx={cx} cy="162" rx="13.6" ry="14.4" className="fill-paper" />
      <g clipPath={`url(#${clip})`}>
        <ellipse cx={cx} cy="141.12" rx="21.76" ry="9.5" className="fill-paper-deep" />
        <g className="pupil">
          <circle cx={cx} cy="162" r="7.2" className="fill-ink" />
          <circle cx={cx - 2.7} cy="158.9" r="3.1" className="fill-paper" />
          <circle cx={cx + 3.4} cy="165.6" r="1.3" className="fill-paper" />
        </g>
        <ellipse cx={cx} cy="179.6" rx="17.5" ry="8.8" className="fill-ink" />
      </g>
    </g>
  );
}

/** The props in his paw, one per chapter (the brand panda's). */
function Props() {
  return (
    <g transform="translate(281 326)">
      <g className="prop prop-magnifier">
        <g transform="rotate(94.2)">
          <path d="M3 -4L20 -26" className="stroke-blue" strokeWidth="11" strokeLinecap="round" />
          <circle
            cx="34"
            cy="-43"
            r="22"
            className="fill-blue-soft stroke-blue"
            fillOpacity="0.52"
            strokeWidth="8"
          />
          <path
            d="M23 -48Q31 -57 41 -51"
            className="stroke-paper"
            strokeWidth="4"
            strokeLinecap="round"
            fill="none"
            opacity="0.85"
          />
        </g>
      </g>
      <g className="prop prop-pencil">
        <g transform="rotate(6)">
          <path d="M-8 9L34 -33" className="stroke-orange" strokeWidth="10" strokeLinecap="round" />
          <path
            d="M-8 9L-12 13"
            className="stroke-orange-soft"
            strokeWidth="10"
            strokeLinecap="round"
          />
          <path
            d="M30.5 -37.5L46 -45L38.5 -29.5Z"
            className="fill-paper-deep stroke-paper-deep"
            strokeWidth="2"
          />
          <path d="M42 -43L46 -45L44 -41Z" className="fill-ink" />
        </g>
      </g>
      {/* 5 · good morning: a steaming mug of coffee, raised to you. */}
      <g className="prop prop-coffee">
        <g transform="rotate(42) translate(6 14) scale(1.15)">
          <g className="steam" fill="none" strokeWidth="3.5" strokeLinecap="round">
            <path className="stroke-quiet" d="M4 -58q-6 -8 0 -16t0 -16" />
            <path className="stroke-quiet" d="M16 -60q-6 -8 0 -16t0 -16" />
            <path className="stroke-quiet" d="M28 -58q-6 -8 0 -16t0 -16" />
          </g>
          <path
            d="M36 -40h6a10 10 0 0 1 0 20h-6"
            fill="none"
            className="stroke-orange"
            strokeWidth="6"
          />
          <rect x="-6" y="-50" width="44" height="46" rx="9" className="fill-orange" />
          <rect x="-6" y="-50" width="44" height="9" rx="4.5" className="fill-ink-soft" />
          <path
            d="M16 -18.5c-6-4-9-7-9-10.5a4.5 4.5 0 0 1 9-1.5a4.5 4.5 0 0 1 9 1.5c0 3.5-3 6.5-9 10.5z"
            className="fill-paper"
          />
        </g>
      </g>
      <g className="prop prop-approval">
        <g transform="translate(10 34) rotate(18) scale(1.05)">
          <rect
            x="-12"
            y="-110"
            width="80"
            height="104"
            rx="13"
            className="fill-paper stroke-line-strong"
            strokeWidth="2.5"
          />
          <path d="M2 -92H36" className="stroke-ink-soft" strokeWidth="6" strokeLinecap="round" />
          <path
            d="M2 -78H52M2 -66H34"
            className="stroke-quiet"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeOpacity="0.7"
          />
          <circle
            cx="28"
            cy="-34"
            r="17"
            className="fill-green-soft stroke-green"
            strokeWidth="4"
          />
          <path
            d="M19.5 -34.5L25.5 -28.5L37 -40"
            className="stroke-green-ink"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </g>
      </g>
      <g className="prop prop-hourglass">
        <g transform="rotate(30) scale(1.15)">
          <g className="glass">
            <path
              d="M2 -84H46Q46 -62 30 -47Q46 -32 46 -10H2Q2 -32 18 -47Q2 -62 2 -84Z"
              className="fill-paper stroke-line-strong"
              strokeWidth="2.5"
            />
            <path d="M11 -76H37Q35 -64 24 -56Q13 -64 11 -76Z" className="fill-orange-soft" />
            <path
              d="M24 -55V-28"
              className="stroke-orange"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path d="M7 -12Q10 -25 24 -28Q38 -25 41 -12Z" className="fill-orange" />
            <rect x="-4" y="-94" width="56" height="10" rx="5" className="fill-ink-soft" />
            <rect x="-4" y="-10" width="56" height="10" rx="5" className="fill-ink-soft" />
          </g>
        </g>
      </g>
    </g>
  );
}

/** The brand panda (panda.tsx's drawing), centred, posed by the chapter. */
function FilmPanda() {
  return (
    <g data-keep-day="" transform="translate(178 34) scale(.74)">
      <ellipse cx="210" cy="386" rx="118" ry="14" className="fill-ink" opacity="0.12" />
      <Bamboo />
      <g className="p-body">
        <ellipse cx="210" cy="304" rx="80" ry="84" className="fill-ink-soft" />
        <ellipse cx="210" cy="324" rx="70" ry="58" className="fill-paper-deep" />
        <ellipse cx="210" cy="318" rx="67" ry="52" className="fill-paper" />
        <ellipse
          cx="150"
          cy="368"
          rx="45"
          ry="25"
          className="fill-ink"
          transform="rotate(-12 150 368)"
        />
        <ellipse
          cx="270"
          cy="368"
          rx="45"
          ry="25"
          className="fill-ink"
          transform="rotate(12 270 368)"
        />
        <g className="p-head">
          <circle cx="139" cy="96.5" r="33.22" className="fill-ink" />
          <circle cx="136.23" cy="100.19" r="18.6" className="fill-ink-soft" />
          <circle cx="139" cy="96.5" r="33.22" fill="url(#film-felt)" />
          <circle cx="281" cy="96.5" r="33.22" className="fill-ink" />
          <circle cx="283.77" cy="100.19" r="18.6" className="fill-ink-soft" />
          <circle cx="281" cy="96.5" r="33.22" fill="url(#film-felt)" />
          <path
            d="M210 72C266 72 310 103.16 310 154C310 208 267 244 210 244C153 244 110 208 110 154C110 103.16 154 72 210 72Z"
            className="fill-paper stroke-line-strong"
            strokeWidth="2"
          />
          <path
            d="M118 183.7C128 222 165 244 210 244C255 244 292 222 302 183.7C288 216 265 232 210 232C155 232 132 216 118 183.7Z"
            className="fill-paper-deep"
          />
          <ellipse
            cx="166"
            cy="163"
            rx="28"
            ry="33"
            className="fill-ink"
            transform="rotate(16 166 163)"
          />
          <ellipse
            cx="254"
            cy="163"
            rx="28"
            ry="33"
            className="fill-ink"
            transform="rotate(-16 254 163)"
          />
          <ellipse cx="141.5" cy="199" rx="14.5" ry="8.6" className="fill-orange-soft" />
          <ellipse cx="278.5" cy="199" rx="14.5" ry="8.6" className="fill-orange-soft" />
          <Eye cx={167} clip="film-eye-l" />
          <Eye cx={253} clip="film-eye-r" />
          <path
            d="M200 185.6Q210 179.65 220 185.6Q219 195.12 210 197.5Q201 195.12 200 185.6Z"
            className="fill-ink"
          />
          <path
            d="M210 197.5V202.6"
            className="stroke-ink"
            strokeWidth="3.4"
            strokeLinecap="round"
          />
          <path
            d="M194 202.6Q210 207.6 226 202.6Q224.5 222 210 223.5Q195.5 222 194 202.6Z"
            className="fill-ink stroke-ink"
            strokeWidth="2.4"
            strokeLinejoin="round"
          />
          <path
            d="M200.5 216.8Q210 209.8 219.5 216.8Q215 222.4 210 222.6Q205 222.4 200.5 216.8Z"
            className="fill-orange-soft"
          />
          <path
            d="M190.6 199.6Q192.4 203.4 195.2 203.4M229.4 199.6Q227.6 203.4 224.8 203.4"
            className="stroke-ink"
            strokeWidth="2.6"
            strokeLinecap="round"
            fill="none"
          />
        </g>
        <g transform="rotate(14 162.7 261.16)">
          <ellipse
            cx="153"
            cy="295"
            rx="28"
            ry="44"
            className="fill-ink"
            transform="rotate(16 153 295)"
          />
          <ellipse cx="141" cy="330" rx="25" ry="23" className="fill-ink" />
        </g>
        <g className="p-arm">
          <g className="gesture">
            <ellipse
              cx="267"
              cy="295"
              rx="28"
              ry="44"
              className="fill-ink"
              transform="rotate(-16 267 295)"
            />
            <ellipse cx="279" cy="330" rx="25" ry="23" className="fill-ink" />
            <Props />
            <ellipse cx="281" cy="326" rx="15" ry="12.88" className="fill-ink" />
          </g>
        </g>
      </g>
    </g>
  );
}
