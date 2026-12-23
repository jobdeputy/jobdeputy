import { fill } from '@jobdeputy/shared/text';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';

/**
 * "47 tabs open": one real night of job hunting, in one browser window, in four acts, played on a
 * loop while the section is on screen.
 * 1. The mess: the tab bar fills to 47 past midnight, a form's session expires, résumé versions pile
 *    up in the downloads bar and a rejection arrives.
 * 2. The deputy steps in: he slides in, raises his wand, and the 47 tabs collapse into the 3 roles
 *    that fit; the downloads clear to one tailored file.
 * 3. The work, on real screens: the résumé takes the job's keywords while its ATS match climbs, the
 *    form fills field by field, and then your pointer clicks Submit (you always do).
 * 4. The calm: the application moves to Interview, the invitation arrives, one tab is left, and he
 *    says goodnight.
 * Under reduced motion it shows the calm end. The stage is decorative: screen readers get one
 * sentence (the summary).
 */

/** The beats, in ms from the start of the loop. */
const AT = {
  // Act 1: the mess.
  expired: 1300,
  files: [1700, 2300, 2900],
  rejection: 3100,
  // Act 2: the deputy.
  deputy: 4300,
  wand: 5300,
  // Act 3: the work.
  resume: 6600,
  keywords: [7000, 7500, 8000],
  scoreFrom: 7000,
  scoreTo: 8400,
  form: 9000,
  fields: [9300, 9700, 10_100, 10_500],
  pointer: 11_000,
  click: 11_700,
  // Act 4: the calm.
  calm: 12_500,
  /** The tracker's columns pop in one by one, each with its magic, then the card, then the line. */
  columns: [12_900, 13_600, 14_300],
  card: 15_000,
  moved: 15_800,
  ready: 16_500,
  invite: 17_200,
  goodnight: 17_900,
  end: 18_700,
} as const;
/** The tab bar fills from 1 to 47 tabs over act 1. */
const TABS_FROM = 200;
const TABS_UNTIL = 3600;
const MAX_TABS = 47;
const TABS_AT = [TABS_FROM, TABS_FROM + 1400, TABS_FROM + 2800] as const;
const CLOCK_AT = [0, 2400, AT.calm] as const;
const SCORE = [62, 87] as const;
const TICK_MS = 100;
/** The story's pace: story time runs at this share of real time, so each beat can be read. */
const PACE = 0.6;
/** When his magic lands: the tabs collapse, the résumé and the form start, then the calm. */
const MAGIC_AT = [AT.wand, AT.resume, AT.form, ...AT.columns, AT.card, AT.ready] as const;
/** In act 1 you start typing your name here, before the session expires. */
const TYPING_FROM = 400;
/** Typing speed: one character every CHAR_MS. */
const CHAR_MS = 28;
/** How many characters of `value` are typed `elapsed` ms after typing starts. */
const typed = (value: string, elapsed: number) =>
  Math.max(0, Math.min(value.length, Math.floor(elapsed / CHAR_MS)));
/** How long the calm end holds before the night starts again. */
const HOLD_MS = 7000;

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
      { threshold: 0.35 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setT((now) => (now >= AT.end + HOLD_MS ? 0 : now + TICK_MS * PACE));
    }, TICK_MS);
    return () => window.clearInterval(timer);
  }, [playing]);

  const step = (at: readonly number[]) => Math.max(0, at.filter((start) => t >= start).length - 1);
  const act = t < AT.deputy ? 1 : t < AT.resume ? 2 : t < AT.calm ? 3 : 4;
  const collapsed = t >= AT.wand;
  const tabCount = collapsed
    ? 1
    : Math.max(
        1,
        Math.min(MAX_TABS, Math.round(((t - TABS_FROM) / (TABS_UNTIL - TABS_FROM)) * MAX_TABS)),
      );
  const score = Math.round(
    SCORE[0] +
      (SCORE[1] - SCORE[0]) *
        Math.min(1, Math.max(0, (t - AT.scoreFrom) / (AT.scoreTo - AT.scoreFrom))),
  );
  // He waits with the hourglass while the mess piles up, then works with his wand raised.
  const pose: PandaPose = t < AT.deputy ? 'pending' : 'magic';
  /** Each time his magic lands, the wand flicks at it and bursts (styles/intro.css: a, then b). */
  const shines = MAGIC_AT.filter((at) => t >= at).length;
  const shine = shines === 0 ? undefined : shines % 2 === 1 ? 'a' : 'b';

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
        className="relative mx-auto mt-4 grid max-w-[1040px] gap-3 p-2 pt-24 sm:mt-6 sm:grid-cols-[1fr_200px] sm:items-end sm:p-6"
      >
        {/* The browser window: one night's screen. */}
        <div className="relative flex h-[440px] min-w-0 flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-[0_20px_50px_rgba(55,48,36,0.14)] sm:h-[460px]">
          {/* The tab bar, filling until the tabs are too small to read. */}
          <div className="flex items-center gap-2 border-b border-line-soft bg-paper-deep px-3 pt-2">
            <span className="flex shrink-0 gap-1.5 pb-2">
              <span className="size-2.5 rounded-full bg-orange" />
              <span className="size-2.5 rounded-full bg-sun" />
              <span className="size-2.5 rounded-full bg-green" />
            </span>
            <div className="flex min-w-0 flex-1 items-end gap-px overflow-hidden">
              {collapsed ? (
                <Tab wide>{intro.tabCalm}</Tab>
              ) : (
                Array.from({ length: tabCount }, (_, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the tabs are a fixed, ordered row.
                  <Tab key={index} squeeze={tabCount} index={index}>
                    {intro.tabs[index % intro.tabs.length] ?? ''}
                  </Tab>
                ))
              )}
            </div>
            <span
              className={cn(
                'mb-1.5 hidden shrink-0 rounded-full px-2 py-0.5 text-[0.6875rem] font-bold whitespace-nowrap tabular-nums sm:inline',
                collapsed ? 'bg-green-soft text-ink' : 'bg-white text-danger-ink',
              )}
            >
              {intro.tabsOpen} {collapsed ? '1' : intro.tabCounts[step(TABS_AT)]}
            </span>
            <span className="mb-1.5 shrink-0 rounded-full bg-ink px-2 py-0.5 text-[0.6875rem] font-bold text-paper tabular-nums">
              {intro.clock[step(CLOCK_AT)]}
            </span>
          </div>
          {/* The address bar. */}
          <div className="flex items-center gap-2 border-b border-line-soft px-3 py-1.5">
            <span className="h-5 flex-1 truncate rounded-full bg-paper-deep px-3 text-[0.6875rem] leading-5 text-ink-soft">
              {act === 4 ? intro.urlCalm : intro.url}
            </span>
          </div>

          {/* The page: a different scene per act. */}
          <div className="relative min-h-0 flex-1 overflow-hidden">
            {/* The mess stays until the wand: then the tabs become the shortlist. */}
            <Scene on={t < AT.wand}>
              <ApplyForm t={t} mess />
            </Scene>
            <Scene on={act === 2 && collapsed}>
              <span className="relative isolate block">
                <Magic />
                <Shortlist />
              </span>
            </Scene>
            <Scene on={act === 3}>
              {/* Side by side from sm up; on phones the form takes over from the résumé. */}
              <div className="grid h-full gap-3 sm:grid-cols-2">
                <div className={cn(t >= AT.form && 'hidden sm:block')}>
                  <Resume t={t} score={score} />
                </div>
                {t >= AT.form && <ApplyForm t={t} />}
              </div>
            </Scene>
            <Scene on={act === 4}>
              <Tracker t={t} />
            </Scene>

            {/* Your pointer: the deputy fills, you click Submit. */}
            {act === 3 && t >= AT.pointer && (
              <span
                className={cn(
                  'absolute right-[12%] bottom-[8%] z-20 grid sm:right-[5%] sm:bottom-[3%] justify-items-start transition-transform duration-700 ease-(--ease-settle) motion-reduce:transition-none',
                  t >= AT.pointer + 300 ? 'translate-0' : 'translate-x-16 translate-y-10',
                )}
              >
                <svg
                  viewBox="0 0 16 22"
                  aria-hidden="true"
                  className={cn(
                    'w-4 drop-shadow transition-transform',
                    t >= AT.click && t < AT.click + 300 && 'scale-90',
                  )}
                >
                  <path
                    d="M1 1 L1 17 L5 13 L8 20 L11 19 L8 12 L14 12 Z"
                    className="fill-ink stroke-white"
                    strokeWidth="1.2"
                  />
                </svg>
                <span className="mt-1 rounded-full bg-ink px-2 py-0.5 text-[0.625rem] font-bold whitespace-nowrap text-paper">
                  {intro.form.yourClick}
                </span>
              </span>
            )}

            {/* Mail, sliding in at the top right: a rejection in act 1, the invitation in act 4. */}
            <Toast on={t < AT.wand && t >= AT.rejection} tone="danger">
              <strong className="block text-ink">{intro.rejection.subject}</strong>
              {intro.rejection.line}
            </Toast>
            <Toast on={act === 4 && t >= AT.invite} tone="green" bottom>
              <strong className="block text-ink">
                {intro.invite.subject} · {intro.invite.from}
              </strong>
              {intro.invite.line}
            </Toast>
          </div>

          {/* The downloads bar: résumé versions pile up, then one tailored file. */}
          <div className="flex min-h-9 items-center gap-2 overflow-hidden border-t border-line-soft bg-paper-deep px-3 py-1.5">
            {collapsed ? (
              <span className="relative isolate">
                {t < AT.wand + 1400 && <Magic />}
                <File good>{intro.fileTailored}</File>
              </span>
            ) : (
              intro.files.map((name, index) =>
                t >= (AT.files[index] ?? AT.end) ? <File key={name}>{name}</File> : null,
              )
            )}
          </div>

          {/* The wand: the tab bar collapses under a burst of light. */}
          {t >= AT.wand && t < AT.wand + 700 && (
            <span className="pointer-events-none absolute inset-x-0 top-0 h-12 bg-[radial-gradient(ellipse_at_50%_50%,color-mix(in_srgb,var(--color-sun)_60%,transparent),transparent_70%)]" />
          )}
        </div>

        {/* The deputy: slides in at act 2 (into the top corner on phones), and stays. */}
        <div
          className={cn(
            'absolute top-0 right-4 grid w-[78px] justify-items-center gap-1 transition-[translate,opacity] duration-700 ease-(--ease-settle) motion-reduce:transition-none sm:static sm:w-auto',
            // There from the start, set back and waiting while the mess piles up; he steps forward at act 2.
            t >= AT.deputy ? 'translate-y-0' : 'translate-y-3',
          )}
        >
          <span
            className={cn(
              'hidden rounded-full bg-ink px-2.5 py-1 text-[0.6875rem] font-bold whitespace-nowrap text-paper transition-opacity duration-500 sm:inline',
              t < AT.deputy && 'opacity-0',
            )}
          >
            <span
              className={cn(
                'me-1 inline-block size-1.5 rounded-full align-middle',
                act === 4 ? 'bg-green' : 'bg-sun motion-safe:animate-pulse',
              )}
            />
            {act === 4 ? intro.statusDone : intro.status}
          </span>
          {/* Mirrored, as in the story before: the wand in his left paw (towards the screen), the
              bamboo on his right. */}
          <div data-shine={shine} className="-scale-x-100 motion-safe:animate-ats-bob">
            <Panda
              pose={pose}
              alive={playing}
              className={cn(
                'w-full transition-transform duration-300 ease-(--ease-spring) sm:w-[170px]',
                // A hop and a lean as he waves the wand.
                t >= AT.wand - 200 && t < AT.wand + 400 && '-translate-y-3 rotate-6 scale-105',
                t >= AT.click && t < AT.click + 500 && '-translate-y-2 -rotate-3',
              )}
            />
          </div>
          <p
            className={cn(
              'm-0 hidden rounded-2xl border border-line-soft bg-white px-3 py-2 text-center font-display text-sm italic shadow-sm transition-opacity duration-500 sm:block',
              t >= AT.goodnight ? 'opacity-100' : 'opacity-0',
            )}
          >
            {intro.goodnight}
          </p>
        </div>
      </div>
    </section>
  );
}

/** One scene of the page, faded in for its act. */
function Scene({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'absolute inset-3 transition-[opacity,translate] duration-500 ease-(--ease-settle) motion-reduce:transition-none sm:inset-5',
        on ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-2 opacity-0',
      )}
    >
      {on && children}
    </div>
  );
}

/** A browser tab, as browsers draw them: a site icon and a title; past a dozen, the icon alone. */
function Tab({
  children,
  squeeze = 1,
  wide = false,
  index = 0,
}: {
  children: string;
  squeeze?: number;
  wide?: boolean;
  /** Which site icon colour it gets. */
  index?: number;
}) {
  const iconOnly = !wide && squeeze > 12;
  return (
    <span
      className={cn(
        'flex h-7 min-w-0 items-center gap-1.5 rounded-t-lg border border-b-0 border-line-soft bg-white text-[0.6875rem] text-ink',
        wide ? 'max-w-[220px] flex-none px-2.5 font-semibold' : 'flex-1',
        iconOnly ? 'justify-center px-0' : 'px-2',
      )}
      style={wide ? undefined : { maxWidth: `${Math.max(14, 160 - squeeze * 6)}px` }}
    >
      {wide ? (
        // JobDeputy's own tab: its mark.
        <img src="/jobdeputy-mark.svg" alt="" className="w-5 shrink-0" />
      ) : (
        <span
          className={cn(
            'grid size-3.5 shrink-0 place-items-center rounded-[4px] text-[0.5rem] font-bold text-white',
            ICONS[index % ICONS.length],
          )}
        >
          {children.charAt(0)}
        </span>
      )}
      {!iconOnly && <span className="truncate">{children}</span>}
    </span>
  );
}

/** The tabs' site icon colours, from the brand's own. */
const ICONS = [
  'bg-blue',
  'bg-orange',
  'bg-green',
  'bg-ink-soft',
  'bg-green-ink',
  'bg-danger-ink',
] as const;

/** A file in the downloads bar. */
function File({ children, good = false }: { children: ReactNode; good?: boolean }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-[0.6875rem] font-semibold whitespace-nowrap',
        good ? 'border-green/40 bg-green-soft text-ink' : 'border-line bg-white text-ink',
      )}
    >
      <svg
        viewBox="0 0 12 14"
        aria-hidden="true"
        className="w-2.5"
        fill="none"
        stroke="currentColor"
      >
        <path d="M2 1h5l3 3v9H2z" />
      </svg>
      {children}
    </span>
  );
}

/** Mail sliding in at the top right of the page. */
function Toast({
  on,
  tone,
  bottom = false,
  children,
}: {
  on: boolean;
  tone: 'danger' | 'green';
  /** At the bottom right instead (the invitation: clear of the tracker's columns). */
  bottom?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'absolute right-3 z-10 w-[230px] max-w-[calc(100%-1.5rem)] rounded-xl border-l-4 bg-white p-3 text-[0.75rem] leading-snug text-ink-soft shadow-lg transition-[opacity,translate] duration-500 ease-(--ease-settle) motion-reduce:transition-none',
        tone === 'danger' ? 'border-l-danger-ink' : 'border-l-green',
        bottom ? 'bottom-3' : 'top-3',
        on ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-6 opacity-0',
      )}
    >
      {children}
    </div>
  );
}

/** The application form: empty and expired in the mess; filled field by field in act 3. */
function ApplyForm({ t, mess = false }: { t: number; mess?: boolean }) {
  const { form } = copy.landing.intro;
  const sent = !mess && t >= AT.click;
  return (
    <div className="grid h-full content-start gap-2 rounded-xl border border-line-soft bg-white p-3 sm:p-4">
      <span className="font-display text-lg leading-tight text-ink">{form.title}</span>
      {mess && t >= AT.expired && (
        <span className="rounded-lg bg-danger-ink/10 px-2.5 py-1.5 text-[0.75rem] font-semibold text-danger-ink">
          {form.expired}
        </span>
      )}
      {form.fields.map((field, index) => {
        // Act 3: each field types itself in. Act 1: you start typing your name, then the
        // session expires and wipes it.
        const typedFrom = mess
          ? index === 0
            ? TYPING_FROM
            : AT.end
          : (AT.fields[index] ?? AT.end);
        const shown = mess && t >= AT.expired ? 0 : typed(field.value, t - typedFrom);
        const filled = !mess && shown === field.value.length;
        return (
          <span key={field.label} className="grid gap-0.5">
            <span className="text-[0.6875rem] font-semibold text-ink">{field.label}</span>
            <span
              className={cn(
                'h-6 truncate rounded-md border px-2 text-[0.6875rem] leading-6',
                filled ? 'border-green/50 bg-green-soft/40 text-ink' : 'border-line text-ink',
                mess && t >= AT.expired && 'border-danger-ink/40',
              )}
            >
              {field.value.slice(0, shown)}
              {shown > 0 && shown < field.value.length && (
                <span className="ms-px inline-block h-3 w-px translate-y-0.5 bg-ink motion-safe:animate-pulse" />
              )}
            </span>
          </span>
        );
      })}
      <span
        className={cn(
          'mt-1 justify-self-end rounded-full px-3.5 py-1.5 text-[0.75rem] font-bold transition-colors',
          // In the mess it can't be pressed: drawn disabled, still readable.
          mess
            ? 'bg-paper-deep text-ink-soft'
            : sent
              ? 'bg-green-ink text-white'
              : 'bg-ink text-paper',
          !mess && !sent && t >= AT.pointer && 'ring-4 ring-green-wash',
        )}
      >
        {sent ? `✓ ${form.sent}` : form.submit}
      </span>
    </div>
  );
}

/** Act 2: the 47 tabs, read and narrowed to 3 roles that fit. */
function Shortlist() {
  const { shortlist } = copy.landing.intro;
  return (
    <div className="mx-auto grid max-w-[460px] gap-2 rounded-xl border border-line-soft bg-white p-4 shadow-sm">
      <span className="flex items-baseline justify-between gap-2">
        <span className="font-display text-xl text-ink">{shortlist.title}</span>
        <span className="text-[0.75rem] text-ink-soft">{shortlist.line}</span>
      </span>
      {shortlist.rows.map((row, index) => (
        <span
          key={row.role}
          className="flex items-center justify-between gap-2 border-t border-line-soft pt-2 text-[0.8125rem] motion-safe:animate-fade-in"
          style={{ animationDelay: `${index * 180}ms`, animationFillMode: 'both' }}
        >
          <span>
            <strong className="block text-ink">{row.role}</strong>
            <span className="text-ink-soft">{row.company}</span>
          </span>
          <span className="rounded-full bg-green-soft px-2 py-0.5 text-[0.75rem] font-bold text-ink">
            {row.fit}
          </span>
        </span>
      ))}
    </div>
  );
}

/** Act 3: the résumé takes the job's keywords while its ATS match climbs. */
function Resume({ t, score }: { t: number; score: number }) {
  const { resume } = copy.landing.intro;
  return (
    <div className="grid content-start gap-2 rounded-xl border border-line-soft bg-white p-3 sm:p-4">
      <span className="flex items-center justify-between gap-2">
        <span className="font-display text-lg leading-tight text-ink">{resume.title}</span>
        <span className="grid justify-items-end">
          <span className="font-display text-2xl leading-none text-green-ink tabular-nums">
            {fill(resume.score, { n: String(score) })}
          </span>
          <span className="text-[0.625rem] font-bold tracking-[0.06em] text-ink-soft uppercase">
            {resume.label}
          </span>
        </span>
      </span>
      {resume.lines.map((line) => (
        <span key={line} className="text-[0.75rem] text-ink-soft">
          {line}
        </span>
      ))}
      <span className="h-1.5 w-full rounded-full bg-paper-deep" />
      <span className="h-1.5 w-4/5 rounded-full bg-paper-deep" />
      <span className="flex flex-wrap gap-1.5">
        {resume.keywords.map((word, index) => (
          <span
            key={word}
            className={cn(
              'rounded-full bg-sun-soft px-2 py-0.5 text-[0.6875rem] font-bold text-ink transition-opacity duration-300',
              t >= (AT.keywords[index] ?? AT.end) ? 'opacity-100' : 'opacity-0',
            )}
          >
            + {word}
          </span>
        ))}
      </span>
    </div>
  );
}

/** Act 4: the tracker. Its columns pop in one by one with magic, the application lands in
 *  Shortlisted and moves to Interview, then the line it all leads to. */
function Tracker({ t }: { t: number }) {
  const { tracker, ready } = copy.landing.intro;
  const moved = t >= AT.moved;
  return (
    <div className="grid h-full content-start gap-3">
      <div className="grid grid-cols-3 gap-2">
        {tracker.columns.map((column, index) => {
          const from = AT.columns[index] ?? AT.end;
          if (t < from) return <div key={column} />;
          return (
            <div
              key={column}
              className={cn(
                'intro-pop relative isolate grid min-h-[130px] content-start gap-2 rounded-xl p-2',
                index === 0
                  ? 'bg-blue-soft/60'
                  : index === 1
                    ? 'bg-orange-soft/60'
                    : 'bg-green-soft/60',
              )}
            >
              {t < from + 1100 && <Magic />}
              <span className="text-[0.625rem] font-bold tracking-[0.06em] text-ink uppercase sm:text-[0.6875rem]">
                {column}
              </span>
              {t >= AT.card && index === (moved ? 2 : 1) && (
                <span className="intro-pop relative isolate rounded-lg border border-line-soft bg-white px-2 py-2 text-[0.6875rem] font-semibold text-ink shadow-sm sm:text-[0.75rem]">
                  <Magic />
                  {tracker.card}
                </span>
              )}
            </div>
          );
        })}
      </div>
      {t >= AT.ready && (
        <p className="intro-pop relative isolate m-0 rounded-xl border border-green/40 bg-green-soft px-4 py-3 text-center font-display text-xl text-green-ink">
          <Magic />
          {ready}
        </p>
      )}
    </div>
  );
}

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
