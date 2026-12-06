import { copy } from '@/copy/index.ts';
import { cn } from '@/lib/utils.ts';
import { COMPANY_LOGOS, INTEGRATION_LOGOS } from './brand-logos.ts';
import { ChatDemo } from './chat-demo.tsx';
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
      className="overflow-x-clip bg-blue-soft px-[21px] pt-8 pb-8 sm:px-6 sm:pt-6 sm:pb-6"
    >
      <SectionHeading
        id="integrations-title"
        title={integrations.title}
        accent
        body={integrations.body}
        tone="tint"
        className="mb-4"
      />
      <ChatDemo />
      <LogoMarquee
        label={integrations.label}
        className="max-w-[1100px] bg-white py-2.5 [--marquee-duration:48s]"
        items={[
          { key: 'now', content: <GroupLabel>{integrations.now}</GroupLabel> },
          ...INTEGRATION_LOGOS.filter((logo) => logo.tag !== 'soon').map(integrationItem),
          { key: 'soon', content: <GroupLabel soon>{integrations.tags.soon}</GroupLabel> },
          ...INTEGRATION_LOGOS.filter((logo) => logo.tag === 'soon').map(integrationItem),
        ]}
      />
    </section>
  );
}

/** One app in the integrations strip: its logo, its name and, for the working ones, how it works. */
function integrationItem(logo: (typeof INTEGRATION_LOGOS)[number]) {
  const { tags } = copy.landing.integrations;
  return {
    key: logo.name,
    content: (
      <span className="flex items-center gap-2">
        <LogoMark logo={logo} className="size-[18px]" />
        <span
          className={cn(
            'text-[0.9375rem] whitespace-nowrap',
            logo.look === 'serif'
              ? 'font-display font-medium tracking-[-0.02em]'
              : logo.look === 'rounded'
                ? 'font-medium tracking-[-0.03em]'
                : 'font-semibold tracking-[-0.015em]',
          )}
        >
          {logo.name}
        </span>
        {logo.tag && logo.tag !== 'soon' && (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold whitespace-nowrap',
              TAG_COLOURS[logo.tag],
            )}
          >
            {tags[logo.tag]}
          </span>
        )}
      </span>
    ),
  };
}

/** Each tag coloured by what it means: chat green, where it runs blue, what it does for you orange. */
const TAG_COLOURS = {
  connector: 'bg-green-soft text-ink',
  mcpServer: 'bg-blue-soft text-ink',
  remote: 'bg-blue-soft text-ink',
  extension: 'bg-orange-soft text-danger-ink',
  forms: 'bg-orange-soft text-danger-ink',
} as const;

/** The label that starts each group in the integrations strip: available now, or coming soon. */
function GroupLabel({ soon = false, children }: { soon?: boolean; children: string }) {
  return (
    <span
      className={
        soon
          ? 'rounded-full bg-orange-soft px-3 py-1 text-xs font-bold whitespace-nowrap text-danger-ink'
          : 'rounded-full bg-green-soft px-3 py-1 text-xs font-bold whitespace-nowrap text-ink'
      }
    >
      {children}
    </span>
  );
}

/** Under the intro: companies whose roles people apply to, sized like the AI apps strip. */
export function CompaniesStrip() {
  const { companies } = copy.landing;
  return (
    <section aria-labelledby="companies-title" className="bg-paper px-[21px] py-6 sm:px-6">
      <p
        id="companies-title"
        className="mb-3 text-center font-display text-xl tracking-[-0.02em] text-ink sm:text-2xl"
      >
        {companies.title}
      </p>
      <LogoMarquee
        label={companies.label}
        className="max-w-[1100px] bg-white py-2.5 [--marquee-duration:40s]"
        items={COMPANY_LOGOS.map((logo) => ({
          key: logo.name,
          // Each company as a bubble: its logo and name, and a role it hires for under them.
          content: (
            <span className="grid justify-items-center gap-1 rounded-2xl border border-line-soft bg-paper px-4 py-2">
              <span className="flex items-center gap-2">
                <LogoMark logo={logo} className="size-[18px]" />
                <span className="text-[0.9375rem] font-semibold tracking-[-0.015em] whitespace-nowrap">
                  {logo.name}
                </span>
              </span>
              {companies.roles[logo.name] && (
                <span className="rounded-full bg-green-soft px-2.5 py-0.5 text-[0.6875rem] font-semibold whitespace-nowrap text-ink">
                  {companies.roles[logo.name]}
                </span>
              )}
            </span>
          ),
        }))}
      />
    </section>
  );
}
