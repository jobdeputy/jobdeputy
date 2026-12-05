import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import { useQuery } from '@tanstack/react-query';
import { LinkIcon, MailIcon, PuzzleIcon, ShieldIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { SectionLinks } from '@/components/public/public-layout.tsx';
import { PRIVACY_PATH } from '@/components/public/public-paths.ts';
import { Section } from '@/components/section.tsx';
import { Claude, ClaudeCode } from '@/components/settings/connect-page.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { copy } from '@/copy/index.ts';
import { type McpConnect, readMcpConnect } from '@/lib/config.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #304: the public help page (`/help`), what the store listings link to: connecting from Claude
 * (the same steps and values as Settings, Connect, from the site's public config) and from
 * ChatGPT, the browser extension, what each permission lets an assistant do, and how to reach us.
 * Section links at the top go to each part.
 */
export function HelpPage({
  read = readMcpConnect,
}: {
  /** Where the connect values come from (the tests give their own). */
  read?: () => Promise<McpConnect | null>;
} = {}) {
  const text = copy.helpPage;
  // No retry or error state of its own: without values, the steps say where to find them.
  const values = useQuery({
    queryKey: ['mcp-connect'],
    queryFn: read,
    staleTime: Infinity,
    retry: false,
  });
  const connect = values.data ?? null;
  const { spoken, say } = useSaying();
  return (
    <>
      <PageIntro id="help-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <SectionLinks
        label={text.sectionsLabel}
        links={text.sections.map((section) => ({ href: `#${section.id}`, label: section.label }))}
      />
      <div id="help-claude" className="grid gap-8">
        {connect ? (
          <>
            <Claude connect={connect} say={say} />
            <ClaudeCode connect={connect} say={say} />
          </>
        ) : (
          <Section
            id="help-claude-steps"
            icon={<LinkIcon className="size-[22px]" />}
            title={copy.connectPage.claude.title}
            line={values.isPending ? copy.connectPage.loading : text.claude.signInForValues}
          >
            {null}
          </Section>
        )}
      </div>
      <div id="help-chatgpt">
        <Section
          id="help-chatgpt-steps"
          icon={<LinkIcon className="size-[22px]" />}
          title={text.chatgpt.title}
          line={text.chatgpt.line}
        >
          {null}
        </Section>
      </div>
      <div id="help-extension">
        <Section
          id="help-extension-steps"
          icon={<PuzzleIcon className="size-[22px]" />}
          title={text.extension.title}
          line={text.extension.line}
        >
          <dl className="m-0 mt-[21px] grid gap-4 text-[0.9375rem]">
            {text.extension.permissions.map((permission) => (
              <div key={permission.name} className="grid gap-1">
                <dt className="font-[700]">{permission.name}</dt>
                <dd className="m-0 text-muted-foreground">{permission.why}</dd>
              </div>
            ))}
          </dl>
        </Section>
      </div>
      <div id="help-permissions">
        <Section
          id="help-permissions-list"
          icon={<ShieldIcon className="size-[22px]" />}
          title={text.permissions.title}
          line={text.permissions.line}
        >
          <dl className="m-0 mt-[21px] grid gap-4 text-[0.9375rem]">
            {AGENT_SCOPES.map((scope) => (
              <div key={scope} className="grid gap-1">
                <dt className="font-[700]">{copy.agentScopes[scope]}</dt>
                <dd className="m-0 text-muted-foreground">{text.permissions.scopes[scope]}</dd>
              </div>
            ))}
          </dl>
          <ul className="m-0 mt-[21px] grid list-disc gap-2 ps-5 text-[0.9375rem]">
            {text.permissions.always.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Section>
      </div>
      <div id="help-contact">
        <Section
          id="help-contact-us"
          icon={<MailIcon className="size-[22px]" />}
          title={text.contact.title}
          line={text.contact.line}
        >
          <p className="m-0 mt-[21px] text-[0.9375rem]">
            <a
              href={`mailto:${copy.support.email}`}
              className="font-[650] text-green-ink underline underline-offset-3"
            >
              {copy.support.email}
            </a>
          </p>
          <p className="m-0 mt-3 text-sm text-muted-foreground">
            {text.contact.privacyBefore}
            <a
              href={PRIVACY_PATH}
              onClick={(event) => followLink(event, PRIVACY_PATH)}
              className="font-[650] text-green-ink underline underline-offset-3"
            >
              {text.contact.privacyLink}
            </a>
            {text.contact.privacyAfter}
          </p>
        </Section>
      </div>
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </>
  );
}
