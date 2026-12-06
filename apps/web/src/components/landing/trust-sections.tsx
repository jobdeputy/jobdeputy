import { copy } from '@/copy/index.ts';
import { AuthButton, type AuthControl } from './auth-drawer.tsx';
import { SectionHeading } from './section-heading.tsx';

/** Common questions, each opening its answer in place (native disclosure, keyboard included). */
export function Faq() {
  const { faq } = copy.landing;
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className="bg-paper px-[21px] py-12 sm:py-16 sm:px-6"
    >
      <SectionHeading id="faq-title" eyebrow={faq.eyebrow} title={faq.title} />
      <div className="mx-auto mt-10 flex max-w-[860px] flex-col gap-3">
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
      className="bg-paper-deep px-6 py-12 text-center sm:py-16"
    >
      {/* The hero's three colours, mixed: soft green, blue and orange shapes on white. */}
      <div className="relative isolate mx-auto max-w-[1100px] overflow-hidden rounded-3xl border border-line-soft bg-white px-6 py-12 shadow-[0_20px_60px_rgba(55,48,36,0.08)] sm:px-10 sm:py-16">
        <div
          aria-hidden="true"
          className="absolute -top-1/3 -left-[30%] -z-10 aspect-[1.3] w-[95%] sm:-left-[12%] sm:w-[55%] -rotate-12 rounded-[48%_52%_41%_59%/60%_38%_62%_40%] bg-green-soft"
        />
        <div
          aria-hidden="true"
          className="absolute -right-[30%] -bottom-1/4 -z-10 aspect-[1.3] w-[90%] sm:-right-[10%] sm:-bottom-1/3 sm:w-[50%] rotate-8 rounded-[48%_52%_59%_41%/43%_38%_62%_57%] bg-orange-soft"
        />
        <div
          aria-hidden="true"
          className="absolute top-1/2 left-1/2 -z-10 aspect-[1.6] w-[80%] -translate-x-1/2 sm:w-[45%] -translate-y-1/2 rounded-[51%_49%_58%_42%/44%_59%_41%_56%] bg-blue-soft/70"
        />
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
        <p className="mt-4 text-sm text-ink/80">{closing.note}</p>
      </div>
    </section>
  );
}
