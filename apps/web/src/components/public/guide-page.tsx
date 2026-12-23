import type { ReactNode } from 'react';
import { PageIntro } from '@/components/page-intro.tsx';
import { GUIDE_LINKS, type Guide, guideParts } from '@/components/public/guides.ts';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { useConnect } from '@/components/public/use-connect.ts';
import { Claude, ClaudeCode, Value } from '@/components/settings/connect-page.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type McpConnect, readMcpConnect } from '@/lib/config.ts';
import { followLink } from '@/lib/router.ts';

/** A paragraph with its link slots (`{help}`, `{claudeGuide}` and the others) as links, opened here. */
function withLinks(text: string): ReactNode[] {
  return guideParts(text).map((part, index) => {
    const link = GUIDE_LINKS[part];
    if (!link) return part;
    const [path, name] = link;
    return (
      <a
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed sentence, in order.
        key={index}
        href={path}
        onClick={(event) => followLink(event, path)}
        className={TEXT_LINK_CLASS}
      >
        {name}
      </a>
    );
  });
}

/**
 * #788: a public guide page, laid out as the crawler's page is: every question answered in full,
 * since a person who came from a search for one of them should not have to open anything.
 * `extras` adds to a question, by its id, what words alone can't give (the connect steps).
 */
export function GuidePage({
  guide,
  extras = {},
}: {
  guide: Guide;
  extras?: Readonly<Record<string, ReactNode>>;
}) {
  return (
    <>
      <PageIntro
        id="guide-title"
        eyebrow={copy.guides.eyebrow}
        title={guide.title}
        intro={guide.intro}
      />
      <QuestionList
        label={guide.sectionsLabel}
        readMore=""
        questions={guide.sections.map((section) => ({
          id: `guide-${section.id}`,
          title: section.title,
          summary: (
            <>
              {section.answer.map((paragraph) => (
                <p key={paragraph} className="m-0">
                  {withLinks(paragraph)}
                </p>
              ))}
              {section.points ? (
                <ul className="m-0 grid list-disc gap-2 ps-5">
                  {section.points.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              ) : null}
              {section.examples ? (
                <ul aria-label={guide.examplesLabel} className="m-0 grid list-none gap-2 p-0">
                  {section.examples.map((item) => (
                    <li
                      key={item}
                      className="rounded-[14px] border border-line-soft bg-surface-strong px-[15px] py-2.5"
                    >
                      {fill(copy.guides.quoted, { item })}
                    </li>
                  ))}
                </ul>
              ) : null}
              {extras[section.id] ?? null}
            </>
          ),
        }))}
      />
    </>
  );
}

/**
 * #788: the guide to using JobDeputy from Claude (`/job-search-with-claude`). Its connect steps
 * are the ones Settings and the help page show, with the site's own values.
 */
export function ClaudeGuidePage({
  read = readMcpConnect,
}: {
  /** Where the connect values come from (the tests give their own). */
  read?: () => Promise<McpConnect | null>;
} = {}) {
  const { connect, pending } = useConnect(read);
  const { spoken, say } = useSaying();
  const missing = (
    <p className="m-0 text-muted-foreground">
      {pending ? copy.connectPage.loading : copy.helpPage.claude.signInForValues}
    </p>
  );
  return (
    <>
      <GuidePage
        guide={copy.guides.claude}
        extras={{
          connect: connect ? <Claude connect={connect} say={say} /> : missing,
          // Without values, where to find them is said once, under Claude's own steps.
          'claude-code': connect ? (
            <ClaudeCode connect={connect} say={say} pending={pending} />
          ) : null,
        }}
      />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </>
  );
}

/**
 * #788: the guide to using JobDeputy from Cursor, VS Code, OpenAI Codex and other MCP apps
 * (`/job-search-with-cursor-vscode-codex`). It shows the server address, which every one of them
 * takes; the shared OAuth Client ID stays on the signed-in Connect page, where the answer sends
 * the apps that need it.
 */
export function CodingAppsGuidePage({
  read = readMcpConnect,
}: {
  /** Where the connect values come from (the tests give their own). */
  read?: () => Promise<McpConnect | null>;
} = {}) {
  const { connect, pending } = useConnect(read);
  const { spoken, say } = useSaying();
  return (
    <>
      <GuidePage
        guide={copy.guides.codingApps}
        extras={{
          connect: connect ? (
            <Value label={copy.connectPage.address} value={connect.url} say={say} multiline />
          ) : (
            <p className="m-0 text-muted-foreground">
              {pending ? copy.connectPage.loading : copy.helpPage.claude.signInForValues}
            </p>
          ),
        }}
      />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </>
  );
}
