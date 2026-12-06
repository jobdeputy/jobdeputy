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
            className="group rounded-2xl border border-line-soft bg-white px-6 py-5"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring focus-visible:outline-solid [&::-webkit-details-marker]:hidden">
              {item.question}
              <span
                aria-hidden="true"
                className="text-2xl leading-none text-ink/65 group-open:rotate-45 motion-safe:transition-transform"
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
      className="bg-paper-deep px-[21px] py-12 text-center sm:px-6 sm:py-16"
    >
      <h2
        id="closing-title"
        className="font-display text-[clamp(2rem,5.5vw,3.25rem)] leading-[1.05] tracking-[-0.04em] text-balance"
      >
        {closing.title}
      </h2>
      <p className="mx-auto mt-4 max-w-[560px] text-lg text-ink/65">{closing.body}</p>
      <div className="mt-8 flex justify-center">
        <AuthButton control={auth} mode="sign-up" size="lg">
          {getStarted}
        </AuthButton>
      </div>
      <p className="mt-4 text-sm text-ink/65">{closing.note}</p>
    </section>
  );
}
