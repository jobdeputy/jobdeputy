import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

/** How long each chapter plays, in seconds (finds, tailors, applies, keeps going). */
const CHAPTER_SECONDS = [6.2, 6.4, 6.2, 6.2] as const;
const CHAPTERS = CHAPTER_SECONDS.length;

/**
 * The landing hero's film (the v3 design): the deputy finds roles, tailors a résumé, applies once
 * you approve, and keeps searching at night, then starts over. One SVG, posed and animated by
 * `styles/hero-film.css`; this component only keeps time. A pause button stops it (WCAG 2.2.2);
 * the chapter buttons jump to a chapter. Under reduced motion it never plays by itself: each
 * chapter is a still picture the buttons step through.
 */
export function HeroFilm({ className }: { className?: string }) {
  const { film } = copy.landing;
  const reduced = useReducedMotion();
  const [chapter, setChapter] = useState(1);
  const [paused, setPaused] = useState(false);
  const playing = !paused && !reduced;
  const score = useCount(chapter === 2 && playing, 62, 87, 2200, 2600);
  const morning = useCount(chapter === 4 && playing, 3, 9, 600, 4200);
  /** What is left of the current chapter's time, in ms (a pause keeps it). */
  const left = useRef(seconds(1) * 1000);

  // A new chapter starts with its whole time; declared before the timer, so it runs first.
  useEffect(() => {
    left.current = seconds(chapter) * 1000;
  }, [chapter]);

  // Moves on when the chapter's time is up.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new chapter must restart the timer with its own time.
  useEffect(() => {
    if (!playing) return;
    const started = performance.now();
    const timer = window.setTimeout(
      () => setChapter((current) => (current % CHAPTERS) + 1),
      left.current,
    );
    return () => {
      window.clearTimeout(timer);
      left.current = Math.max(0, left.current - (performance.now() - started));
    };
  }, [playing, chapter]);

  const night = chapter === 4;
  return (
    <figure className={cn('relative m-0 flex flex-col items-center gap-3', className)}>
      <div className="aspect-video w-[min(100%,1120px,calc((100dvh-var(--header-offset,var(--header-height))-26rem)*16/9))] min-w-[min(100%,400px)] overflow-hidden rounded-[28px] shadow-[0_21px_55px_rgba(55,48,36,0.1)]">
        <svg
          viewBox="0 0 640 360"
          role="img"
          aria-label={film.label}
          className="hero-film block size-full"
          data-ch={chapter}
          data-paused={playing ? undefined : ''}
        >
          <Defs />
          <rect width="640" height="360" className="fill-paper" />
          <Glow x={420} y={70} rx={150} ry={100} className="fill-orange-soft" opacity={0.85} />
          <Glow x={180} y={250} rx={150} ry={100} className="fill-blue-soft" opacity={0.75} />
          <Glow x={440} y={300} rx={120} ry={80} className="fill-green-soft" opacity={0.7} />
          <Night />
          <ellipse
            cx="333"
            cy="190"
            rx="175"
            ry="165"
            fill="url(#film-halo)"
            className="day-halo"
          />
          {/* Remounted per chapter, so its keyframes start over. */}
          <g key={chapter}>
            {chapter === 1 && <Finds />}
            {chapter === 2 && <Tailors score={score} />}
            {chapter === 3 && <Applies />}
            {chapter === 4 && <KeepsGoing count={morning} />}
          </g>
          <FilmPanda />
          {film.chapters.map((item, index) => (
            <g key={item.name} className={`chap c${index + 1}`}>
              <Speech text={item.speech} dark={index === 3} />
              <Status text={item.status} dark={index === 3} />
            </g>
          ))}
          <text
            x="22"
            y="340"
            className={cn('font-sans text-[13px] font-bold', night ? 'fill-paper' : 'fill-ink')}
            letterSpacing="-0.4"
          >
            {copy.shell.wordmark.join('')}
          </text>
        </svg>
      </div>
      <figcaption className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setPaused((value) => !value)}
          hidden={reduced}
          className="min-h-10 rounded-full border border-line-strong bg-white px-4 text-sm font-bold focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
        >
          {paused ? film.play : film.pause}
        </button>
        <ol aria-label={film.chaptersLabel} className="flex flex-wrap justify-center gap-1">
          {film.chapters.map((item, index) => (
            <li key={item.name}>
              <button
                type="button"
                aria-current={chapter === index + 1 ? 'step' : undefined}
                onClick={() => setChapter(index + 1)}
                className="flex min-h-10 items-center gap-2 rounded-full px-3 text-sm font-bold text-muted-foreground transition-colors aria-[current=step]:text-ink focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'h-1.5 rounded-full transition-[width,background-color]',
                    chapter === index + 1 ? 'w-5 bg-green' : 'w-2 bg-line-strong',
                  )}
                />
                {item.name}
              </button>
            </li>
          ))}
        </ol>
      </figcaption>
    </figure>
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
    <defs>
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
      <radialGradient id="film-felt" cx="0.38" cy="0.3" r="0.62">
        <stop offset="0" stopColor="#2d2b27" />
        <stop offset="0.55" stopColor="#2d2b27" stopOpacity="0.45" />
        <stop offset="1" stopColor="#2d2b27" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="film-halo" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#fff" stopOpacity="0.95" />
        <stop offset="1" stopColor="#fff" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

function Glow(props: {
  x: number;
  y: number;
  rx: number;
  ry: number;
  className: string;
  opacity: number;
}) {
  return (
    <ellipse
      cx={props.x}
      cy={props.y}
      rx={props.rx}
      ry={props.ry}
      className={props.className}
      opacity={props.opacity}
      filter="url(#film-blur)"
    />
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
      <rect width="640" height="360" className="fill-ink" />
      <Glow x={520} y={70} rx={120} ry={90} className="fill-blue" opacity={0.35} />
      <Glow x={140} y={300} rx={140} ry={80} className="fill-green" opacity={0.25} />
      <g>
        {STARS.map(([x, y]) => (
          <circle key={`${x}-${y}`} className="star fill-paper" cx={x} cy={y} r="1.8" />
        ))}
      </g>
      <circle cx="548" cy="78" r="30" className="fill-paper" />
      <circle cx="562" cy="68" r="27" className="fill-ink" />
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
        className={cn('font-sans text-[11.5px] font-bold', dark ? 'fill-ink' : 'fill-white')}
      >
        {text}
      </text>
    </g>
  );
}

function JobCard({ title, keep, className }: { title: string; keep: boolean; className: string }) {
  return (
    <g className={cn('card', className)}>
      <g filter="url(#film-shadow)">
        <rect width="118" height="70" rx="13" className="fill-white stroke-line" />
      </g>
      <circle cx="18" cy="20" r="7" className={keep ? 'fill-green-soft' : 'fill-paper-deep'} />
      <text x="32" y="24.5" className="fill-ink font-sans text-[10.5px] font-bold">
        {title}
      </text>
      <path
        d="M13 42H96M13 53H72"
        className="stroke-quiet"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeOpacity="0.55"
      />
      <g className="mark">
        <circle
          cx="112"
          cy="6"
          r="13"
          strokeWidth="3"
          className={keep ? 'fill-green stroke-white' : 'fill-paper-deep stroke-white'}
        />
        {keep ? (
          <path
            d="M105.5 6L110 10.5L118.5 1.5"
            className="stroke-white"
            strokeWidth="3"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path
            d="M106.5 .5L117.5 11.5M117.5 .5L106.5 11.5"
            className="stroke-quiet"
            strokeWidth="3"
            strokeLinecap="round"
          />
        )}
      </g>
    </g>
  );
}

function Finds() {
  const { finds } = copy.landing.film;
  return (
    <g>
      <rect x="24" y="300" width="300" height="8" rx="4" className="fill-line-soft" />
      <g transform="translate(40 222)">
        <JobCard className="k1" title={finds.cards[0]} keep={false} />
        <JobCard className="k2 keep" title={finds.cards[1]} keep />
        <JobCard className="k3" title={finds.cards[2]} keep={false} />
      </g>
      <g className="tray">
        <g filter="url(#film-shadow)">
          <rect
            x="482"
            y="76"
            width="134"
            height="58"
            rx="15"
            className="fill-white stroke-green-line"
          />
        </g>
        <text
          x="498"
          y="99"
          letterSpacing="1"
          className="fill-green-ink font-sans text-[9.5px] font-bold"
        >
          {finds.trayLabel}
        </text>
        <text x="498" y="122" className="fill-ink font-display text-[19px]">
          {finds.tray}
        </text>
      </g>
    </g>
  );
}

const LINES = [
  ['l1', 'M54 120H190', 'stroke-ink-soft', 5.5, 1],
  ['l2', 'M54 140H180', 'stroke-quiet', 4.5, 0.6],
  ['l3', 'M54 157H188', 'stroke-quiet', 4.5, 0.6],
  ['l4', 'M54 174H164', 'stroke-quiet', 4.5, 0.6],
  ['l5', 'M54 191H176', 'stroke-quiet', 4.5, 0.6],
] as const;
const CHIPS = [
  ['k1', 54, 214, 66],
  ['k2', 126, 214, 70],
  ['k3', 54, 242, 96],
] as const;

function Tailors({ score }: { score: number }) {
  const { tailors } = copy.landing.film;
  return (
    <g>
      <g transform="rotate(-3 120 190)">
        <g filter="url(#film-shadow)">
          <rect x="36" y="70" width="176" height="232" rx="16" className="fill-white stroke-line" />
        </g>
        <text x="54" y="98" className="fill-ink font-sans text-[11.5px] font-bold">
          {tailors.resume}
        </text>
        {LINES.map(([name, d, stroke, width, opacity]) => (
          <path
            key={name}
            className={cn('ln', name, stroke)}
            d={d}
            strokeWidth={width}
            strokeLinecap="round"
            strokeOpacity={opacity}
          />
        ))}
        {CHIPS.map(([name, x, y, width], index) => (
          <g key={name} className={cn('chip', name)}>
            <rect x={x} y={y} width={width} height="22" rx="11" className="fill-green-soft" />
            <text x={x + 9} y={y + 15} className="fill-green-ink font-sans text-[10px] font-bold">
              {tailors.keywords[index]}
            </text>
          </g>
        ))}
      </g>
      <g transform="translate(548 170)">
        <circle r="44" className="fill-white" filter="url(#film-shadow)" />
        <circle r="38" fill="none" className="stroke-paper-deep" strokeWidth="8" />
        <circle
          r="42"
          fill="none"
          className="ring stroke-green"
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
          className="fill-muted-foreground font-sans text-[10px] font-bold"
        >
          {tailors.match}
        </text>
      </g>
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

function Applies() {
  const { applies } = copy.landing.film;
  return (
    <g>
      <path
        d="M450 150 C 380 20, 200 20, 98 140"
        fill="none"
        stroke="rgba(82,111,229,.38)"
        strokeWidth="2.5"
        strokeDasharray="6 7"
      />
      <g filter="url(#film-shadow)">
        <rect x="40" y="110" width="104" height="132" rx="20" className="fill-white stroke-line" />
      </g>
      <text
        x="92"
        y="136"
        textAnchor="middle"
        letterSpacing="1"
        className="fill-muted-foreground font-sans text-[9.5px] font-bold"
      >
        {applies.portal}
      </text>
      <g className="pcheck">
        <circle cx="92" cy="182" r="25" className="fill-green" />
        <path
          d="M81 182L89 190L104 174"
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
            cy="182"
            r="4.5"
            className={fill}
            style={{ '--dx': `${dx}px`, '--dy': `${dy}px` } as CSSProperties}
          />
        ))}
      </g>
      <g className="env">
        <g transform="translate(-28 -19)">
          <rect width="56" height="38" rx="8" className="fill-white stroke-green" strokeWidth="2" />
          <path d="M3 4l25 17 25-17" fill="none" className="stroke-green" strokeWidth="2" />
        </g>
      </g>
      <g className="btn">
        <g filter="url(#film-shadow)">
          <rect x="474" y="268" width="146" height="38" rx="19" className="fill-ink" />
        </g>
        <text
          className="todo fill-white font-sans text-[12.5px] font-bold"
          x="547"
          y="292"
          textAnchor="middle"
        >
          {applies.submit}
        </text>
        <text
          className="done fill-green-soft font-sans text-[12.5px] font-bold"
          x="547"
          y="292"
          textAnchor="middle"
        >
          {applies.applied}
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

const DROPS = [
  ['d1', 'stroke-green-soft'],
  ['d2', 'stroke-blue-soft'],
  ['d3', 'stroke-orange-soft'],
] as const;

function KeepsGoing({ count }: { count: number }) {
  const { keepsGoing } = copy.landing.film;
  return (
    <g>
      {DROPS.map(([name, stroke]) => (
        <g key={name} transform="translate(58 140)">
          <g className={cn('drop', name)}>
            <rect width="84" height="52" rx="12" className="fill-ink-soft stroke-white/14" />
            <path
              d="M12 21H68M12 33H48"
              className={stroke}
              strokeWidth="4"
              strokeLinecap="round"
              strokeOpacity="0.75"
            />
          </g>
        </g>
      ))}
      <g filter="url(#film-shadow)">
        <rect x="36" y="262" width="184" height="62" rx="16" className="fill-paper" />
      </g>
      <text
        x="54"
        y="284"
        letterSpacing="1"
        className="fill-green-ink font-sans text-[9.5px] font-bold"
      >
        {keepsGoing.label}
      </text>
      <text x="54" y="310" className="fill-ink font-display text-[18px]">
        {count} {keepsGoing.matches}
      </text>
      {(['z', 'z z2', 'z z3'] as const).map((name, index) => (
        <text
          key={name}
          className={cn(name, 'fill-paper font-display font-bold')}
          x="430"
          y="96"
          fontSize={[17, 13, 10][index]}
        >
          z
        </text>
      ))}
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
      <g className="prop prop-approval">
        <g transform="rotate(-26) scale(1.2)">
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
    <g transform="translate(178 34) scale(.74)">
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
