import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AI_PROVIDER_LOGOS } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

/** The brand tints the steps' dots and labels take in turn. */
const TINTS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/**
 * The whole job, from search to interview: six steps on a timeline (down the centre, steps
 * alternating sides; on phones down the left). A green dot travels down the line as the page
 * scrolls, and each step slides in, its little scene playing, once the dot reaches it. Under
 * reduced motion every step shows at once, each scene in its finished state. The scenes are
 * decorative; each step's words are real text.
 */
export function Journey() {
  const { journey } = copy.landing;
  const line = useRef<HTMLOListElement>(null);
  const [progress, setProgress] = useState(0);
  const [reached, setReached] = useState(0);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const list = line.current;
    if (!list) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setStill(true);
      setProgress(1);
      setReached(journey.steps.length);
      return;
    }
    let frame = 0;
    const measure = () => {
      frame = 0;
      const box = list.getBoundingClientRect();
      const middle = innerHeight * 0.55;
      const fraction = Math.min(1, Math.max(0, (middle - box.top) / box.height));
      setProgress(fraction);
      // A step is reached once the middle of the screen passes its top; it stays reached.
      const steps = [...list.children].filter((child) => child.tagName === 'LI');
      const passed = steps.filter((step) => step.getBoundingClientRect().top < middle).length;
      setReached((current) => Math.max(current, passed));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll);
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('resize', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [journey.steps.length]);

  return (
    <section
      id="features"
      aria-labelledby="journey-title"
      className="isolate bg-paper-deep px-[21px] py-12 sm:py-16 sm:px-6"
    >
      {/* The footer's "How it works" link lands here too. */}
      <span id="how-it-works" className="block scroll-mt-24" />
      <SectionHeading
        id="journey-title"
        eyebrow={journey.eyebrow}
        title={journey.title}
        body={journey.body}
      />

      <ol
        ref={line}
        className="relative mx-auto mt-12 grid max-w-[1100px] gap-10 sm:mt-16 lg:gap-14"
      >
        {/* The line (centre from lg, left on smaller screens), and the dot travelling down it. */}
        <span
          aria-hidden="true"
          className="absolute top-0 bottom-0 left-[15px] w-0.5 rounded-full bg-line lg:left-1/2 lg:-translate-x-1/2"
        />
        <span
          aria-hidden="true"
          className="absolute top-0 left-[15px] w-0.5 rounded-full bg-green lg:left-1/2 lg:-translate-x-1/2"
          style={{ height: `${progress * 100}%` }}
        />
        <span
          aria-hidden="true"
          className="absolute left-[16px] z-10 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white bg-green shadow-md lg:left-1/2"
          style={{ top: `${progress * 100}%` }}
        />

        {journey.steps.map((step, index) => {
          const on = index < reached;
          const left = index % 2 === 0;
          return (
            <li
              key={step.name}
              data-on={on || undefined}
              className="relative grid grid-cols-[32px_minmax(0,1fr)] gap-x-4 gap-y-4 lg:grid-cols-[minmax(0,1fr)_56px_minmax(0,1fr)] lg:gap-x-6"
            >
              {/* The numbered dot on the line. */}
              <span
                aria-hidden="true"
                className={cn(
                  'relative z-[5] row-span-2 grid size-8 place-items-center self-start rounded-full border-2 border-white font-display text-sm font-semibold text-ink shadow-sm lg:col-start-2 lg:row-span-1 lg:mx-auto lg:self-center',
                  TINTS[index % 3],
                )}
              >
                {index + 1}
              </span>

              <Scene
                index={index}
                on={on}
                still={still}
                className={cn(
                  'col-start-2 lg:row-start-1',
                  left ? 'lg:col-start-3' : 'lg:col-start-1',
                )}
              />

              <div
                className={cn(
                  'col-start-2 flex flex-col gap-3 rounded-3xl border border-line-soft bg-white p-6 shadow-[0_12px_40px_rgba(55,48,36,0.08)] sm:p-7 lg:row-start-1',
                  left ? 'lg:col-start-1' : 'lg:col-start-3',
                  !still && 'transition-[opacity,translate] duration-700 ease-(--ease-settle)',
                  on ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0',
                )}
              >
                <p className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  <span className={cn('rounded-full px-2.5 py-1 text-ink', TINTS[index % 3])}>
                    {step.label}
                  </span>
                  {'soon' in step && (
                    <span className="rounded-full border border-line px-2.5 py-1 text-ink/70">
                      {step.soon}
                    </span>
                  )}
                </p>
                <p className="text-sm font-semibold text-green-ink">{step.name}</p>
                <h3 className="font-display text-[1.625rem] leading-tight tracking-[-0.02em] text-ink">
                  {step.title}
                </h3>
                <p className="text-[0.9375rem] leading-normal text-ink/70">{step.line}</p>
                <ul className="flex flex-wrap gap-2">
                  {step.chips.map((chip) => (
                    <li
                      key={chip}
                      className="flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-[0.8125rem] font-semibold text-ink"
                    >
                      <span aria-hidden="true" className="text-green-ink">
                        ✓
                      </span>
                      {chip}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mx-auto mt-14 flex max-w-[1100px] flex-wrap items-center justify-center gap-3.5">
        <p className="text-[0.9375rem] font-bold text-ink/70">{journey.ownKey}</p>
        <ul className="flex flex-wrap justify-center gap-3">
          {AI_PROVIDER_LOGOS.map((logo) => (
            <li
              key={logo.name}
              className="flex items-center gap-2 rounded-full border border-line-soft bg-white py-2 ps-3 pe-4 text-[0.9375rem] font-semibold"
            >
              <LogoMark logo={logo} className="size-[18px]" />
              {logo.name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** A step's little scene, in a soft panel; it plays (looping) once its step is reached. */
function Scene({
  index,
  on,
  still,
  className,
}: {
  index: number;
  on: boolean;
  still: boolean;
  className: string;
}) {
  const scenes = [FindScene, ResumeScene, LetterScene, FillScene, InboxScene, TrackScene];
  const Body = scenes[index] ?? FindScene;
  return (
    <div
      aria-hidden="true"
      data-play={(on && !still) || undefined}
      className={cn(
        'journey-scene relative grid h-[150px] place-items-center overflow-hidden rounded-3xl bg-paper sm:h-[180px] lg:h-full lg:min-h-[200px]',
        !still && 'transition-opacity duration-700',
        on ? 'opacity-100' : 'opacity-0',
        className,
      )}
    >
      <Body />
    </div>
  );
}

function Card({
  className,
  style,
  children,
}: {
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span
      style={style}
      className={cn(
        'rounded-xl border border-line-soft bg-white px-3 py-2 text-xs font-semibold text-ink shadow-sm',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** 1. Job cards swipe away; the good one flies into "Top 3". */
function FindScene() {
  const { scenes } = copy.landing.journey;
  return (
    <div className="relative flex w-[78%] max-w-[300px] items-center justify-between">
      <span className="grid gap-2">
        {scenes.jobs.map((job, index) => (
          <Card
            key={job}
            className={index === 1 ? 'j-fly' : 'j-swipe'}
            style={{ animationDelay: `${index * 0.35}s` }}
          >
            {job}
          </Card>
        ))}
      </span>
      <span className="j-bump rounded-2xl bg-green-soft px-4 py-3 text-center text-sm font-bold text-green-ink">
        {scenes.top3}
      </span>
    </div>
  );
}

/** 2. Tape along the résumé, and the match ring climbing from 62% to 87%. */
function ResumeScene() {
  const { scenes } = copy.landing.journey;
  return (
    <div className="flex items-center gap-6">
      <span className="relative grid w-20 gap-1.5 rounded-lg border border-line-soft bg-white p-3 shadow-sm">
        {[100, 80, 90, 60].map((width) => (
          <span
            key={width}
            className="h-1.5 rounded-full bg-paper-deep"
            style={{ width: `${width}%` }}
          />
        ))}
        <span className="j-tape absolute inset-x-1 -bottom-1 h-1.5 rounded-full bg-orange" />
      </span>
      <span className="relative grid size-20 place-items-center">
        <svg aria-hidden="true" viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
          <circle cx="20" cy="20" r="16" className="fill-none stroke-paper-deep stroke-[4]" />
          <circle
            cx="20"
            cy="20"
            r="16"
            pathLength="100"
            strokeDasharray="100"
            className="j-ring fill-none stroke-green stroke-[4] [stroke-dashoffset:13] [stroke-linecap:round]"
          />
        </svg>
        <span className="font-display text-lg text-ink">{scenes.match}</span>
      </span>
    </div>
  );
}

/** 3. A letter writing itself line by line, then signed. */
function LetterScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-36 gap-2 rounded-lg border border-line-soft bg-white p-4 shadow-sm">
      {[100, 92, 96, 70].map((width, index) => (
        <span
          key={width}
          className="j-write h-1.5 origin-left rounded-full bg-ink/25"
          style={{ width: `${width}%`, animationDelay: `${index * 0.4}s` }}
        />
      ))}
      <span
        className="j-pop mt-1 font-display text-sm text-ink italic"
        style={{ animationDelay: '1.7s' }}
      >
        {scenes.signed}
      </span>
    </span>
  );
}

/** 4. Form fields filling one by one, Submit clicked, "Applied". */
function FillScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-40 gap-2 rounded-lg border border-line-soft bg-white p-4 shadow-sm">
      {[0, 1, 2].map((field) => (
        <span key={field} className="h-3 overflow-hidden rounded border border-line">
          <span
            className="j-write block h-full origin-left bg-green-soft"
            style={{ animationDelay: `${field * 0.4}s` }}
          />
        </span>
      ))}
      <span className="flex items-center justify-between">
        <span className="j-press rounded-full bg-ink px-2.5 py-1 text-[0.625rem] font-bold text-paper">
          {scenes.submit}
        </span>
        <span className="j-pop text-xs font-bold text-green-ink" style={{ animationDelay: '1.9s' }}>
          {scenes.applied}
        </span>
      </span>
    </span>
  );
}

/** 5. An envelope lands, a bell rings, a follow-up note appears. */
function InboxScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="flex items-center gap-4">
      <svg aria-hidden="true" viewBox="0 0 48 36" className="j-drop w-14">
        <rect
          x="1"
          y="1"
          width="46"
          height="34"
          rx="4"
          className="fill-white stroke-ink/40 stroke-2"
        />
        <path d="m2 3 22 17L46 3" className="fill-none stroke-ink/40 stroke-2" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="j-bell size-8 origin-top fill-orange">
        <path d="M12 2a6 6 0 0 0-6 6v4l-2 4h16l-2-4V8a6 6 0 0 0-6-6Zm-2 16a2 2 0 0 0 4 0Z" />
      </svg>
      <span
        className="j-pop rotate-[-3deg] rounded-md bg-orange-soft px-3 py-2 font-display text-sm text-ink shadow-sm"
        style={{ animationDelay: '1.2s' }}
      >
        {scenes.followUp}
      </span>
    </span>
  );
}

/** 6. A card moving along Applied → Shortlisted → Interview, and a little pop at the end. */
function TrackScene() {
  const { scenes } = copy.landing.journey;
  return (
    <span className="grid w-[82%] max-w-[320px] gap-3">
      <span className="relative h-2 rounded-full bg-paper-deep">
        <span className="j-move absolute top-1/2 left-full size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-green shadow" />
        <span
          className="j-pop absolute -top-5 right-0 size-2 rounded-full bg-orange"
          style={{ animationDelay: '2.2s' }}
        />
      </span>
      <span className="flex justify-between text-[0.6875rem] font-bold text-ink">
        {scenes.stages.map((stage, index) => (
          <span key={stage} className={cn('rounded-full px-2 py-1', TINTS[(index + 1) % 3])}>
            {stage}
          </span>
        ))}
      </span>
    </span>
  );
}
