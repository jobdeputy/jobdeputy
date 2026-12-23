import { useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { type BrandLogo, COMPANY_LOGOS, GMAIL_LOGO } from './brand-logos.ts';

/** How long each screen stays, and how long the last one holds before it all starts again. */
const SCREEN_MS = 3200;
const HOLD_MS = 4200;

/** The pill colours, in turn: green, blue, orange (the hero's three). */
const TAGS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/**
 * The application statuses, solid: sent green, viewed blue, in review orange. Ink text, since white
 * fails AA on all three; on solid blue neither passes, so viewed takes the soft blue.
 */
const STATUS_COLOURS = [
  'bg-green text-ink',
  'bg-blue-soft text-ink',
  'bg-orange text-ink',
] as const;

/** The app's screens, one after another: applications, job fit, email, then shortlisted. */
const SCREENS = 4;
const SHORTLISTED = SCREENS - 1;

/**
 * The app's screens in turn, played while the section is on screen: Applications, Jobs for you and
 * Email each slide away off the page as the next comes in; then "Shortlisted at top companies"
 * rises over the last one. It holds, then starts again. Under reduced motion it shows the last
 * screen, still. The screens are decorative: screen readers get the heading and one sentence.
 */
export function MatchesDemo() {
  const { matches } = copy.landing;
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStep(SHORTLISTED);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setPlaying(Boolean(entry?.isIntersecting)),
      {
        threshold: 0.35,
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(
      () => setStep((current) => (current + 1) % SCREENS),
      step === SHORTLISTED ? HOLD_MS : SCREEN_MS,
    );
    return () => clearTimeout(timer);
  }, [playing, step]);

  /** Where a screen sits for the current step: on, gone off to the left, or waiting at the right. */
  const place = (index: number) => {
    if (index === step) return 'translate-x-0 opacity-100';
    // Under the shortlist, the email screen stays, set back a little.
    if (step === SHORTLISTED && index === SHORTLISTED - 1)
      return 'translate-x-0 scale-95 opacity-100';
    return index < step ? '-translate-x-[110vw] opacity-0' : 'translate-x-[110vw] opacity-0';
  };
  /**
   * Starting again, the screens jump back to the right without sweeping across the page. Under
   * reduced motion the jump to the shortlist is never a slide: mid-fade, its screens' text was
   * half see-through (axe's contrast check failed on it, #434).
   */
  const motion = (index: number) =>
    step === 0 && index !== 0
      ? 'transition-none'
      : 'transition-[translate,opacity,scale] duration-700 ease-(--ease-settle) motion-reduce:transition-none';

  return (
    <section
      aria-labelledby="matches-demo-title"
      className="isolate overflow-x-clip bg-paper-deep px-[21px] pt-6 pb-6 sm:px-6 sm:pt-8 sm:pb-8"
    >
      <h2
        id="matches-demo-title"
        className="text-center font-display text-[clamp(1.75rem,5vw,2.5rem)] tracking-[-0.02em] text-balance"
      >
        {matches.title}
      </h2>
      <p className="mx-auto mt-2 max-w-[56ch] text-center text-ink/65 text-balance">
        {matches.line}
      </p>
      <p className="sr-only">{matches.summary}</p>

      <div
        ref={stage}
        aria-hidden="true"
        className="relative mx-auto mt-6 mb-16 h-[337px] max-w-[820px] sm:mt-8 sm:mb-20 sm:h-[305px]"
      >
        <Screen
          title={matches.applications.title}
          line={matches.applications.line}
          tab={0}
          className={cn(place(0), motion(0))}
        >
          {matches.applications.rows.map((row, index) => (
            <Row key={row.title} title={row.title} meta={`${row.company} · ${row.when}`}>
              <span
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-bold',
                  STATUS_COLOURS[index % STATUS_COLOURS.length],
                )}
              >
                {row.status}
              </span>
            </Row>
          ))}
        </Screen>

        <Screen
          title={matches.fit.title}
          line={matches.fit.line}
          tab={1}
          className={cn(place(1), motion(1))}
        >
          {matches.fit.rows.map((row, index) => (
            <Row key={row.title} title={row.title} meta={`${row.company} · ${row.where}`}>
              <Pill tone={index}>{row.fit}</Pill>
              <span className="w-10 text-right font-semibold text-green-ink">{row.match}</span>
            </Row>
          ))}
        </Screen>

        <GmailScreen className={cn(place(2), motion(2))} />

        {/* The shortlist rises over the email screen, smaller, as a card on top of it. Under
            reduced motion it is simply there, like the screens: mid-rise, its heading was half
            see-through and axe's contrast check caught it (#466). */}
        <div
          className={cn(
            'absolute inset-x-[2%] -top-[4%] z-10 overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_30px_80px_rgba(55,48,36,0.22)] sm:inset-x-[10%]',
            step === SHORTLISTED ? 'translate-y-0 opacity-100' : 'translate-y-[60%] opacity-0',
            step === 0
              ? 'transition-none'
              : 'transition-[translate,opacity] duration-700 ease-(--ease-spring) motion-reduce:transition-none',
          )}
        >
          <ShortlistBody pop={step === SHORTLISTED} />
        </div>
      </div>
    </section>
  );
}

/** The shortlist card's inside: its green head and the companies with what's next. */
function ShortlistBody({ pop }: { pop: boolean }) {
  const { matches } = copy.landing;
  return (
    <>
      <div className="flex items-center justify-between gap-3 bg-green-soft px-6 py-4">
        <div>
          <p className="font-display text-xl tracking-[-0.02em] text-ink">
            {matches.shortlisted.title}
          </p>
          <p className="text-sm text-ink/70">{matches.shortlisted.line}</p>
        </div>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-green-ink text-lg font-bold text-paper">
          ✓
        </span>
      </div>
      <ul className="divide-y divide-line-soft">
        {matches.shortlisted.rows.map((row, index) => (
          <li
            key={row.company}
            className={cn(
              'flex items-center gap-3 px-6 py-2.5',
              pop && 'motion-safe:animate-[intro-pop_0.4s_var(--ease-spring)_both]',
            )}
            style={{ animationDelay: `${450 + index * 200}ms` }}
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line-soft bg-white">
              <Logo logo={logoFor(row.company)} className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-ink">{row.company}</span>
              <span className="block truncate text-sm text-ink/65">{row.role}</span>
            </span>
            <span className="shrink-0 rounded-full bg-ink px-3 py-1 text-xs font-semibold text-paper">
              {row.next}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

export type TourScreenName = 'fit' | 'applications' | 'email' | 'shortlisted';

/**
 * One of the app tour's screens on its own, still and drawn at the tour's size then scaled down,
 * for a "How it works" card (#778: the cards show the real app's screens).
 */
export function TourScreen({ name, play }: { name: TourScreenName; play: boolean }) {
  const { matches } = copy.landing;
  return (
    <div className="pointer-events-none absolute top-4 left-1/2 h-[330px] w-[600px] origin-top -translate-x-1/2 scale-[0.56] sm:scale-[0.58]">
      {name === 'applications' && (
        <Screen
          title={matches.applications.title}
          line={matches.applications.line}
          tab={0}
          className=""
        >
          {matches.applications.rows.map((row, index) => (
            <Row key={row.title} title={row.title} meta={`${row.company} · ${row.when}`}>
              <span
                className={cn(
                  'rounded-full px-2.5 py-1 text-xs font-bold',
                  STATUS_COLOURS[index % STATUS_COLOURS.length],
                )}
              >
                {row.status}
              </span>
            </Row>
          ))}
        </Screen>
      )}
      {name === 'fit' && (
        <Screen title={matches.fit.title} line={matches.fit.line} tab={1} className="">
          {matches.fit.rows.map((row, index) => (
            <Row key={row.title} title={row.title} meta={`${row.company} · ${row.where}`}>
              <Pill tone={index}>{row.fit}</Pill>
              <span className="w-10 text-right font-semibold text-green-ink">{row.match}</span>
            </Row>
          ))}
        </Screen>
      )}
      {name === 'email' && <GmailScreen className="" />}
      {name === 'shortlisted' && (
        <div className="absolute inset-0 overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_20px_60px_rgba(55,48,36,0.12)]">
          <ShortlistBody pop={play} />
        </div>
      )}
    </div>
  );
}

/** One of the app's screens: its header with the tabs (this one current), then its rows. */
function Screen({
  title,
  line,
  tab,
  className,
  children,
}: {
  title: string;
  line: string;
  tab: number;
  className: string;
  children: React.ReactNode;
}) {
  const { matches } = copy.landing;
  return (
    <div
      className={cn(
        'absolute inset-0 overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_20px_60px_rgba(55,48,36,0.08)]',
        className,
      )}
    >
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line-soft px-5 py-4 sm:px-8 sm:py-5">
        <div>
          <p className="font-display text-xl tracking-[-0.02em] sm:text-2xl">{title}</p>
          <p className="mt-1 text-sm text-ink/65">{line}</p>
        </div>
        <p className="flex gap-1 rounded-full bg-paper-deep p-1 text-xs font-semibold sm:text-sm">
          {matches.tabs.map((name, index) => (
            <span
              key={name}
              className={cn(
                'rounded-full px-2.5 py-1 sm:px-3',
                index === tab ? 'bg-white shadow-sm' : 'text-ink/65',
              )}
            >
              {name}
            </span>
          ))}
        </p>
      </div>
      <ul className="divide-y divide-line-soft">{children}</ul>
    </div>
  );
}

/** A row on a screen: what it is, a line under it, and its pills at the end. */
function Row({
  title,
  meta,
  children,
}: {
  title: string;
  meta: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-5 py-3.5 text-sm sm:px-8">
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold text-ink">{title}</span>
        <span className="block truncate text-ink/65">{meta}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3">{children}</span>
    </li>
  );
}

function Pill({ tone, children }: { tone: number; children: React.ReactNode }) {
  return (
    <span className={cn('rounded-full px-2.5 py-1 text-xs font-bold text-ink', TAGS[tone % 3])}>
      {children}
    </span>
  );
}

/** A company's logo from the strip's set, if it has one. */
function logoFor(company: string): BrandLogo | undefined {
  return COMPANY_LOGOS.find((logo) => logo.name === company);
}

function Logo({ logo, className }: { logo: BrandLogo | undefined; className: string }) {
  if (!logo) return null;
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}>
      <path d={logo.path} fill={logo.color} />
    </svg>
  );
}

/** The email screen, laid out like a Gmail inbox: the replies your applications brought in. */
function GmailScreen({ className }: { className: string }) {
  const { email } = copy.landing.matches;
  return (
    <div
      className={cn(
        'absolute inset-0 overflow-hidden rounded-3xl border border-line-soft bg-white shadow-[0_20px_60px_rgba(55,48,36,0.08)]',
        className,
      )}
    >
      <div className="flex items-center gap-3 border-b border-line-soft px-4 py-3 sm:gap-6 sm:px-6">
        <span className="flex shrink-0 items-center gap-2">
          <Logo logo={GMAIL_LOGO} className="size-6" />
          <span className="text-lg text-ink/80">{GMAIL_LOGO.name}</span>
        </span>
        <span className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-paper-deep px-4 py-2 text-sm text-ink/65">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4 shrink-0 fill-none stroke-current stroke-2"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <span className="truncate">{email.search}</span>
        </span>
      </div>
      <div className="flex">
        <ul className="hidden w-44 shrink-0 py-2 text-sm sm:block">
          {email.folders.map((folder, index) => (
            <li
              key={folder}
              className={cn(
                'mr-3 flex items-center justify-between rounded-r-full py-1.5 pr-3 pl-6',
                index === 0 ? 'bg-blue-soft font-bold text-ink' : 'text-ink/70',
              )}
            >
              {folder}
              {index === 0 && <span className="text-xs">{email.unread}</span>}
            </li>
          ))}
        </ul>
        <ul className="min-w-0 flex-1 divide-y divide-line-soft border-line-soft sm:border-l">
          {email.rows.map((row, index) => (
            <li
              key={row.subject}
              className={cn(
                'flex items-center gap-3 px-4 py-3.5 text-sm sm:px-5',
                index < 3 ? 'bg-white font-semibold' : 'bg-paper/60',
              )}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                className={cn(
                  'size-4 shrink-0 stroke-current stroke-[1.5]',
                  index === 0 ? 'fill-orange text-orange' : 'fill-none text-ink/40',
                )}
              >
                <path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8 6.6 19.7l1.1-6.1-4.5-4.2 6.1-.8Z" />
              </svg>
              <span className="w-28 shrink-0 truncate text-ink sm:w-40">{row.from}</span>
              <span className="min-w-0 flex-1 truncate text-ink">
                {row.subject}
                <span className="hidden font-normal text-muted-foreground sm:inline">
                  {' '}
                  – {row.snippet}
                </span>
              </span>
              <span className="shrink-0 text-xs text-ink/65">{row.time}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
