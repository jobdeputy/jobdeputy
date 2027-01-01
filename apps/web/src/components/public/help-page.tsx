import { DEFAULT_CHAT_MESSAGES_PER_DAY } from '@jobdeputy/shared/chat';
import { AGENT_SCOPES } from '@jobdeputy/shared/grants';
import {
  PRACTICE_QUESTIONS,
  PRACTICE_STEPS,
  PRACTICE_STEPS_PER_DAY,
} from '@jobdeputy/shared/practice';
import { PageIntro } from '@/components/page-intro.tsx';
import { PRIVACY_PATH } from '@/components/public/public-paths.ts';
import { QuestionList, TEXT_LINK_CLASS } from '@/components/public/question-list.tsx';
import { useConnect } from '@/components/public/use-connect.ts';
import { Claude, ClaudeCode } from '@/components/settings/connect-page.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import { type McpConnect, readMcpConnect } from '@/lib/config.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #304: the public help page (`/help`), what the store listings link to: connecting from Claude
 * (the same steps and values as Settings, Connect, from the site's public config) and from
 * ChatGPT, the browser extension, what each permission lets an assistant do, and how to reach us.
 * Laid out as a QuestionList, like the privacy policy; Claude's steps start open.
 */
export function HelpPage({
  read = readMcpConnect,
}: {
  /** Where the connect values come from (the tests give their own). */
  read?: () => Promise<McpConnect | null>;
} = {}) {
  const text = copy.helpPage;
  const { connect, pending } = useConnect(read);
  const { spoken, say } = useSaying();
  // #857: only where the site has the in-app chat (not prod, nor the page as the build renders it).
  const chat = Boolean(useChatEndpoint());
  return (
    <>
      <PageIntro id="help-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      <QuestionList
        label={text.sectionsLabel}
        readMore={text.readMore}
        questions={[
          {
            id: 'help-claude',
            title: text.claude.title,
            summary: <p className="m-0">{text.claude.summary}</p>,
            open: true,
            details: connect ? (
              <>
                <Claude connect={connect} say={say} />
                <ClaudeCode connect={connect} say={say} pending={pending} />
              </>
            ) : (
              <p className="m-0 text-muted-foreground">
                {pending ? copy.connectPage.loading : text.claude.signInForValues}
              </p>
            ),
          },
          {
            id: 'help-chatgpt',
            title: text.chatgpt.title,
            summary: <p className="m-0">{text.chatgpt.summary}</p>,
          },
          {
            id: 'help-extension',
            title: text.extension.title,
            summary: <p className="m-0">{text.extension.summary}</p>,
            details: (
              <>
                <p className="m-0">{text.extension.permissionsLine}</p>
                <dl className="m-0 grid gap-4">
                  {text.extension.permissions.map((permission) => (
                    <div key={permission.name} className="grid gap-1">
                      <dt className="font-[700]">{permission.name}</dt>
                      <dd className="m-0 text-muted-foreground">{permission.why}</dd>
                    </div>
                  ))}
                </dl>
              </>
            ),
          },
          ...(chat
            ? [
                {
                  id: 'help-chat',
                  title: text.chat.title,
                  summary: (
                    <p className="m-0">
                      {fill(text.chat.summary, { count: String(DEFAULT_CHAT_MESSAGES_PER_DAY) })}
                    </p>
                  ),
                },
                {
                  id: 'help-practice',
                  title: text.practice.title,
                  summary: (
                    <p className="m-0">
                      {fill(text.practice.summary, {
                        questions: String(PRACTICE_QUESTIONS),
                        practices: String(Math.floor(PRACTICE_STEPS_PER_DAY / PRACTICE_STEPS)),
                      })}
                    </p>
                  ),
                },
              ]
            : []),
          {
            id: 'help-permissions',
            title: text.permissions.title,
            summary: <p className="m-0">{text.permissions.summary}</p>,
            details: (
              <>
                <p className="m-0">{text.permissions.scopesLine}</p>
                <dl className="m-0 grid gap-4">
                  {AGENT_SCOPES.map((scope) => (
                    <div key={scope} className="grid gap-1">
                      <dt className="font-[700]">{copy.agentScopes[scope]}</dt>
                      <dd className="m-0 text-muted-foreground">
                        {text.permissions.scopes[scope]}
                      </dd>
                    </div>
                  ))}
                </dl>
                <ul className="m-0 grid list-disc gap-2 ps-5">
                  {text.permissions.always.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            ),
          },
          {
            id: 'help-contact',
            title: text.contact.title,
            summary: (
              <>
                <p className="m-0">
                  {text.contact.line}
                  <a href={`mailto:${copy.support.email}`} className={TEXT_LINK_CLASS}>
                    {copy.support.email}
                  </a>
                  .
                </p>
                <p className="m-0">
                  {text.contact.privacyBefore}
                  <a
                    href={PRIVACY_PATH}
                    onClick={(event) => followLink(event, PRIVACY_PATH)}
                    className={TEXT_LINK_CLASS}
                  >
                    {text.contact.privacyLink}
                  </a>
                  {text.contact.privacyAfter}
                </p>
              </>
            ),
          },
        ]}
      />
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </>
  );
}
