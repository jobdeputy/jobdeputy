import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * "From chaos to handled": why JobDeputy exists, played on a loop while the section is on screen
 * (about 11 s, then the end holds 4 s before it starts again). The mess of job hunting piles up (tabs, half-filled forms, résumé
 * versions, sticky notes); the deputy steps in and handles it one group at a time, logging each
 * action; the stage ends calm, on the tracker's tabs and "You're ready for the interview." Under
 * reduced motion it shows the calm end with the whole log. The stage is decorative: screen readers get one sentence.
 */

/** The beats, in ms from the start. */
const AT = {
  /** The mess pops in, one item every MESS_GAP from here. */
  mess: 200,
  deputy: 3000,
  tabs: 3300,
  tabsCard: 3900,
  resumes: 4500,
  resumeChip: 4900,
  forms: 5700,
  notes: 6900,
  /** The end: the stage clears, the tracker's tabs come one by one, then the card. */
  tracker: 8200,
  calm: 7600,
  ready: 9900,
  end: 11_200,
} as const;
const MESS_GAP = 130;
/** The gap between the tracker's tabs popping up. */
const TRACKER_GAP_MS = 500;
const TICK_MS = 100;
/** How long the end holds before the story starts again from the mess. */
const HOLD_MS = 4000;
/** When each activity line is logged, and when each form's error turns green. */
const FEED_AT = [3500, 4000, 5000, 6200] as const;
const FORM_FIXED_AT = [5700, 6000] as const;
/** The tab counter's steps, and the clock's. */
const TABS_AT = [0, 1200, 2400] as const;
const CLOCK_AT = [0, 1100, 2200] as const;

type Spot = {
  /** Left and top, in % of the mess's area. */
  x: number;
  y: number;
  /** Its tilt, in degrees. */
  turn: number;
  /** Its top on phones (% of the phone's mess area); shown on phones only when set. */
  py?: number;
};

/** Where the mess lies: tabs, forms, résumé files and notes. */
const TABS: readonly Spot[] = [
  { x: 4, y: 6, turn: -4, py: 0 },
  { x: 22, y: 12, turn: 3, py: 7 },
  { x: 44, y: 4, turn: -2 },
  { x: 8, y: 30, turn: 5, py: 22 },
  { x: 34, y: 26, turn: -6 },
  { x: 52, y: 20, turn: 2, py: 13 },
  { x: 18, y: 46, turn: -3 },
];
const FORMS: readonly Spot[] = [
  { x: 4, y: 42, turn: 3, py: 50 },
  { x: 46, y: 44, turn: -4 },
];
const FILES: readonly Spot[] = [
  { x: 40, y: 64, turn: -2, py: 66 },
  { x: 34, y: 76, turn: 3, py: 86 },
  { x: 26, y: 88, turn: -5 },
];
const NOTES: readonly Spot[] = [
  { x: 60, y: 62, turn: 6, py: 44 },
  { x: 2, y: 84, turn: -7 },
];
/** The tracker's three tabs, in the hero's three colours: applied, shortlisted, follow-up. */
const TRACKER_COLOURS = ['bg-blue-soft', 'bg-orange-soft', 'bg-green-soft'] as const;

/** The tracking spreadsheet's cells: 'x' are the half-filled, highlighted ones. */
const SHEET = 'x..x.x...x..x.x.'.split('');

/** Which browser each tab is open in, in turn. */
const BROWSERS = ['chrome', 'safari', 'chrome', 'safari', 'chrome', 'safari', 'chrome'] as const;

/**
 * The rest of real job-hunting clutter (from sm up): an inbox, a calendar guess, a tracking
 * spreadsheet, a sign-up wall, an expired session and a cover letter draft; each cleared with the
 * group it belongs to.
 */
const EXTRAS = {
  mail: { x: 60, y: 0, turn: 3 },
  calendar: { x: 70, y: 32, turn: -5 },
  sheet: { x: 62, y: 74, turn: 2 },
  login: { x: 26, y: 30, turn: -2 },
  expired: { x: 56, y: 50, turn: 4 },
  letter: { x: 10, y: 72, turn: 5 },
} satisfies Record<string, Spot>;

/** Where handled tabs gather (towards the deputy). */
const GATHER = { x: 70, y: 20 };

export function Intro() {
  const { intro } = copy.landing;
  const ref = useRef<HTMLElement>(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined'
    ) {
      setT(AT.end);
      return;
    }
    const observer = new IntersectionObserver(
      // Plays while on screen, paused (where it was) while scrolled away.
      ([entry]) => setPlaying(Boolean(entry?.isIntersecting)),
      { threshold: 0.4 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      // Holds the end a moment, then starts again from the mess.
      setT((now) => (now >= AT.end + HOLD_MS ? 0 : now + TICK_MS));
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [playing]);

  const calm = t >= AT.calm;
  const stressed = t >= AT.mess && t < AT.deputy;
  /** He works with his wand raised; each time he hands something back, it shines. */
  const pose: PandaPose = 'magic';
  /** When each of the tracker's tabs comes on, at the end. */
  const tabAt = (index: number) => AT.tracker + index * TRACKER_GAP_MS;
  const shines = [
    AT.tabsCard,
    AT.resumeChip,
    FORM_FIXED_AT[1],
    tabAt(0),
    tabAt(1),
    tabAt(2),
    AT.ready,
  ].filter((at) => t >= at).length;
  const shine = shines === 0 ? undefined : shines % 2 === 1 ? 'a' : 'b';
  const step = (at: readonly number[]) => Math.max(0, at.filter((start) => t >= start).length - 1);
  /** The mess's items in pop-in order: tabs, forms, files, notes. */
  const popAt = (index: number) => AT.mess + MESS_GAP * index;
  const formsFrom = TABS.length;
  const filesFrom = formsFrom + FORMS.length;
  const notesFrom = filesFrom + FILES.length;
  const extrasFrom = notesFrom + NOTES.length;

  return (
    <section
      ref={ref}
      aria-labelledby="intro-title"
      className="isolate bg-paper px-4 pt-8 pb-6 sm:px-6 sm:pt-6 sm:pb-6"
    >
      <h2
        id="intro-title"
        className="mx-auto max-w-[900px] text-center font-display text-[clamp(1.75rem,4vw,2.5rem)] leading-[1.1] tracking-[-0.03em] text-balance"
      >
        {intro.title}
      </h2>
      <p className="mx-auto mt-3 max-w-[680px] text-center text-base leading-normal text-ink/65 sm:text-lg">
        {intro.line}
      </p>
      <p className="sr-only">{intro.summary}</p>

      <div
        aria-hidden="true"
        className={cn(
          // The whole story on one warm orange wash, from the mess to the end.
          'relative mx-auto mt-8 h-[420px] max-w-[1040px] overflow-hidden rounded-3xl border border-line-soft bg-orange-soft/40 sm:mt-10 sm:h-[440px]',
        )}
      >
        {/* The corner read-outs: tabs open, and the clock going past midnight. Gone (not faded)
            once the deputy arrives: half-faded text fails contrast checks while it fades. */}
        {t < AT.deputy && (
          <div className="absolute top-3 left-3 z-30 flex gap-2 text-xs font-semibold sm:top-4 sm:right-[31%] sm:left-auto">
            <span className="rounded-full bg-white px-3 py-1.5 text-danger-ink shadow-sm">
              {intro.tabsOpen} {intro.tabCounts[step(TABS_AT)]}
            </span>
            <span className="rounded-full bg-ink px-3 py-1.5 text-paper tabular-nums">
              {intro.clock[step(CLOCK_AT)]}
            </span>
          </div>
        )}

        {/* The mess: the whole stage on phones, the left of it from sm up. */}
        <div className="absolute inset-x-3 top-12 bottom-[30%] sm:inset-y-6 sm:right-[30%] sm:left-6">
          {TABS.map((spot, index) => (
            <Piece
              key={`tab-${spot.x}-${spot.y}`}
              spot={spot}
              on={t >= popAt(index)}
              gone={t >= AT.tabs}
              goneDelay={index * 40}
              stressed={stressed}
              className="w-[46%] sm:w-[34%]"
            >
              <BrowserTab
                kind={BROWSERS[index % BROWSERS.length] ?? 'chrome'}
                tab={intro.tabs[index % intro.tabs.length]}
              />
            </Piece>
          ))}

          {FORMS.map((spot, index) => {
            const fixed = t >= (FORM_FIXED_AT[index] ?? AT.forms);
            return (
              <Piece
                key={`form-${spot.x}`}
                spot={spot}
                on={t >= popAt(formsFrom + index)}
                gone={calm}
                stressed={stressed}
                className="w-[52%] sm:w-[32%]"
              >
                <div className="relative grid gap-2 rounded-xl border border-line bg-white p-3 shadow-sm">
                  {fixed && !calm && <Magic />}
                  {intro.form.fields.map((field) => (
                    <div key={field} className="grid gap-0.5">
                      <span className="text-[0.6875rem] font-semibold text-ink">{field}</span>
                      <span
                        className={cn(
                          'h-4 rounded-md border transition-colors duration-500',
                          fixed ? 'border-green-ink/40 bg-green-soft' : 'border-danger-ink/50',
                        )}
                      />
                    </div>
                  ))}
                  <span
                    className={cn(
                      'text-[0.6875rem] font-semibold transition-colors duration-500',
                      fixed ? 'text-green-ink' : 'text-danger-ink',
                    )}
                  >
                    {fixed ? `✓ ${intro.form.fixed}` : `! ${intro.form.required}`}
                  </span>
                </div>
              </Piece>
            );
          })}

          {FILES.map((spot, index) => (
            <Piece
              key={`file-${spot.x}`}
              spot={spot}
              on={t >= popAt(filesFrom + index)}
              gone={t >= AT.resumes}
              goneDelay={index * 80}
              goneTo={{ x: 36, y: 76 }}
              stressed={stressed}
            >
              <span className="flex items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 py-1.5 text-[0.6875rem] font-semibold whitespace-nowrap text-ink shadow-sm">
                <FileIcon />
                {intro.files[index]}
              </span>
            </Piece>
          ))}

          {NOTES.map((spot, index) => (
            <Piece
              key={`note-${spot.x}`}
              spot={spot}
              on={t >= popAt(notesFrom + index)}
              gone={t >= AT.notes}
              goneDelay={index * 80}
              goneTo={{ x: 40, y: 92 }}
              stressed={stressed}
              className="w-[36%] sm:w-[20%]"
            >
              <p className="rounded-md bg-orange-soft p-3 font-display text-sm leading-tight text-ink shadow-sm">
                {intro.notes[index]}
              </p>
            </Piece>
          ))}

          {/* The rest of the clutter, from sm up. */}
          <Piece
            spot={EXTRAS.mail}
            on={t >= popAt(extrasFrom)}
            gone={t >= AT.notes}
            goneTo={{ x: 40, y: 92 }}
            stressed={stressed}
            className="w-[26%]"
          >
            <div className="grid gap-1.5 rounded-xl border border-line bg-white p-3 shadow-sm">
              <span className="flex items-center justify-between text-[0.6875rem] font-semibold text-ink">
                {intro.extra.mail.label}
                <span className="rounded-full bg-danger-ink px-1.5 py-0.5 text-[0.625rem] text-paper">
                  {intro.extra.mail.unread}
                </span>
              </span>
              {intro.extra.mail.subjects.map((subject) => (
                <span
                  key={subject}
                  className="truncate border-t border-line-soft pt-1 text-[0.6875rem] text-ink"
                >
                  {subject}
                </span>
              ))}
            </div>
          </Piece>
          <Piece
            spot={EXTRAS.calendar}
            on={t >= popAt(extrasFrom + 1)}
            gone={t >= AT.notes}
            goneTo={{ x: 40, y: 92 }}
            stressed={stressed}
            className="w-[22%]"
          >
            <div className="overflow-hidden rounded-xl border border-line bg-white text-center shadow-sm">
              <span className="block bg-danger-ink py-0.5 text-[0.625rem] font-semibold text-paper uppercase">
                {intro.extra.calendar.day}
              </span>
              <span className="block px-2 pt-1 font-display text-lg leading-none text-ink">
                {intro.extra.calendar.date}
              </span>
              <span className="block px-2 pb-2 text-[0.6875rem] font-semibold text-ink">
                {intro.extra.calendar.title}
              </span>
            </div>
          </Piece>
          <Piece
            spot={EXTRAS.sheet}
            on={t >= popAt(extrasFrom + 2)}
            gone={t >= AT.notes}
            goneTo={{ x: 40, y: 92 }}
            stressed={stressed}
            className="w-[30%]"
          >
            <div className="overflow-hidden rounded-xl border border-line bg-white shadow-sm">
              <span className="flex items-center gap-1.5 bg-green-soft px-2.5 py-1 text-[0.6875rem] font-semibold text-green-ink">
                <FileIcon />
                {intro.extra.sheet}
              </span>
              <div className="grid grid-cols-4 gap-px bg-line-soft p-px">
                {SHEET.map((cell, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed decorative cells.
                    key={index}
                    className={cn('h-2.5', cell === 'x' ? 'bg-orange-soft' : 'bg-white')}
                  />
                ))}
              </div>
            </div>
          </Piece>
          <Piece
            spot={EXTRAS.login}
            on={t >= popAt(extrasFrom + 3)}
            gone={t >= AT.forms}
            stressed={stressed}
            className="w-[30%]"
          >
            <div className="grid justify-items-center gap-2 rounded-xl border border-line bg-white p-3 text-center shadow-md">
              <span className="text-[0.75rem] font-semibold text-ink">
                {intro.extra.login.title}
              </span>
              <span className="grid w-full gap-1">
                <span className="h-3 rounded border border-line" />
                <span className="h-3 rounded border border-line" />
              </span>
              <span className="rounded-full bg-ink px-3 py-1 text-[0.6875rem] font-semibold text-paper">
                {intro.extra.login.button}
              </span>
            </div>
          </Piece>
          <Piece
            spot={EXTRAS.expired}
            on={t >= popAt(extrasFrom + 4)}
            gone={t >= AT.forms}
            stressed={stressed}
          >
            <span className="flex items-center gap-1.5 rounded-lg border border-danger-ink/30 bg-white px-2.5 py-1.5 text-[0.6875rem] font-semibold whitespace-nowrap text-danger-ink shadow-md">
              <span className="grid size-3.5 place-items-center rounded-full bg-danger-ink text-[0.5625rem] text-paper">
                !
              </span>
              {intro.extra.expired}
            </span>
          </Piece>
          <Piece
            spot={EXTRAS.letter}
            on={t >= popAt(extrasFrom + 5)}
            gone={t >= AT.resumes}
            goneTo={{ x: 36, y: 76 }}
            stressed={stressed}
            className="w-[22%]"
          >
            <div className="grid gap-1 rounded-md border border-line bg-white p-2.5 shadow-sm">
              <span className="flex items-center gap-1 text-[0.625rem] font-semibold text-ink">
                <FileIcon />
                <span className="truncate">{intro.extra.letter}</span>
              </span>
              <span className="h-1 w-full rounded-full bg-paper-deep" />
              <span className="h-1 w-4/5 rounded-full bg-paper-deep" />
              <span className="relative h-1 w-full rounded-full bg-paper-deep">
                <span className="absolute inset-x-0 top-1/2 h-px bg-danger-ink" />
              </span>
              <span className="h-1 w-2/3 rounded-full bg-paper-deep" />
            </div>
          </Piece>

          {/* What the deputy makes of it: one card, one résumé, one tracker row. */}
          <Result
            on={t >= AT.tabsCard}
            gone={calm}
            className="top-[12%] left-[2%] sm:top-[10%] sm:left-[30%]"
          >
            <span className="block rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm font-semibold whitespace-nowrap text-ink shadow-md">
              {intro.handled.tabs}
            </span>
          </Result>
          <Result
            on={t >= AT.resumeChip}
            gone={calm}
            className="top-[31%] left-[2%] sm:top-[24%] sm:left-[32%]"
          >
            <span className="flex items-center gap-1.5 rounded-full bg-green-soft px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-green-ink shadow-sm">
              <FileIcon />
              {intro.handled.resume}
            </span>
          </Result>
        </div>

        {/* The end, on the cleared stage: the tracker's three tabs come one by one (two on top,
            the third centred under them), then the line it all leads to; the wand shines for each. */}
        <div className="absolute inset-x-4 top-[26%] z-20 mx-auto grid max-w-[420px] justify-items-center gap-2.5 sm:top-[24%] sm:gap-5 sm:right-[32%]">
          <span className="grid w-max grid-cols-2 justify-items-center gap-3 text-base font-semibold whitespace-nowrap text-ink sm:text-lg">
            {intro.handled.tracker.map((stage, index) => (
              <span
                key={stage}
                className={cn(
                  'relative rounded-full px-5 py-2.5 shadow-sm sm:px-6 sm:py-3',
                  TRACKER_COLOURS[index],
                  index === 2 && 'col-span-2',
                  t >= tabAt(index) ? 'intro-pop' : 'invisible',
                )}
              >
                {t >= tabAt(index) && <Magic />}
                {stage}
              </span>
            ))}
          </span>
          {/* Then the line it all leads to, big. */}
          <p
            className={cn(
              'relative w-full rounded-2xl border border-green-line bg-green-soft px-3 py-2 text-center font-display text-2xl leading-tight text-green-ink shadow-sm sm:px-6 sm:py-4 sm:text-3xl',
              t >= AT.ready ? 'intro-pop' : 'invisible',
            )}
          >
            {t >= AT.ready && <Magic />}
            {intro.ready}
          </p>
        </div>

        {/* The deputy slides in from the right (the top corner on phones), and logs what he does
            under him (along the bottom on phones). */}
        <div
          data-shine={shine}
          className={cn(
            'absolute top-3 right-3 z-30 flex items-center gap-2 transition-[opacity,translate,visibility] duration-700 ease-(--ease-settle) sm:top-6 sm:right-6 sm:flex-col sm:items-end',
            t >= AT.deputy
              ? 'visible translate-x-0 opacity-100'
              : 'invisible translate-x-[120%] opacity-0',
          )}
        >
          <span className="flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 text-xs font-semibold text-paper">
            <span className="size-1.5 rounded-full bg-green" />
            {calm ? intro.statusDone : intro.status}
          </span>
          {/* Turned to face the clutter, so his wand points at it. */}
          <span className="relative shrink-0">
            <Panda
              pose={pose}
              alive={playing}
              className="size-[96px] -scale-x-100 sm:size-[220px]"
            />
            <Grass />
          </span>
        </div>
        <ol
          className={cn(
            'absolute inset-x-3 bottom-3 z-30 grid min-h-[96px] content-start gap-1 rounded-2xl bg-white p-3 font-text tabular-nums text-[0.6875rem] leading-snug text-ink shadow-sm transition-[opacity,translate,visibility] delay-150 duration-700 ease-(--ease-settle) motion-reduce:transition-none sm:top-[288px] sm:right-6 sm:bottom-auto sm:left-auto sm:w-[220px]',
            t >= AT.deputy
              ? 'visible translate-x-0 opacity-100'
              : 'invisible translate-x-[120%] opacity-0',
          )}
        >
          {intro.feed.map((line, index) =>
            t >= (FEED_AT[index] ?? AT.end) ? (
              <li key={line} className="intro-in flex gap-2">
                <span className="shrink-0 text-muted-foreground">{intro.feedTimes[index]}</span>
                {line}
              </li>
            ) : null,
          )}
        </ol>
      </div>
    </section>
  );
}

/** One piece of the mess: pops in, jitters while things pile up, and, once handled, flies off. */
function Piece({
  spot,
  on,
  gone,
  goneDelay = 0,
  goneTo = GATHER,
  stressed,
  className,
  children,
}: {
  spot: Spot;
  on: boolean;
  gone: boolean;
  goneDelay?: number;
  goneTo?: { x: number; y: number };
  stressed: boolean;
  className?: string;
  children: ReactNode;
}) {
  const style: CSSProperties & Record<`--${string}`, string> = gone
    ? {
        '--x': `${goneTo.x}%`,
        '--y': `${goneTo.y}%`,
        '--py': `${goneTo.y}%`,
        rotate: '0deg',
        scale: '0.3',
        opacity: 0,
        transitionDelay: `${goneDelay}ms`,
      }
    : {
        '--x': `${spot.x}%`,
        '--y': `${spot.y}%`,
        '--py': `${spot.py ?? spot.y}%`,
        rotate: `${spot.turn}deg`,
      };
  return (
    <div
      className={cn(
        'absolute top-(--py) left-(--x) transition-[left,top,rotate,scale,opacity,visibility] duration-700 ease-(--ease-settle) sm:top-(--y)',
        spot.py === undefined && 'hidden sm:block',
        // Hidden once handled, after it has faded (so nothing invisible is left to read).
        on && !gone ? 'visible' : 'invisible',
        className,
      )}
      style={style}
    >
      <div className={cn(on && 'intro-pop')}>
        <div className={cn(stressed && 'intro-jitter')}>{children}</div>
      </div>
    </div>
  );
}

/** Something the deputy made: pops in where the mess was, and clears for the calm end. */
function Result({
  on,
  gone,
  className,
  children,
}: {
  on: boolean;
  gone: boolean;
  /** Where it sits (phones, then sm up). */
  className: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'absolute z-10 transition-[opacity,scale,visibility] duration-500 ease-(--ease-spring)',
        on && !gone ? 'visible scale-100 opacity-100' : 'invisible scale-75 opacity-0',
        className,
      )}
    >
      {on && !gone && <Magic />}
      {children}
    </div>
  );
}

/**
 * The deputy's magic landing on the clutter: a soft glow behind what he has just made, and a few
 * sparkles bursting out of it, played once as it appears (nothing under reduced motion).
 */
function Magic() {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute -inset-8 -z-10">
      <span className="intro-magic absolute inset-0 rounded-full bg-[radial-gradient(circle,var(--color-orange-soft),transparent_70%)]" />
      {SPARKS.map(([x, y, colour], index) => (
        <svg
          key={`${x}-${y}`}
          aria-hidden="true"
          viewBox="-10 -10 20 20"
          className={cn('intro-spark absolute size-3.5', colour)}
          style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${index * 70}ms` }}
        >
          <path d="M0 -10L2.5 -2.5L10 0L2.5 2.5L0 10L-2.5 2.5L-10 0L-2.5 -2.5Z" />
        </svg>
      ))}
    </span>
  );
}

/** The sparkles around the magic: left and top (%), and colour. */
const SPARKS = [
  [6, 20, 'fill-orange'],
  [92, 16, 'fill-green'],
  [14, 82, 'fill-blue'],
  [86, 80, 'fill-orange'],
  [50, 2, 'fill-green'],
] as const;

/** A job search open in a browser: Chrome (a tab over its address bar) or Safari (one bar). */
function BrowserTab({
  kind,
  tab,
}: {
  kind: (typeof BROWSERS)[number];
  tab: { title: string; url: string } | undefined;
}) {
  if (!tab) return null;
  const lines = (
    <div className="grid gap-1 px-2.5 pb-2.5">
      <span className="h-1.5 w-4/5 rounded-full bg-paper-deep" />
      <span className="h-1.5 w-3/5 rounded-full bg-paper-deep" />
    </div>
  );
  if (kind === 'safari') {
    return (
      <div className="grid gap-2 overflow-hidden rounded-xl border border-line bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-line-soft bg-paper px-2.5 py-1.5">
          <span className="flex shrink-0 gap-1">
            <span className="size-2 rounded-full bg-orange" />
            <span className="size-2 rounded-full bg-orange-soft" />
            <span className="size-2 rounded-full bg-green" />
          </span>
          <span className="min-w-0 flex-1 truncate rounded-md bg-paper-deep px-2 py-0.5 text-center text-[0.625rem] text-ink">
            {tab.url}
          </span>
        </div>
        <span className="truncate px-2.5 text-[0.6875rem] font-semibold text-ink">{tab.title}</span>
        {lines}
      </div>
    );
  }
  return (
    <div className="grid gap-2 overflow-hidden rounded-xl border border-line bg-white shadow-sm">
      <div className="bg-paper-deep px-2 pt-1.5">
        <span className="flex w-4/5 items-center gap-1.5 rounded-t-lg bg-white px-2 py-1">
          <span className="size-2 shrink-0 rounded-full bg-blue" />
          <span className="truncate text-[0.6875rem] font-semibold text-ink">{tab.title}</span>
        </span>
      </div>
      <span className="mx-2.5 truncate rounded-full bg-paper-deep px-2.5 py-0.5 text-[0.625rem] text-ink">
        {tab.url}
      </span>
      {lines}
    </div>
  );
}

/**
 * A patch of grass under the deputy's feet: three layers of curved blades of different heights,
 * the lightest at the back and the darkest in front, on a soft mound.
 */
function Grass() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 40"
      preserveAspectRatio="none"
      className="absolute inset-x-0 bottom-[3%] h-[15%] w-full"
    >
      <ellipse className="fill-green-soft" cx="100" cy="40" rx="104" ry="9" />
      <path
        className="fill-green-soft"
        d="M-2.2 40Q0.0 28.6 1.2 19.3Q8.5 29.6 5.6 40ZM5.2 40Q6.9 28.4 8.2 19.0Q13.1 29.5 10.8 40ZM12.1 40Q12.8 27.1 11.9 16.5Q18.1 28.2 17.3 40ZM13.9 40Q14.1 27.0 11.0 16.3Q20.6 28.1 20.9 40ZM25.2 40Q27.8 25.9 30.3 14.4Q35.8 27.2 32.2 40ZM26.3 40Q26.4 32.2 23.4 25.8Q32.4 32.9 32.9 40ZM33.3 40Q34.6 30.7 35.3 23.1Q40.1 31.5 38.3 40ZM39.9 40Q42.5 26.7 45.2 15.9Q50.1 27.9 46.5 40ZM46.3 40Q47.3 27.9 46.4 18.1Q53.7 29.0 52.7 40ZM54.6 40Q57.8 25.7 61.3 14.1Q66.6 27.0 62.2 40ZM57.4 40Q57.3 30.8 54.3 23.2Q62.6 31.6 63.2 40ZM65.1 40Q66.9 29.7 67.3 21.2Q74.9 30.6 72.7 40ZM73.5 40Q73.8 26.7 71.9 15.8Q78.5 27.9 78.5 40ZM77.7 40Q79.7 29.2 80.3 20.4Q88.1 30.2 85.7 40ZM78.9 40Q80.2 28.1 79.4 18.4Q87.6 29.2 86.3 40ZM84.7 40Q88.1 30.1 92.2 22.0Q97.5 31.0 92.5 40ZM92.0 40Q91.8 30.7 88.5 23.0Q96.4 31.5 97.4 40ZM101.5 40Q103.2 31.1 104.1 23.9Q110.4 31.9 108.1 40ZM104.4 40Q106.6 27.5 109.1 17.2Q113.0 28.6 109.8 40ZM109.7 40Q110.4 29.5 109.3 21.0Q116.0 30.5 115.3 40ZM120.6 40Q124.0 27.0 129.0 16.4Q131.6 28.2 126.6 40ZM121.2 40Q124.1 29.7 127.0 21.3Q132.8 30.6 128.8 40ZM127.5 40Q128.2 25.8 126.9 14.1Q133.7 27.1 133.1 40ZM137.3 40Q137.2 30.1 134.2 22.1Q142.5 31.0 143.1 40ZM139.2 40Q141.4 28.5 143.5 19.0Q148.0 29.5 145.0 40ZM145.8 40Q148.1 29.3 149.5 20.6Q156.7 30.3 153.6 40ZM154.1 40Q154.3 26.6 152.1 15.6Q159.5 27.8 159.7 40ZM161.9 40Q162.3 26.9 160.5 16.2Q167.8 28.1 167.7 40ZM166.9 40Q170.5 26.1 176.0 14.7Q177.9 27.4 172.5 40ZM173.4 40Q173.6 28.3 171.0 18.8Q179.4 29.4 179.6 40ZM174.5 40Q177.1 25.9 180.3 14.4Q184.0 27.2 180.3 40ZM181.3 40Q182.5 26.9 181.8 16.1Q189.4 28.1 188.1 40ZM187.5 40Q187.9 27.5 186.3 17.4Q192.9 28.7 192.7 40ZM195.0 40Q196.1 26.7 195.3 15.8Q203.0 27.9 201.8 40Z"
      />
      <path
        className="fill-green"
        d="M2.5 40Q2.7 33.9 1.3 29.0Q6.5 34.5 6.5 40ZM4.2 40Q5.0 34.7 4.7 30.4Q9.7 35.2 8.8 40ZM9.5 40Q12.6 34.3 17.5 29.7Q19.3 34.8 14.5 40ZM16.2 40Q18.3 31.4 20.4 24.4Q25.3 32.2 22.2 40ZM17.0 40Q19.9 34.9 24.7 30.6Q25.5 35.3 21.0 40ZM25.1 40Q26.9 29.8 29.0 21.4Q31.7 30.7 29.1 40ZM28.1 40Q31.7 31.0 37.6 23.7Q38.6 31.8 33.1 40ZM29.8 40Q33.3 32.0 38.5 25.5Q41.3 32.8 36.0 40ZM38.5 40Q42.2 31.2 47.5 24.0Q50.3 32.0 44.9 40ZM40.7 40Q44.3 31.3 49.3 24.1Q52.7 32.1 47.5 40ZM46.0 40Q48.3 30.7 50.3 23.1Q55.7 31.5 52.6 40ZM52.4 40Q54.6 32.9 56.8 27.2Q61.2 33.6 58.2 40ZM53.3 40Q57.0 31.5 62.1 24.6Q65.7 32.3 60.3 40ZM62.4 40Q64.6 32.9 66.6 27.1Q71.7 33.6 68.6 40ZM66.5 40Q68.8 30.4 72.1 22.6Q74.2 31.3 70.7 40ZM68.2 40Q68.7 31.7 67.1 25.0Q73.9 32.5 73.6 40ZM76.8 40Q80.3 32.3 85.6 26.0Q87.9 33.0 82.6 40ZM79.3 40Q81.6 35.0 84.3 30.9Q87.5 35.4 84.3 40ZM82.9 40Q85.6 34.1 88.5 29.3Q93.5 34.7 89.7 40ZM90.0 40Q92.2 30.1 94.8 22.1Q98.1 31.0 95.0 40ZM92.6 40Q96.3 32.7 101.6 26.7Q104.5 33.3 99.0 40ZM101.8 40Q102.8 32.9 102.1 27.2Q108.6 33.6 107.6 40ZM101.7 40Q105.2 32.3 109.9 26.0Q113.3 33.0 108.3 40ZM110.8 40Q110.8 29.8 108.6 21.5Q115.2 30.7 115.6 40ZM114.1 40Q115.1 33.5 115.2 28.2Q120.0 34.1 118.7 40ZM119.8 40Q122.7 32.3 127.0 26.1Q129.1 33.0 124.8 40ZM127.1 40Q126.4 32.6 122.6 26.5Q129.7 33.2 131.3 40ZM130.2 40Q132.4 34.8 134.3 30.6Q139.3 35.3 136.4 40ZM132.7 40Q132.4 30.7 129.6 23.1Q135.8 31.5 136.7 40ZM137.2 40Q138.0 34.9 136.7 30.8Q144.4 35.4 143.6 40ZM140.4 40Q141.9 34.8 142.6 30.5Q148.2 35.3 146.2 40ZM147.8 40Q151.6 31.4 157.4 24.4Q160.0 32.2 154.2 40ZM153.4 40Q153.7 34.0 151.6 29.0Q158.7 34.5 158.8 40ZM153.7 40Q154.2 32.5 152.3 26.3Q160.1 33.1 159.9 40ZM160.2 40Q162.1 33.1 163.5 27.5Q168.8 33.8 166.2 40ZM167.4 40Q170.2 30.9 174.1 23.4Q176.7 31.7 172.6 40ZM173.1 40Q176.1 34.6 179.6 30.1Q184.2 35.1 179.9 40ZM173.8 40Q177.2 32.6 182.4 26.5Q184.9 33.2 179.6 40ZM179.6 40Q182.8 31.9 187.1 25.3Q191.0 32.7 186.2 40ZM188.1 40Q188.7 32.5 187.0 26.4Q194.4 33.2 194.1 40ZM191.6 40Q194.3 30.5 197.6 22.8Q201.5 31.4 197.6 40ZM192.8 40Q196.9 30.1 203.0 22.0Q205.9 31.0 199.8 40Z"
      />
      <path
        className="fill-green-ink"
        d="M0.4 40Q3.2 34.6 7.9 30.3Q8.3 35.1 4.0 40ZM9.3 40Q10.0 36.1 10.1 32.9Q13.3 36.5 12.5 40ZM13.8 40Q13.0 34.7 9.2 30.4Q16.1 35.2 17.8 40ZM21.8 40Q21.8 37.0 19.5 34.6Q26.0 37.3 26.4 40ZM26.4 40Q25.9 34.6 23.1 30.3Q28.5 35.1 29.6 40ZM33.6 40Q35.8 34.9 38.6 30.7Q41.4 35.3 38.2 40ZM42.8 40Q42.5 35.6 39.4 32.0Q46.7 36.0 47.6 40ZM45.8 40Q47.8 35.5 50.8 31.8Q52.4 35.9 49.4 40ZM54.6 40Q56.2 35.5 57.7 31.9Q61.5 35.9 59.2 40ZM59.4 40Q62.4 36.0 67.3 32.7Q68.7 36.4 64.0 40ZM65.3 40Q66.9 34.4 68.1 29.9Q72.4 34.9 70.3 40ZM74.8 40Q76.0 36.6 76.8 33.8Q80.5 36.9 78.8 40ZM81.2 40Q82.8 37.2 83.9 34.8Q88.3 37.4 86.2 40ZM87.2 40Q88.4 34.6 89.2 30.2Q93.0 35.1 91.4 40ZM95.8 40Q96.6 37.0 96.6 34.6Q100.9 37.3 99.8 40ZM104.3 40Q105.3 34.2 105.7 29.5Q109.1 34.7 107.9 40ZM105.6 40Q108.7 35.8 113.5 32.4Q114.9 36.2 110.2 40ZM115.1 40Q116.6 36.2 118.5 33.1Q120.7 36.5 118.5 40ZM123.9 40Q123.3 36.8 119.5 34.2Q127.0 37.1 128.5 40ZM126.4 40Q127.0 36.5 126.1 33.6Q131.3 36.8 130.8 40ZM134.7 40Q136.6 35.2 139.5 31.3Q140.8 35.6 137.9 40ZM139.9 40Q139.7 35.6 137.5 31.9Q142.7 36.0 143.5 40ZM149.0 40Q149.8 35.8 149.7 32.4Q153.7 36.2 152.8 40ZM155.9 40Q157.5 36.7 159.4 34.0Q161.6 37.0 159.3 40ZM162.6 40Q164.5 35.5 166.6 31.8Q170.0 35.9 167.4 40ZM170.9 40Q173.5 36.5 177.4 33.6Q179.3 36.8 175.3 40ZM178.3 40Q181.1 36.2 186.0 33.1Q186.3 36.6 181.9 40ZM180.4 40Q180.3 34.0 177.7 29.0Q184.5 34.5 185.2 40ZM187.9 40Q187.3 34.9 184.1 30.6Q190.0 35.3 191.5 40ZM197.7 40Q197.5 35.9 194.8 32.5Q201.5 36.2 202.3 40Z"
      />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className="size-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
    >
      <path d="M4 1.5h5.5L12.5 4.5v10h-8.5z M9.5 1.5v3h3" />
    </svg>
  );
}
