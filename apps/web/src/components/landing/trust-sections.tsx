import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AuthButton, type AuthControl } from './auth-drawer.tsx';
import { AWS_LOGO } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

const TAGS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/** What the person decides: their rules, as chips, and the three promises the deputy keeps. */
export function Rules() {
  const { rules } = copy.landing;
  return (
    <section aria-labelledby="rules-title" className="bg-paper px-[21px] py-16 sm:px-6 sm:py-28">
      <SectionHeading
        id="rules-title"
        eyebrow={rules.eyebrow}
        title={rules.title}
        body={rules.body}
      />
      <ul
        aria-label={rules.chipsLabel}
        className="mx-auto mt-10 flex max-w-[1120px] flex-wrap justify-center gap-2.5"
      >
        {rules.chips.map((chip) => (
          <li
            key={chip.label}
            className={cn(
              'rounded-full px-4 py-2.5 text-[0.9375rem] font-bold',
              chip.state === 'on'
                ? 'bg-green-soft text-ink-soft'
                : 'border border-line bg-white text-ink-soft',
            )}
          >
            <span aria-hidden="true">{chip.state === 'on' ? '✓ ' : '+ '}</span>
            {chip.label}
          </li>
        ))}
      </ul>
      <ul className="mx-auto mt-12 grid max-w-[1280px] gap-6 lg:grid-cols-3">
        {rules.cards.map((card, index) => (
          <li key={card.title} className="flex flex-col gap-3.5 rounded-3xl bg-white p-8">
            <span
              className={cn(
                'self-start rounded-full px-2.5 py-1 text-xs font-bold',
                TAGS[index % 3],
              )}
            >
              {card.tag}
            </span>
            <h3 className="font-display text-[1.75rem] leading-tight tracking-[-0.02em]">
              {card.title}
            </h3>
            <p className="text-[0.9375rem] leading-normal text-ink/65">{card.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Built on AWS: where the service runs, who it serves, and how it keeps data safe. */
export function Cloud() {
  const { cloud } = copy.landing;
  return (
    <section
      id="security"
      aria-labelledby="security-title"
      className="bg-ink px-[21px] py-16 sm:px-6 sm:py-28"
    >
      <SectionHeading
        id="security-title"
        tone="dark"
        eyebrow={
          <>
            <LogoMark logo={AWS_LOGO} className="h-6 w-[30px]" />
            {cloud.eyebrow}
          </>
        }
        title={cloud.title}
        body={cloud.body}
      />
      <ul
        aria-label={cloud.countriesLabel}
        className="mx-auto mt-12 grid max-w-[1280px] gap-6 sm:grid-cols-3"
      >
        {cloud.countries.map((country) => (
          <li
            key={country.name}
            className="flex min-w-0 flex-wrap items-center gap-4 rounded-[20px] bg-ink-soft px-6 py-5"
          >
            <span
              aria-hidden="true"
              className="grid size-12 shrink-0 place-items-center rounded-full bg-orange/15 text-sm font-bold text-orange-soft"
            >
              {country.code}
            </span>
            <span className="min-w-0 text-xl font-semibold wrap-break-word text-paper">
              {country.name}
            </span>
          </li>
        ))}
      </ul>
      <ul className="mx-auto mt-6 grid max-w-[1280px] gap-6 lg:grid-cols-3">
        {cloud.cards.map((card) => (
          <li key={card.title} className="flex flex-col gap-3.5 rounded-3xl bg-ink-soft p-8">
            <span className="self-start rounded-full bg-orange/15 px-2.5 py-1 text-xs font-bold text-orange-soft">
              {card.tag}
            </span>
            <h3 className="font-display text-[1.625rem] leading-tight tracking-[-0.02em] text-paper">
              {card.title}
            </h3>
            <p className="text-[0.9375rem] leading-normal text-on-ink-muted">{card.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Common questions, each opening its answer in place (native disclosure, keyboard included). */
export function Faq() {
  const { faq } = copy.landing;
  return (
    <section aria-labelledby="faq-title" className="bg-paper px-[21px] py-16 sm:px-6 sm:py-28">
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
      className="bg-paper-deep px-[21px] py-16 text-center sm:px-6 sm:py-28"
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
