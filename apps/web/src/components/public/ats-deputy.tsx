import { useEffect, useState } from 'react';
import { DeputySpeech, DeputyStatus } from '@/components/deputy/deputy-speech.tsx';
import { Panda, type PandaPose } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { useReducedMotion } from '@/lib/use-reduced-motion.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.atsPage;

/** Where a check stands: what the deputy over the tool card says and holds. */
export type AtsMoment = keyof typeof text.deputy;

/** His pose for each moment: the landing's poses (deputy/panda.tsx), so the same animation. */
const POSE: Record<AtsMoment, PandaPose> = {
  idle: 'setup',
  reading: 'search',
  ready: 'apply',
  checking: 'search',
  good: 'magic',
  mid: 'pending',
  low: 'setup',
  limit: 'apply',
  problem: 'pending',
};

/**
 * The deputy peeking over the tool card's top edge, his line beside him. The landing's panda, so a
 * change of moment moves him the same way (and at once under reduced motion, as Panda does).
 * Decorative: the card and the result say everything he says.
 */
export function AtsDeputy({ moment, className }: { moment: AtsMoment; className?: string }) {
  const working = moment === 'checking' || moment === 'reading';
  return (
    <div
      aria-hidden="true"
      data-testid="ats-deputy"
      data-moment={moment}
      className={cn('pointer-events-none flex items-start gap-1', className)}
    >
      <div className="order-2 mt-1 grid justify-items-start gap-1.5 motion-safe:animate-[fade-in_400ms_ease_1000ms_both]">
        <DeputyStatus
          dot={
            working ? (
              <span className="size-3 shrink-0 animate-spinner rounded-full border-2 border-green-wash border-t-green" />
            ) : undefined
          }
        >
          {text.deputy[moment][1]}
        </DeputyStatus>
        <DeputySpeech
          key={moment}
          className="motion-safe:animate-fade-in max-w-[230px] px-3.5 py-2 text-sm"
        >
          {text.deputy[moment][0]}
        </DeputySpeech>
      </div>
      {/* Pops up from behind the card as the page opens, then bobs while he waits. */}
      <div className="order-1 w-[170px] shrink-0 motion-safe:animate-ats-pop">
        <div className={cn(!working && 'motion-safe:animate-ats-bob')}>
          <Panda className="w-full" pose={POSE[moment]} alive />
        </div>
      </div>
    </div>
  );
}

/**
 * A score out of 100 as a ring: green from 75, amber from 50, red below (the page's bands). The
 * ring fills once as it appears (full at once under reduced motion).
 */
export function ScoreRing({ score, label }: { score: number; label: string }) {
  const band = score >= 75 ? 'good' : score >= 50 ? 'mid' : 'low';
  const radius = 42;
  const around = 2 * Math.PI * radius;
  const still = useReducedMotion();
  const [shown, setShown] = useState(still ? score : 0);
  useEffect(() => {
    if (still) {
      setShown(score);
      return;
    }
    const frame = requestAnimationFrame(() => setShown(score));
    return () => cancelAnimationFrame(frame);
  }, [score, still]);
  return (
    <div className="grid justify-items-center gap-1.5 text-center">
      <div className="relative size-32">
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            strokeWidth="9"
            className="stroke-line-soft"
          />
          <circle
            cx="50"
            cy="50"
            r={radius}
            fill="none"
            strokeWidth="9"
            strokeLinecap="round"
            strokeDasharray={around}
            strokeDashoffset={around * (1 - shown / 100)}
            className={cn(
              'transition-[stroke-dashoffset] duration-1000 ease-settle motion-reduce:transition-none',
              band === 'good'
                ? 'stroke-green'
                : band === 'mid'
                  ? 'stroke-sun'
                  : 'stroke-danger-ink',
            )}
          />
        </svg>
        <strong
          className={cn(
            'absolute inset-0 grid place-content-center font-display text-4xl',
            band === 'good' ? 'text-green-ink' : 'text-danger-ink',
          )}
        >
          {score}
        </strong>
      </div>
      <span className="text-sm font-[650] text-muted-foreground">{label}</span>
    </div>
  );
}
