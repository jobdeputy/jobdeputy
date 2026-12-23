import { useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * "47 tabs open" (#778): one browser window, the way a job hunt really looks late at night. The tabs
 * pile up, five résumé versions sit in the downloads bar and the form says the session expired.
 * Then the deputy waves his wand: the tabs fold into one, the downloads into the one tailored
 * résumé, and the page becomes the three roles that fit with where each application stands; then
 * it plays again. It starts when it reaches the screen; under reduced motion it shows the tidy end.
 */

type Phase = 'mess' | 'waiting' | 'tidy';

/** How long the mess builds, and how long it sits before he tidies it up. */
const BUILD_MS = 2600;
const WAIT_MS = 1200;
/** How long the tidy end holds before the story plays again. */
const HOLD_MS = 5000;
const FIRST_TABS = 6;
const MAX_TABS = 47;
/** Past this many tabs, only their icons show. */
const TITLED_TABS = 8;
const SHOWN_TABS = 12;
/** The tidy page's rows pop in one after another. */
const ROW_MS = 450;
const ROW_FROM = 500;

export function Intro() {
  const { intro } = copy.landing;
  const stage = useRef<HTMLDivElement>(null);
  const [started, setStarted] = useState(false);
  const [still, setStill] = useState(false);
  const [phase, setPhase] = useState<Phase>('mess');
  const [tabs, setTabs] = useState(FIRST_TABS);
  const [files, setFiles] = useState(0);
  const [rows, setRows] = useState(0);
  const total = intro.shortlist.rows.length;

  // Starts once on screen; under reduced motion it is simply tidy.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setPhase('tidy');
      setRows(total);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Plays only while on screen: off it, the loop waits where it is.
        setStarted(Boolean(entry?.isIntersecting));
      },
      { threshold: 0.4 },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [total]);

  // The mess builds: tabs climb to 47, the résumé versions land one by one.
  useEffect(() => {
    if (!started || still || phase !== 'mess') return;
    const begin = performance.now();
    let frame = 0;
    const step = () => {
      const done = Math.min(1, (performance.now() - begin) / BUILD_MS);
      setTabs(Math.round(FIRST_TABS + (MAX_TABS - FIRST_TABS) * done));
      setFiles(Math.ceil(done * intro.resumes.length));
      if (done < 1) frame = requestAnimationFrame(step);
      else setPhase('waiting');
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [started, still, phase, intro.resumes.length]);

  // Waiting for a tap; he tidies up himself after a while.
  useEffect(() => {
    if (phase !== 'waiting' || !started) return;
    const timer = setTimeout(() => setPhase('tidy'), WAIT_MS);
    return () => clearTimeout(timer);
  }, [phase, started]);

  // Tidy: the rows pop in one after another.
  useEffect(() => {
    if (phase !== 'tidy' || still) return;
    setRows(0);
    const timers = Array.from({ length: total }, (_, index) =>
      setTimeout(() => setRows(index + 1), ROW_FROM + index * ROW_MS),
    );
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, [phase, still, total]);

  // Then it plays again, from the mess.
  useEffect(() => {
    if (phase !== 'tidy' || still || !started) return;
    const timer = setTimeout(
      () => {
        setTabs(FIRST_TABS);
        setFiles(0);
        setRows(0);
        setPhase('mess');
      },
      ROW_FROM + total * ROW_MS + HOLD_MS,
    );
    return () => clearTimeout(timer);
  }, [phase, still, total, started]);

  const tidy = phase === 'tidy';
  const thought = tidy ? 2 : phase === 'waiting' ? 1 : 0;
  const pose: PandaPose = phase === 'mess' ? 'pending' : 'magic';
  const shown = Math.min(tabs, SHOWN_TABS);
  const titled = tabs <= TITLED_TABS;

  return (
    <section aria-labelledby="intro-title" className="bg-paper px-[21px] py-6 sm:px-6 sm:py-8">
      <h2
        id="intro-title"
        className="mx-auto max-w-[900px] text-center font-display text-[clamp(1.875rem,5vw,2.5rem)] leading-[1.1] tracking-[-0.03em] text-balance"
      >
        {intro.title}
      </h2>
      <p className="mx-auto mt-3.5 max-w-[680px] text-center text-base leading-normal text-pretty text-ink/65 sm:text-lg">
        {intro.line}
      </p>
      <p className="sr-only">{intro.summary}</p>

      <div
        ref={stage}
        className="mx-auto mt-6 grid max-w-[1000px] items-center gap-4 sm:mt-8 sm:grid-cols-[1fr_180px]"
      >
        {/* The browser window. */}
        <div
          aria-hidden="true"
          className="overflow-hidden rounded-2xl border border-line-soft bg-white shadow-[0_24px_60px_rgba(55,48,36,0.12)]"
        >
          {/* Tab bar: titles while they fit, then only icons, as a real browser does. */}
          <div className="flex items-center gap-2 bg-paper-deep px-3 pt-2">
            <span className="flex shrink-0 gap-1.5 pb-2">
              <span className="size-2.5 rounded-full bg-orange" />
              <span className="size-2.5 rounded-full bg-sun" />
              <span className="size-2.5 rounded-full bg-green" />
            </span>
            <div className="flex min-w-0 flex-1 gap-px overflow-hidden">
              {tidy ? (
                <span className="relative isolate flex items-center gap-1.5 rounded-t-lg bg-white px-3 py-1.5 text-[0.6875rem] font-semibold text-ink">
                  {!still && <Magic />}
                  <img src="/jobdeputy-mark.svg" alt="" className="w-4" />
                  {intro.tabCalm}
                </span>
              ) : (
                Array.from({ length: shown }, (_, index) => {
                  const title = intro.tabs[index % intro.tabs.length] ?? '';
                  return (
                    <span
                      key={`${title}-${index < intro.tabs.length ? 'a' : 'b'}`}
                      className={cn(
                        'flex min-w-0 items-center gap-1 rounded-t-lg px-2 py-1.5 text-[0.625rem] font-semibold text-ink-soft',
                        index === 0 ? 'bg-white' : 'bg-white/50',
                        titled ? 'max-w-32' : 'max-w-7',
                      )}
                    >
                      <span
                        className={cn(
                          'grid size-3.5 shrink-0 place-items-center rounded-[4px] text-[0.5rem] font-bold text-white',
                          ICONS[index % ICONS.length],
                        )}
                      >
                        {title.charAt(0)}
                      </span>
                      {titled && <span className="truncate">{title}</span>}
                    </span>
                  );
                })
              )}
            </div>
            <span
              className={cn(
                'mb-2 shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold tabular-nums',
                tidy ? 'bg-green-soft text-ink' : 'bg-orange-soft text-danger-ink',
              )}
            >
              {intro.tabsOpen} {tidy ? 1 : tabs}
            </span>
          </div>
          <div className="border-b border-line-soft px-3 py-1.5">
            <span className="block truncate rounded-full bg-paper-deep px-3 py-1 text-[0.6875rem] text-ink-soft">
              {tidy ? intro.urlCalm : intro.url}
            </span>
          </div>

          {/* The page. */}
          <div className="relative h-[270px] p-4 sm:p-5">
            {tidy ? (
              <div className="grid gap-2">
                <p className="m-0 flex items-baseline justify-between gap-2 font-display text-lg text-ink">
                  {intro.shortlist.title}
                  <span className="font-sans text-xs text-ink-soft">{intro.shortlist.line}</span>
                </p>
                {intro.shortlist.rows.map((row, index) =>
                  index < rows ? (
                    <div
                      key={row.role}
                      className={cn(
                        'relative isolate flex items-center justify-between gap-3 rounded-xl border border-line-soft bg-white px-3 py-2 text-sm',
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
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-2.5 py-1 text-xs font-bold',
                          index === total - 1
                            ? 'bg-green-ink text-white'
                            : 'bg-green-soft text-ink',
                        )}
                      >
                        {intro.statuses[index]}
                      </span>
                    </div>
                  ) : (
                    <div key={row.role} className="h-[54px]" />
                  ),
                )}
                {rows >= total && (
                  <p className="m-0 pt-1 text-center font-display text-base text-green-ink">
                    {intro.ready}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid gap-2.5">
                <p className="m-0 font-display text-lg text-ink">{intro.form.title}</p>
                {intro.form.fields.slice(0, 3).map((field, index) => (
                  <span key={field.label} className="grid gap-1 text-xs font-semibold text-ink">
                    {field.label}
                    <span
                      className={cn(
                        'h-7 rounded-md border px-2 py-1 text-xs font-normal',
                        phase === 'waiting'
                          ? 'border-danger-ink/40 bg-orange-soft/40'
                          : 'border-line-soft',
                      )}
                    >
                      {index === 0 && phase === 'mess' ? field.value : ''}
                    </span>
                  </span>
                ))}
                {phase === 'waiting' && (
                  <p className="m-0 rounded-lg bg-orange-soft px-3 py-2 text-xs font-bold text-danger-ink">
                    {intro.form.expired}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Downloads: the résumé versions pile up, then only the tailored one. */}
          <div className="flex h-10 items-center gap-1.5 overflow-hidden border-t border-line-soft bg-paper-deep px-3">
            {tidy ? (
              <span className="relative isolate flex shrink-0 items-center gap-1 rounded-md border border-green/40 bg-green-soft px-2 py-1 text-[0.6875rem] font-semibold text-ink">
                {!still && <Magic />}
                {intro.fileTailored}
              </span>
            ) : (
              intro.resumes.slice(0, files).map((name) => (
                <span
                  key={name}
                  className="intro-pop shrink-0 rounded-md border border-line-soft bg-white px-2 py-1 text-[0.6875rem] font-semibold text-ink-soft"
                >
                  {name}
                </span>
              ))
            )}
          </div>
        </div>

        {/* The deputy, waving his wand at the window, his thought above him. */}
        <div className="grid justify-items-center gap-1">
          <p
            key={thought}
            aria-hidden="true"
            className="relative m-0 max-w-[190px] rounded-[22px] border border-line-soft bg-white px-3.5 py-2.5 text-center font-display text-sm text-ink italic shadow-sm motion-safe:animate-fade-in"
          >
            {intro.thoughts[thought]}
            {/* A thought, not a word said: two little bubbles trail down to him. */}
            <span className="absolute -bottom-3 left-[44%] size-2.5 rounded-full border border-line-soft bg-white" />
            <span className="absolute -bottom-5 left-[50%] size-1.5 rounded-full border border-line-soft bg-white" />
          </p>
          <div
            aria-hidden="true"
            data-shine={tidy ? 'a' : undefined}
            className="mx-auto mt-4 w-[120px] sm:w-[160px]"
          >
            {/* Mirrored: the wand in his paw towards the window, the bamboo on his other side. */}
            <span className="block -scale-x-100">
              <Panda pose={pose} alive={started && !still} />
            </span>
          </div>
        </div>
      </div>
    </section>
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
