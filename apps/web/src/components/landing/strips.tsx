import { fill } from '@jobdeputy/shared/text';
import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { ASSISTANT_THEMES, COMPANY_LOGOS, INTEGRATION_LOGOS } from './brand-logos.ts';

/** A chip's colours from its app's: a soft border all the way round and a faint tint inside. */
export function chipColours(colour: string | undefined) {
  if (!colour) return undefined;
  return {
    borderColor: `color-mix(in srgb, ${colour} 80%, transparent)`,
    // The card colour, not white: it turns dark at night, so the chip's light words stay readable.
    backgroundColor: `color-mix(in srgb, ${colour} 10%, var(--color-white))`,
  };
}

/**
 * A chip's top edge: its app's colour, but a near-black brand (ChatGPT's) in a soft grey, so no
 * black bar slides along the strip and smears where the strip fades at its edges.
 */
export function edgeColour(colour: string | undefined): string | undefined {
  const hex = /^#([0-9a-f]{6})$/i.exec(colour ?? '')?.[1];
  if (!hex) return colour;
  const [r, g, b] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const light = 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
  return light < 60 ? 'var(--color-line-strong)' : colour;
}

import { ChatDemo } from './chat-demo.tsx';
import { LogoMark, LogoMarquee } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

/**
 * Under the hero: where a person can use JobDeputy (Claude and other MCP apps, the browser
 * extension), each with a tag for how. The header's "Integrations" link lands here.
 */
export function IntegrationsStrip() {
  const { integrations } = copy.landing;
  /** The app the chat demo is showing: its chip in the strip lights up. */
  return (
    <section
      id="integrations"
      aria-labelledby="integrations-title"
      className="overflow-x-clip bg-paper-deep px-[21px] pt-8 pb-4 sm:px-6 sm:pt-10 sm:pb-6"
    >
      <SectionHeading
        id="integrations-title"
        eyebrow={integrations.eyebrow}
        title={integrations.title}
        accent
        body={integrations.body}
        tone="tint"
        className="mb-4"
      />
      {/* The apps first, answering "any AI?"; the chat under them plays one of these asks. */}
      <LogoMarquee
        reverse
        className="-mb-3 max-w-[1100px] [--marquee-duration:56s] sm:[--marquee-duration:48s]"
        label={integrations.asksLabel}
        items={integrations.asks.map(({ app, ask }) => {
          // The same logo the chat window shows for this app, where the chat demo has one.
          const logo =
            ASSISTANT_THEMES.find((t) => t.name === app)?.logo ??
            INTEGRATION_LOGOS.find((l) => l.name === app);
          return {
            key: ask,
            // What someone asks, and the app they ask it in: the deputy works where they are. Each
            // chip carries its app's colour all the way round, softly, and a faint tint of it inside (a
            // black brand's in a soft grey).
            content: (
              <span
                style={chipColours(edgeColour(logo?.color))}
                className="grid gap-0.5 rounded-2xl border-2 border-line-soft bg-white px-3.5 pt-1.5 pb-2 shadow-[0_8px_22px_rgba(55,48,36,0.10)]"
              >
                <span className="flex items-center gap-1.5 text-[0.8125rem] font-semibold whitespace-nowrap text-ink">
                  {logo && <LogoMark logo={logo} className="size-4" />}
                  {app}
                </span>
                <span className="font-display text-[0.9rem] whitespace-nowrap text-ink italic">
                  “{ask}”
                </span>
              </span>
            ),
          };
        })}
      />
      <ChatDemo />
    </section>
  );
}

/** Under the intro: example roles at companies people apply to, sized like the AI apps strip. */
export function CompaniesStrip() {
  const { companies } = copy.landing;
  return (
    // A strip under the AI section, not a section of its own: a quiet caption, not a big title.
    <section aria-labelledby="companies-title" className="bg-paper px-[21px] py-6 sm:px-6 sm:py-8">
      <h2
        id="companies-title"
        className="mb-4 text-center text-sm font-semibold tracking-[0.02em] text-ink-soft sm:text-base"
      >
        {companies.title}
      </h2>
      <LogoMarquee
        label={companies.label}
        className="max-w-[1100px] [--marquee-duration:72s] sm:[--marquee-duration:60s]"
        items={companies.finds.map((company) => {
          const fit = FITS[company] ?? 80;
          const logo = COMPANY_LOGOS.find((l) => l.name === company);
          return {
            key: company,
            // A role as the deputy shows one: the company, the role, how well it fits, and that it is
            // an example (#1031).
            content: (
              <span className="grid min-w-[13rem] gap-1.5 rounded-2xl border border-line-soft bg-white px-4 py-2.5 shadow-sm">
                <span className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-ink">
                    {logo && <LogoMark logo={logo} className="size-4" />}
                    <span className="text-[0.9375rem] font-semibold tracking-[-0.015em] whitespace-nowrap">
                      {company}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-[0.6875rem] font-bold whitespace-nowrap tabular-nums',
                      fit >= 85 ? 'bg-green-soft text-ink' : 'bg-paper-deep text-ink-soft',
                    )}
                  >
                    {fill(companies.fit, { fit: String(fit) })}
                  </span>
                </span>
                <span className="flex items-center justify-between gap-3 text-xs">
                  <span className="font-semibold whitespace-nowrap text-ink-soft">
                    {companies.roles[company]}
                  </span>
                  <span className="whitespace-nowrap text-muted-foreground">
                    {companies.example}
                  </span>
                </span>
              </span>
            ),
          };
        })}
      />
    </section>
  );
}

/** How well each example find fits, by company (the finds strip): green from 85%. */
const FITS: Record<string, number> = {
  Spotify: 94,
  Stripe: 91,
  Google: 88,
  Airbnb: 86,
  Microsoft: 83,
  Netflix: 81,
  Apple: 79,
  Meta: 77,
  Amazon: 76,
};
