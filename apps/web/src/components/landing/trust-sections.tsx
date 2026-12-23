import { useEffect, useRef, useState } from 'react';
import { Panda } from '@/components/deputy/panda.tsx';
import { copy } from '@/copy/index.ts';
import { AuthButton, type AuthControl } from './auth-button.tsx';
import { SectionHeading } from './section-heading.tsx';

/** Common questions, each opening its answer in place (native disclosure, keyboard included). */
export function Faq() {
  const { faq } = copy.landing;
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="bg-paper-deep px-[21px] py-6 sm:py-8 sm:px-6"
    >
      <SectionHeading id="faq-title" eyebrow={faq.eyebrow} title={faq.title} />
      <div className="mx-auto mt-6 flex max-w-[860px] flex-col gap-3">
        {faq.items.map((item) => (
          <details
            key={item.question}
            className="group rounded-2xl border border-line-soft bg-white px-6 py-5 open:border-l-4 open:border-l-green open:bg-green-soft/30"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring focus-visible:outline-solid [&::-webkit-details-marker]:hidden">
              {item.question}
              <span
                aria-hidden="true"
                className="text-2xl leading-none text-green group-open:rotate-45 motion-safe:transition-transform"
              >
                +
              </span>
            </summary>
            <p className="mt-3 text-[0.9375rem] leading-normal text-ink/65">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** The last call to sign up, before the footer. */
export function ClosingCta({ auth }: { auth: AuthControl }) {
  const { closing, getStarted } = copy.landing;
  return (
    <section
      aria-labelledby="closing-title"
      // Full width, edge to edge: the hero's three colours mixed across the whole section.
      className="relative isolate overflow-hidden bg-paper px-6 pt-4 pb-16 text-center [mask-image:linear-gradient(to_bottom,transparent,black_4%,black_82%,transparent)] sm:pt-6 sm:pb-20"
    >
      <div
        aria-hidden="true"
        className="absolute top-[6%] -left-[25%] -z-10 aspect-[1.3] w-[85%] -rotate-12 opacity-80 blur-3xl rounded-[48%_52%_41%_59%/60%_38%_62%_40%] bg-green-soft sm:-left-[8%] sm:w-[45%]"
      />
      <div
        aria-hidden="true"
        className="absolute -right-[25%] bottom-[6%] -z-10 aspect-[1.3] w-[85%] rotate-8 opacity-80 blur-3xl rounded-[48%_52%_59%_41%/43%_38%_62%_57%] bg-orange-soft sm:-right-[8%] sm:w-[42%]"
      />
      <div
        aria-hidden="true"
        className="absolute top-1/2 left-1/2 -z-10 aspect-[1.6] w-[75%] -translate-x-1/2 -translate-y-1/2 rounded-[51%_49%_58%_42%/44%_59%_41%_56%] bg-blue-soft/70 blur-3xl sm:w-[38%]"
      />
      <ClosingPanda />
      <h2
        id="closing-title"
        className="font-display text-[clamp(2rem,5.5vw,3.25rem)] leading-[1.05] tracking-[-0.04em] text-balance text-ink"
      >
        {closing.title}
      </h2>
      <p className="mx-auto mt-4 max-w-[560px] text-lg text-ink/80">{closing.body}</p>
      <div className="mt-8 flex justify-center">
        <AuthButton control={auth} mode="sign-up" size="lg">
          {getStarted}
        </AuthButton>
      </div>
      <p className="mt-4 text-sm font-semibold text-ink-soft">{closing.note}</p>
    </section>
  );
}

/** The closing panda: bobs gently and works through his poses while on screen, so the ending feels alive. */
function ClosingPanda() {
  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) =>
      setOnScreen(Boolean(entry?.isIntersecting)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!onScreen || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setStep((n) => (n + 1) % CLOSING_POSES.length), POSE_MS);
    return () => window.clearInterval(timer);
  }, [onScreen]);
  return (
    <div ref={ref} className="mx-auto -mb-2 w-[120px] motion-safe:animate-ats-bob sm:w-[140px]">
      <Panda pose={CLOSING_POSES[step] ?? 'magic'} alive={onScreen} />
    </div>
  );
}

const CLOSING_POSES = ['magic', 'search', 'setup', 'apply'] as const;
const POSE_MS = 2200;
