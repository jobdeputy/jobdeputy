import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { useNightMode } from './day-night.tsx';
import { SectionHeading } from './section-heading.tsx';

/**
 * "47 tabs open" (#778, remade in #602): the deputy's spell. The job hunt's mess piles up around
 * him (job-site tabs, five résumé versions, an expired form, a counter climbing to 47) and jitters;
 * he raises his wand and it all spins into a swirl at its tip; out of it springs his own card,
 * ticking through the work as an agent does (read the tabs, kept the 3 that fit, tailored the
 * résumé, filled the forms); then the 3 roles pop in with sparkles and an Approve button waits for
 * your click. It plays while on screen and loops; under reduced motion it shows the finished card.
 * The choreography (the float, the swirl, the pop out of the wand) is in styles/intro.css.
 */

type Phase = 'mess' | 'cast' | 'work' | 'done';

/** How long the mess builds, sits, and how long the swirl takes. */
const BUILD_MS = 2400;
const SIT_MS = 900;
const CAST_MS = 1700;
/** The card's steps tick one after another, then the roles pop in. */
const STEP_MS = 560;
const ROW_MS = 360;
/** How long the finished card holds before the story plays again. */
const HOLD_MS = 4800;
const FIRST_TABS = 6;
/** Faded tabs filling the gaps around the 8 readable ones (with the chip, they make 47). */
const GHOSTS = 10;
const MAX_TABS = 47;

/**
 * Where each thing in the mess lands (laptops and up: left and top, % of the stage, and a tilt);
 * phones squeeze the same spots into the top of the stage.
 */
const SPOTS: readonly (readonly [number, number, number])[] = [
  [0, 0, -5],
  [10, 19, 4],
  [36, 2, 4],
  [72, 0, -3],
  [56, 20, -4],
  [2, 31, 5],
  [40, 31, -3],
  [72, 29, -6],
  [26, 47, 4],
  [52, 51, 3],
  [0, 59, -5],
  [10, 71, -3],
  [44, 76, 3],
  [70, 71, 6],
  /* Faded tabs filling the gaps, the rest of the 47 piling up. */
  [33, 21, 3],
  [80, 19, -4],
  [80, 48, 5],
  [82, 58, -3],
  [2, 49, -5],
  [24, 58, 4],
  [33, 67, -2],
  [0, 90, 3],
  [60, 90, -4],
  [78, 90, 2],
  /* "+29 more tabs", then the tab count last, in the middle of it all. */
  [30, 92, 3],
  [36, 43, -2],
];

/** A spot's place as CSS variables, for laptops (--x, --y) and phones (--mx, --my). */
function spot(index: number): CSSProperties {
  const [x, y, tilt] = SPOTS[index % SPOTS.length] ?? [0, 0, 0];
  return {
    '--x': `${x}%`,
    '--y': `${y}%`,
    '--mx': `${x * 0.78}%`,
    '--my': `${y}%`,
    '--tilt': `${tilt}deg`,
    // All of it sets off within half a second, so every piece reaches the wand before the card.
    '--d': `${index * 18}ms`,
    '--float': `${(index % 5) * -0.7}s`,
  } as CSSProperties;
}

export function Intro() {
  const night = useNightMode();
  const { intro } = copy.landing;
  const stage = useRef<HTMLDivElement>(null);
  const [started, setStarted] = useState(false);
  const [still, setStill] = useState(false);
  const [phase, setPhase] = useState<Phase>('mess');
  const [shown, setShown] = useState(0);
  const [tabs, setTabs] = useState(FIRST_TABS);
  const [steps, setSteps] = useState(0);
  const [rows, setRows] = useState(0);
  const total = intro.shortlist.rows.length;
  const stepCount = intro.steps.length;
  // Job pages and résumé versions land mixed together, as a real mess does; the count comes last.
  const tab = (index: number) => {
    const page = intro.tabs[index % intro.tabs.length] ?? intro.tabs[0];
    return { kind: 'tab' as const, title: page?.title ?? '', tab: page, index };
  };
  const file = (index: number) => ({
    kind: 'file' as const,
    title: intro.resumes[index % intro.resumes.length] ?? '',
    index,
  });
  const mess = [
    tab(0),
    file(0),
    tab(1),
    tab(2),
    file(1),
    tab(3),
    { kind: 'expired' as const, title: intro.form.expired, index: 0 },
    tab(4),
    file(2),
    tab(5),
    file(3),
    tab(6),
    file(4),
    tab(7),
    ...Array.from({ length: GHOSTS }, (_, index) => ({
      kind: 'ghost' as const,
      title: '',
      index,
    })),
    { kind: 'more' as const, title: intro.moreTabs, index: 0 },
    { kind: 'count' as const, title: intro.tabsOpen, index: 0 },
  ];

  // Starts once on screen, and waits off it; under reduced motion it is simply finished.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setPhase('done');
      setSteps(stepCount);
      setRows(total);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setStarted(Boolean(entry?.isIntersecting)),
      { threshold: 0.35 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [stepCount, total]);

  // The mess builds: things land one by one and the tab count climbs to 47; then it sits a moment.
  useEffect(() => {
    if (!started || still || phase !== 'mess') return;
    const begin = performance.now();
    let frame = 0;
    let sit = 0;
    const step = () => {
      const done = Math.min(1, (performance.now() - begin) / BUILD_MS);
      setShown(Math.ceil(done * mess.length));
      setTabs(Math.round(FIRST_TABS + (MAX_TABS - FIRST_TABS) * done));
      if (done < 1) frame = requestAnimationFrame(step);
      else sit = window.setTimeout(() => setPhase('cast'), SIT_MS);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(sit);
    };
  }, [started, still, phase, mess.length]);

  // The swirl, then his card springs out and ticks through the work, then the roles pop in.
  useEffect(() => {
    if (!started || still) return;
    const timers: number[] = [];
    const at = (ms: number, run: () => void) => timers.push(window.setTimeout(run, ms));
    if (phase === 'cast') at(CAST_MS, () => setPhase('work'));
    if (phase === 'work') {
      for (let n = 1; n <= stepCount; n++) at(n * STEP_MS, () => setSteps(n));
      for (let n = 1; n <= total; n++) at(stepCount * STEP_MS + n * ROW_MS, () => setRows(n));
      at(stepCount * STEP_MS + total * ROW_MS + 300, () => setPhase('done'));
    }
    if (phase === 'done')
      at(HOLD_MS, () => {
        setShown(0);
        setTabs(FIRST_TABS);
        setSteps(0);
        setRows(0);
        setPhase('mess');
      });
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [phase, started, still, stepCount, total]);

  const card = phase === 'work' || phase === 'done';
  const thought = card ? 2 : phase === 'cast' ? 1 : 0;
  // His wand from the start (no hourglass): he is about to fix the mess, not waiting on it.
  const pose: PandaPose = 'magic';
  // Each tick of his card bursts sparkles from the wand (styles/intro.css restarts it per value).
  const shine = phase === 'cast' ? 'a' : card ? ((steps + rows) % 2 === 0 ? 'a' : 'b') : undefined;

  return (
    <section aria-labelledby="intro-title" className="bg-paper px-[21px] py-6 sm:px-6 sm:py-8">
      <SectionHeading
        id="intro-title"
        eyebrow={intro.eyebrow}
        title={intro.title}
        body={intro.line}
      />
      <p className="sr-only">{intro.summary}</p>

      <div
        ref={stage}
        data-phase={phase}
        data-testid="intro-stage"
        className="intro-stage relative mx-auto mt-6 h-[880px] max-w-[1060px] sm:mt-8 sm:h-[780px] lg:h-[450px]"
      >
        {/* The mess: each thing floats and jitters where it landed, then spins into the wand. */}
        {/* Gone once the spell has taken it: it shows only while it piles up and spins in. */}
        {!still && (phase === 'mess' || phase === 'cast') && (
          // The clutter stays inside the card's own footprint: the card then takes its place.
          <div
            aria-hidden="true"
            className="intro-mess absolute top-0 left-0 h-[560px] w-full sm:h-[400px] lg:w-[66%]"
          >
            {mess.map((item, index) =>
              index < shown ? (
                <span
                  key={`${item.kind}-${item.index}`}
                  style={spot(index)}
                  className={cn(
                    'intro-item absolute top-(--my) left-(--mx) lg:top-(--y) lg:left-(--x)',
                    item.kind === 'count' && 'intro-count z-10',
                  )}
                >
                  <span className="intro-float block">
                    <MessItem item={item} tabs={tabs} />
                  </span>
                </span>
              ) : null,
            )}
          </div>
        )}

        {/* The swirl at the wand's tip while the mess goes in. */}
        {/* It lingers and fades as his card grows out of it, so nothing pops. */}
        {(phase === 'cast' || (phase === 'work' && steps < 2)) && !still && (
          <span
            aria-hidden="true"
            className={cn(
              'intro-vortex pointer-events-none absolute',
              phase === 'work' && 'intro-vortex-out',
            )}
          >
            <span className="intro-vortex-ring absolute inset-0 rounded-full" />
            <span className="intro-vortex-ring intro-vortex-ring-2 absolute inset-[18%] rounded-full" />
          </span>
        )}

        {/* His card: springs out of the wand, ticks through the work, then the roles. */}
        {card && (
          <div
            aria-hidden="true"
            className={cn(
              'absolute inset-x-0 top-0 grid gap-2 rounded-2xl border border-line-soft bg-white p-4 shadow-[0_24px_60px_rgba(55,48,36,0.14)] lg:top-[2%] lg:right-auto lg:left-0 lg:w-[66%]',
              !still && 'intro-spring',
            )}
          >
            <p className="m-0 flex items-center justify-between gap-2 text-sm font-semibold text-ink">
              <span className="flex items-center gap-2">
                <img
                  src={night ? '/jobdeputy-mark-light.svg' : '/jobdeputy-mark.svg'}
                  alt=""
                  className="w-5"
                />
                {intro.agentTitle}
              </span>
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-xs font-bold',
                  phase === 'done' ? 'bg-green-soft text-ink' : 'bg-sun-soft text-ink',
                )}
              >
                {phase === 'done' ? intro.statusDone : intro.status}
              </span>
            </p>
            <ol className="m-0 grid list-none grid-cols-2 gap-x-3 gap-y-1 p-0 text-xs text-ink-soft sm:text-[0.8125rem]">
              {intro.steps.map((label, index) => (
                <li
                  key={label}
                  className={cn(
                    'flex items-center gap-1.5 transition-opacity duration-300',
                    index < steps ? 'opacity-100' : 'opacity-35',
                  )}
                >
                  <span
                    className={cn(
                      'grid size-4 shrink-0 place-items-center rounded-full text-[0.625rem] font-bold',
                      index < steps ? 'bg-green text-white' : 'border border-line text-transparent',
                    )}
                  >
                    ✓
                  </span>
                  {fillTabs(label)}
                </li>
              ))}
            </ol>
            <p className="m-0 flex items-baseline justify-between gap-2 border-t border-line-soft pt-2.5 font-display text-lg text-ink">
              {intro.shortlist.title}
              <span className="font-sans text-xs text-ink-soft">{intro.shortlist.line}</span>
            </p>
            <p className="-mt-1.5 m-0 text-xs text-ink-soft">{intro.tracking}</p>
            {intro.shortlist.rows.map((row, index) =>
              index < rows ? (
                <div
                  key={row.role}
                  className={cn(
                    'relative isolate grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-xl border border-line-soft bg-white px-3 py-1.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]',
                    !still && 'intro-pop',
                  )}
                >
                  {!still && <Magic />}
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-ink">{row.role}</span>
                    <span className="block truncate text-xs text-ink-soft">
                      {row.company} · {row.fit}
                    </span>
                  </span>
                  {/* In the middle: the résumé tailored for this role, and when it went. */}
                  <span className="col-span-2 row-start-2 flex min-w-0 items-center gap-1.5 justify-self-start rounded-lg border border-line-soft bg-paper px-2 py-1 sm:col-span-1 sm:col-start-2 sm:row-start-1 sm:justify-self-center">
                    <span className="grid h-5 w-4 shrink-0 place-items-center rounded-[3px] bg-danger-ink/80 text-[0.4375rem] font-bold text-white">
                      PDF
                    </span>
                    <span className="grid min-w-0 leading-tight">
                      <span className="truncate text-[0.6875rem] font-semibold text-ink">
                        {row.resume}
                      </span>
                      <span className="text-[0.625rem] text-ink-soft">{row.sent}</span>
                    </span>
                  </span>
                  <span
                    className={cn(
                      'col-start-2 row-start-1 shrink-0 justify-self-end rounded-full px-2.5 py-1 text-xs font-bold sm:col-start-3',
                      index === total - 1 ? 'bg-green-ink text-white' : 'bg-green-soft text-ink',
                    )}
                  >
                    {intro.statuses[index]}
                  </span>
                </div>
              ) : (
                <div key={row.role} className="h-[86px] sm:h-[52px]" />
              ),
            )}
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 pt-1 transition-opacity duration-500',
                phase === 'done' ? 'opacity-100' : 'opacity-0',
              )}
            >
              <span className="font-display text-base text-green-ink">{intro.ready}</span>
              <span className="relative inline-flex">
                {!still && phase === 'done' && (
                  <span className="absolute inset-0 rounded-full bg-green/40 motion-safe:animate-ping" />
                )}
                <span className="relative rounded-full bg-ink px-3.5 py-1.5 text-xs font-bold text-paper">
                  {intro.approve}
                </span>
              </span>
            </div>
          </div>
        )}

        {/* The deputy, wand towards the mess, his thought above him. */}
        <div className="absolute right-[4%] bottom-0 grid w-[190px] justify-items-center gap-1 lg:top-[6%] lg:right-0 lg:bottom-auto lg:w-[270px]">
          <p
            key={thought}
            aria-hidden="true"
            className="relative m-0 max-w-[200px] rounded-[22px] border border-line-soft bg-white px-3.5 py-2.5 text-center font-display text-sm text-ink italic shadow-sm motion-safe:animate-fade-in"
          >
            {intro.thoughts[thought]}
            <span className="absolute -bottom-3 left-[44%] size-2.5 rounded-full border border-line-soft bg-white" />
            <span className="absolute -bottom-5 left-[50%] size-1.5 rounded-full border border-line-soft bg-white" />
          </p>
          <div
            aria-hidden="true"
            data-shine={shine}
            className={cn(
              'mx-auto mt-4 w-[150px] lg:w-[230px]',
              phase === 'cast' && !still && 'intro-cast',
            )}
          >
            {/* Mirrored: the wand in his paw towards the mess, the bamboo on his other side. */}
            <span className="block -scale-x-100">
              <Panda pose={pose} alive={started && !still} />
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

/** A step's words with the tab count in them. */
function fillTabs(label: string) {
  return label.replace('{tabs}', String(MAX_TABS));
}

/** One thing in the mess: a job-site tab, a résumé version, the expired form, or the tab count. */
function MessItem({
  item,
  tabs,
}: {
  item: {
    kind: 'tab' | 'file' | 'expired' | 'ghost' | 'more' | 'count';
    title: string;
    index: number;
    tab?: (typeof copy.landing.intro.tabs)[number];
  };
  tabs: number;
}) {
  if (item.kind === 'tab' && item.tab) {
    const { site, meta, flag } = item.tab;
    // A real browser tab with the page open under it: the site's icon, the job, its details.
    return (
      <span className="intro-tilt block w-[140px] overflow-hidden rounded-lg border border-line-soft bg-white shadow-[0_8px_20px_rgba(55,48,36,0.12)] sm:w-[172px]">
        <span className="flex items-center gap-1.5 bg-paper-deep px-2 py-1 text-[0.5625rem] font-semibold text-ink-soft sm:text-[0.625rem]">
          {flag === 'loading' ? (
            <span className="size-3 shrink-0 animate-spin rounded-full border-2 border-line border-t-blue" />
          ) : (
            <span
              className={cn(
                'grid size-3.5 shrink-0 place-items-center rounded-[3px] text-[0.5rem] font-bold text-white',
                ICONS[item.index % ICONS.length],
              )}
            >
              {site.charAt(0)}
            </span>
          )}
          <span className="truncate">{site}</span>
          <span className="ms-auto text-ink/30">×</span>
        </span>
        <span className="grid gap-0.5 px-2 py-1.5">
          <span className="truncate text-[0.6875rem] font-semibold text-ink sm:text-xs">
            {item.title}
          </span>
          <span className="flex items-center justify-between gap-1 text-[0.5625rem] text-ink-soft sm:text-[0.625rem]">
            <span className="truncate">{meta}</span>
            {flag && flag !== 'loading' && (
              <span
                className={cn(
                  'shrink-0 rounded-full px-1.5 py-px font-bold',
                  flag === 'Applied?'
                    ? 'bg-orange-soft text-danger-ink'
                    : flag === 'Easy Apply'
                      ? 'bg-blue/15 text-ink'
                      : flag === 'Saved'
                        ? 'bg-paper-deep text-ink'
                        : 'bg-danger-ink text-white',
                )}
              >
                {flag}
              </span>
            )}
          </span>
        </span>
      </span>
    );
  }
  if (item.kind === 'file')
    return (
      <span className="intro-tilt flex items-center gap-1.5 rounded-md border border-line-soft bg-paper-deep px-2 py-1 text-[0.625rem] font-semibold text-ink-soft shadow-[0_6px_16px_rgba(55,48,36,0.10)] sm:text-[0.6875rem]">
        <span className="grid h-4 w-3 place-items-center rounded-[2px] bg-danger-ink/80 text-[0.4375rem] font-bold text-white">
          PDF
        </span>
        {item.title}
      </span>
    );
  if (item.kind === 'ghost')
    // A tab too many to read: just its site's icon and a faded title, filling the gaps.
    return (
      <span className="intro-tilt intro-ghost flex h-[30px] w-[104px] items-center gap-1.5 rounded-md border border-line-soft bg-white/75 px-2 opacity-80 shadow-[0_4px_10px_rgba(55,48,36,0.08)] sm:w-[110px]">
        <span className={cn('size-3 shrink-0 rounded-[3px]', ICONS[item.index % ICONS.length])} />
        <span className="h-1.5 flex-1 rounded-full bg-ink/15" />
        <span className="text-[0.5625rem] text-ink/30">×</span>
      </span>
    );
  if (item.kind === 'more')
    return (
      <span className="intro-tilt block rounded-full border border-line-soft bg-white px-3 py-1 text-[0.6875rem] font-bold whitespace-nowrap text-ink-soft shadow-[0_6px_16px_rgba(55,48,36,0.10)] sm:text-xs">
        {item.title}
      </span>
    );
  if (item.kind === 'expired')
    return (
      <span className="intro-tilt intro-shake block rounded-lg bg-orange-soft px-3 py-1.5 text-[0.6875rem] font-bold text-danger-ink shadow-[0_6px_16px_rgba(55,48,36,0.10)]">
        {item.title}
      </span>
    );
  return (
    <span className="intro-tilt block rounded-full border-2 border-danger-ink/30 bg-orange-soft px-4 py-2 text-base font-bold whitespace-nowrap text-danger-ink tabular-nums shadow-[0_12px_28px_rgba(55,48,36,0.18)] sm:text-lg">
      {item.title} {tabs}
    </span>
  );
}

/** The tabs' little site icons. */
const ICONS = ['bg-blue', 'bg-orange', 'bg-green-ink', 'bg-ink', 'bg-danger-ink'] as const;

/** The magic landing: a soft glow and five sparkles bursting around what it touched. */
function Magic() {
  return (
    <span className="pointer-events-none absolute -inset-6 -z-10">
      <span className="intro-magic absolute inset-0 rounded-full bg-[radial-gradient(circle,var(--color-sun-soft),transparent_70%)]" />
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
  [50, 2, 'fill-sun'],
] as const;
