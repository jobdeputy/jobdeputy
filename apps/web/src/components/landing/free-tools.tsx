import { useEffect, useRef, useState } from 'react';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import {
  ATS_PATH,
  COVER_LETTER_PATH,
  RESUME_TEMPLATES_PATH,
} from '@/components/public/public-paths.ts';
import { buttonVariants } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';
import { SectionHeading } from './section-heading.tsx';

const text = copy.landing.freeTools;
/** One step of the runs every this many ms; the finished run stays a while, then starts again. */
const STEP_MS = 1300;
const STEPS = text.ats.steps.length;
const LOOP = STEPS + 3;
/** The panda's pose as the runs go: looking, working, then pleased. */
const POSES: readonly PandaPose[] = ['search', 'search', 'apply', 'apply', 'magic'];

/**
 * The free tools (the ATS checker; the cover letter, #773, and résumé templates, coming), shown as the deputy at work:
 * each tool card plays a short run, step by step, the way the deputy reports in the app. On a light
 * glass panel over the page's colours. The header's "Free tools" menu opens the same tools.
 */
export function FreeTools() {
  const still = useReducedMotion();
  const [tick, setTick] = useState(0);
  const [seen, setSeen] = useState(false);
  const section = useRef<HTMLElement>(null);
  // The runs play only while the band is on screen.
  useEffect(() => {
    const node = section.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setSeen(Boolean(entry?.isIntersecting)));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (still || !seen) return;
    const id = setInterval(() => setTick((t) => (t + 1) % LOOP), STEP_MS);
    return () => clearInterval(id);
  }, [still, seen]);
  const shown = still ? STEPS : Math.min(tick + 1, STEPS);
  const done = shown === STEPS;
  return (
    <section
      ref={section}
      id="tools"
      aria-labelledby="tools-title"
      className="px-[21px] py-6 sm:px-6 sm:py-8"
    >
      <div className="mx-auto grid max-w-[1180px] gap-6">
        <div className="grid justify-items-center gap-4 text-center">
          <SectionHeading
            id="tools-title"
            eyebrow={text.eyebrow}
            title={text.title}
            body={text.body}
          />
          <div aria-hidden="true" className="flex items-end gap-3">
            <Panda
              pose={POSES[Math.min(shown, POSES.length - 1)] ?? 'magic'}
              alive={!still}
              className="w-[110px] shrink-0"
            />
            <p className="mb-10 rounded-2xl rounded-bl-sm border border-line-soft bg-white px-3.5 py-2 font-display text-[0.95rem] italic shadow-sm">
              {text.speech}
            </p>
          </div>
        </div>
        <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
          <ToolCard
            dot="bg-green"
            tint="from-green-soft/70"
            name={text.ats.name}
            line={text.ats.line}
            steps={text.ats.steps}
            shown={shown}
            done={done}
          >
            <a
              href={ATS_PATH}
              onClick={(event) => followLink(event, ATS_PATH)}
              className={cn(buttonVariants(), 'justify-self-start')}
            >
              {text.ats.cta}
            </a>
          </ToolCard>
          <ToolCard
            dot="bg-orange"
            tint="from-orange-soft/70"
            name={text.coverLetter.name}
            line={text.coverLetter.line}
            steps={text.coverLetter.steps}
            shown={shown}
            done={done}
          >
            <a
              href={COVER_LETTER_PATH}
              onClick={(event) => followLink(event, COVER_LETTER_PATH)}
              className={cn(buttonVariants(), 'justify-self-start')}
            >
              {text.coverLetter.cta}
            </a>
          </ToolCard>
          <ToolCard
            dot="bg-blue"
            tint="from-blue-soft/70"
            name={text.templates.name}
            line={text.templates.line}
            steps={text.templates.steps}
            shown={shown}
            done={done}
          >
            <a
              href={RESUME_TEMPLATES_PATH}
              onClick={(event) => followLink(event, RESUME_TEMPLATES_PATH)}
              className={cn(buttonVariants(), 'justify-self-start')}
            >
              {text.templates.cta}
            </a>
          </ToolCard>
        </ul>
      </div>
    </section>
  );
}

function ToolCard({
  dot,
  tint,
  name,
  line,
  steps,
  shown,
  done,
  children,
}: {
  dot: string;
  tint: string;
  name: string;
  line: string;
  steps: readonly string[];
  shown: number;
  done: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="grid content-start gap-3 overflow-hidden rounded-3xl border border-line-soft bg-white shadow-sm">
      {/* The run: what the deputy is doing, a line at a time (decorative: the words below say it). */}
      <div
        aria-hidden="true"
        className={cn('grid gap-1.5 bg-linear-to-b to-white px-5 pt-5 pb-3', tint)}
      >
        <span className="mb-1 inline-flex items-center gap-1.5 justify-self-start rounded-full bg-white/90 px-2.5 py-1 text-xs font-bold text-ink shadow-sm">
          <span className={cn('size-2 rounded-full', dot, !done && 'motion-safe:animate-pulse')} />
          {done ? text.done : text.working}
        </span>
        <ol className="m-0 grid min-h-[96px] list-none content-start gap-1 p-0 font-text text-[0.8125rem] tabular-nums">
          {steps.slice(0, shown).map((step, i) => (
            <li
              key={step}
              className={cn(
                'flex items-center gap-2 motion-safe:animate-[fade-in_300ms_ease]',
                i === shown - 1 && done ? 'font-bold text-ink' : 'text-ink-soft',
              )}
            >
              <span className="text-green-ink">✓</span>
              {step}
            </li>
          ))}
        </ol>
      </div>
      <div className="grid gap-3 px-5 pb-5">
        <h3 className="m-0 font-display text-2xl tracking-[-0.02em]">{name}</h3>
        <p className="m-0 text-muted-foreground">{line}</p>
        {children}
      </div>
    </li>
  );
}
