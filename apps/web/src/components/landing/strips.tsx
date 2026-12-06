import { copy } from '@/copy/index.ts';
import { COMPANY_LOGOS, INTEGRATION_LOGOS } from './brand-logos.ts';
import { LogoMark, LogoMarquee } from './logo-marquee.tsx';
import { SectionHeading } from './section-heading.tsx';

/**
 * Under the hero: where a person can use JobDeputy (Claude and other MCP apps, the browser
 * extension), each with a tag for how. The header's "Integrations" link lands here.
 */
export function IntegrationsStrip() {
  const { integrations } = copy.landing;
  return (
    <section
      id="integrations"
      aria-labelledby="integrations-title"
      className="bg-paper-deep px-[21px] pt-14 pb-10 sm:px-6"
    >
      <SectionHeading
        id="integrations-title"
        eyebrow={integrations.eyebrow}
        title={integrations.title}
        body={integrations.body}
        className="mb-8"
      />
      <LogoMarquee
        label={integrations.label}
        className="[--marquee-duration:48s]"
        items={INTEGRATION_LOGOS.map((logo) => ({
          key: logo.name,
          content: (
            <span className="flex items-center gap-2.5">
              <LogoMark logo={logo} className="size-[26px]" />
              <span className="text-xl font-semibold tracking-[-0.015em] whitespace-nowrap">
                {logo.name}
              </span>
              <span
                className={
                  logo.tag === 'soon'
                    ? 'rounded-full bg-orange-soft px-2.5 py-1 text-xs font-medium whitespace-nowrap text-danger-ink'
                    : 'rounded-full bg-paper-deep px-2.5 py-1 text-xs font-medium whitespace-nowrap text-muted-foreground'
                }
              >
                {integrations.tags[logo.tag]}
              </span>
            </span>
          ),
        }))}
      />
    </section>
  );
}

/** Under the matches demo: companies whose roles people apply to, logo and name in brand colour. */
export function CompaniesStrip() {
  return (
    <section
      aria-label={copy.landing.companies.label}
      className="bg-paper-deep px-[21px] py-3 sm:px-6"
    >
      <LogoMarquee
        label={copy.landing.companies.label}
        className="[--marquee-duration:30s]"
        items={COMPANY_LOGOS.map((logo) => ({
          key: logo.name,
          content: (
            <span className="flex items-center gap-2.5">
              <LogoMark logo={logo} className="size-[26px]" />
              <span
                className="text-[1.375rem] font-semibold tracking-[-0.02em] whitespace-nowrap"
                style={{ color: logo.color }}
              >
                {logo.name}
              </span>
            </span>
          ),
        }))}
      />
    </section>
  );
}
