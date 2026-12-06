import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { AI_PROVIDER_LOGOS } from './brand-logos.ts';
import { LogoMark } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

/** The three tag colours the cards take in turn. */
const TAGS = ['bg-green-soft', 'bg-blue-soft', 'bg-orange-soft'] as const;

/** Why it exists, in one paragraph. */
export function Intro() {
  return (
    <section
      aria-label={copy.landing.intro.label}
      className="bg-paper px-[21px] py-16 sm:px-6 sm:py-24"
    >
      <p className="mx-auto max-w-[900px] text-center font-display text-[clamp(1.375rem,3.4vw,2rem)] leading-[1.35] tracking-[-0.02em] text-balance">
        {copy.landing.intro.text}
      </p>
    </section>
  );
}

/** A still picture of the Matches page: the three best roles at one company. */
export function MatchesDemo() {
  const { matches } = copy.landing;
  return (
    <section
      aria-labelledby="matches-demo-title"
      className="bg-paper px-[21px] pb-16 sm:px-6 sm:pb-24"
    >
      <div className="mx-auto max-w-[1100px] overflow-hidden rounded-3xl border border-line-soft bg-surface-strong shadow-[0_20px_60px_rgba(55,48,36,0.08)]">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line-soft px-6 py-5 sm:px-8">
          <div>
            <h2 id="matches-demo-title" className="font-display text-2xl tracking-[-0.02em]">
              {matches.title}
            </h2>
            <p className="mt-1 text-sm text-ink/65">{matches.line}</p>
          </div>
          <p className="flex gap-1 rounded-full bg-paper-deep p-1 text-sm font-semibold">
            {matches.tabs.map((tab, index) => (
              <span
                key={tab}
                className={cn(
                  'rounded-full px-3 py-1',
                  index === 1 ? 'bg-white shadow-sm' : 'text-ink/65',
                )}
              >
                {tab}
              </span>
            ))}
          </p>
        </div>
        {/* Scrolls sideways on phones: focusable and named, so a keyboard can scroll it too. */}
        <section
          aria-labelledby="matches-demo-title"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region needs keyboard access (WCAG 2.1.1).
          tabIndex={0}
          className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
        >
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="bg-paper-deep text-xs font-bold tracking-[0.06em] text-ink/65 uppercase">
              <tr>
                {matches.columns.map((column) => (
                  <th key={column} scope="col" className="px-6 py-3 font-bold sm:px-8">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matches.rows.map((row, index) => (
                <tr key={row.title} className="border-t border-line-soft">
                  <th scope="row" className="px-6 py-4 font-semibold sm:px-8">
                    {row.title}
                  </th>
                  <td className="px-6 py-4 text-ink/65 sm:px-8">{row.company}</td>
                  <td className="px-6 py-4 text-ink/65 sm:px-8">{row.where}</td>
                  <td className="px-6 py-4 sm:px-8">
                    <span
                      className={cn('rounded-full px-2.5 py-1 text-xs font-bold', TAGS[index % 3])}
                    >
                      {row.fit}
                    </span>
                  </td>
                  <td className="px-6 py-4 font-semibold text-green-ink sm:px-8">{row.match}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>
    </section>
  );
}

/** The three steps, each with what it does and three facts about it. */
export function HowItWorks() {
  const { howItWorks } = copy.landing;
  return (
    <section
      id="how-it-works"
      aria-labelledby="how-it-works-title"
      className="bg-paper px-[21px] py-16 sm:px-6 sm:py-28"
    >
      <SectionHeading
        id="how-it-works-title"
        eyebrow={howItWorks.eyebrow}
        title={howItWorks.title}
      />
      <ol className="mx-auto mt-12 grid max-w-[1280px] gap-6 lg:grid-cols-3">
        {howItWorks.steps.map((step, index) => (
          <li
            key={step.title}
            className="flex flex-col gap-4 rounded-3xl bg-white p-8 shadow-[0_10px_30px_rgba(55,48,36,0.06)]"
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-10 place-items-center rounded-full font-bold',
                TAGS[index % 3],
              )}
            >
              {index + 1}
            </span>
            <h3 className="font-display text-[1.625rem] leading-tight tracking-[-0.02em]">
              {step.title}
              <span className="block text-lg text-ink/65">{step.line}</span>
            </h3>
            <p className="text-[0.9375rem] leading-normal text-ink/65">{step.body}</p>
            <ul className="mt-auto flex flex-col gap-2 text-sm font-semibold">
              {step.points.map((point) => (
                <li key={point} className="flex items-center gap-2">
                  <span aria-hidden="true" className="text-green-ink">
                    ✓
                  </span>
                  {point}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the app does, card by card, and the AI providers a person can bring a key for. */
export function Features() {
  const { features } = copy.landing;
  return (
    <section
      id="features"
      aria-labelledby="features-title"
      className="bg-paper-deep px-[21px] py-16 sm:px-6 sm:py-28"
    >
      <SectionHeading
        id="features-title"
        eyebrow={features.eyebrow}
        title={features.title}
        body={features.body}
      />
      <ul className="mx-auto mt-12 grid max-w-[1280px] gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {features.cards.map((card, index) => (
          <li key={card.title} className="flex flex-col gap-3.5 rounded-3xl bg-white p-8">
            <span
              className={cn(
                'self-start rounded-full px-2.5 py-1 text-xs font-bold',
                TAGS[index % 3],
              )}
            >
              {card.tag}
            </span>
            <h3 className="font-display text-[1.625rem] leading-tight tracking-[-0.02em]">
              {card.title}
            </h3>
            <p className="text-[0.9375rem] leading-normal text-ink/65">{card.body}</p>
          </li>
        ))}
      </ul>
      <div className="mx-auto mt-10 flex max-w-[1280px] flex-wrap items-center justify-center gap-3.5">
        <p className="text-[0.9375rem] font-bold text-ink/65">{features.ownKey}</p>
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
