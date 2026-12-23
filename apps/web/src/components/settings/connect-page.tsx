import {
  addToClaudeUrl,
  CLAUDE_CLIENT_DOCUMENT,
  CLAUDE_CODE_CLIENT_DOCUMENT,
  MCP_CALLBACK_PORT,
} from '@jobdeputy/shared/mcp';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChatIcon, KeyIcon, LinkIcon, SparkIcon, TerminalIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { Section } from '@/components/section.tsx';
import { ConnectedAgents } from '@/components/settings/connected-agents.tsx';
import { LoadFailed, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import { addressOnlyApps, admitsDocument, type McpConnect, readMcpConnect } from '@/lib/config.ts';
import { cn } from '@/lib/utils.ts';

/** How long a Copy button says Copied. */
const COPIED_FOR_MS = 2000;

/**
 * Claude Code's one command. #582: where the pool admits Claude Code's own client document, the
 * server's address is all it takes. Elsewhere `claudeCodeClientCommand`; none where the cell has
 * no Claude Code client.
 */
export function claudeCodeCommand(connect: McpConnect): string | undefined {
  if (admitsDocument(connect, CLAUDE_CODE_CLIENT_DOCUMENT)) {
    return `claude mcp add --transport http --scope user jobdeputy ${connect.url}`;
  }
  return claudeCodeClientCommand(connect);
}

/** A Cognito client ID's length, for a place kept for one. */
const CLIENT_ID_LENGTH = 25;

/**
 * The command with Claude Code's own client ID (#243: never the hosted Claude client's, which no
 * longer returns to localhost) and the fixed port it signs in back to. For a pool that admits no
 * document, and (#582) for a Claude Code too old to send its own, which the address alone can't
 * sign in. None where the cell has no Claude Code client.
 */
export function claudeCodeClientCommand({
  url,
  claudeCodeClientId,
}: McpConnect): string | undefined {
  if (!claudeCodeClientId) return undefined;
  return `claude mcp add --transport http --scope user --client-id ${claudeCodeClientId} --callback-port ${MCP_CALLBACK_PORT} jobdeputy ${url}`;
}

/**
 * #122: the Connect page (`/settings/connect`): how to use JobDeputy from an AI assistant through
 * its MCP server. #582: where the pool admits the apps' own client documents, Claude takes the
 * server's address alone (a button opens Claude's own dialog with it filled in), and so do Claude
 * Code's one command and VS Code. Elsewhere Claude's custom connector also takes, under Advanced
 * settings, its OAuth Client ID. Each value has a Copy button. ChatGPT waits on a check from the
 * maintainer's account. Where the cell has no MCP server, the page says so.
 */
export function ConnectPage({
  read = readMcpConnect,
}: {
  /** Where the values come from (the tests give their own). */
  read?: () => Promise<McpConnect | null>;
} = {}) {
  const text = copy.connectPage;
  const values = useQuery({ queryKey: ['mcp-connect'], queryFn: read, staleTime: Infinity });
  const { spoken, say } = useSaying();
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro id="connect-title" eyebrow={text.eyebrow} title={text.title} intro={text.intro} />
      {/* #238: first, what connected assistants may do (the consent page links here). */}
      <ConnectedAgents say={say} />
      <QueryRegion
        query={values}
        skeleton={{ kind: 'block', rows: 3 }}
        label={text.loading}
        error={
          <LoadFailed
            error={values.error}
            message={text.loadFailed}
            retry={text.retry}
            onRetry={() => values.refetch()}
            retrying={values.isFetching}
          />
        }
      >
        {(connect) =>
          connect ? (
            <div className="grid gap-8">
              <Claude connect={connect} say={say} />
              <ClaudeCode connect={connect} say={say} />
              <Section
                id="connect-chatgpt"
                icon={<LinkIcon className="size-[22px]" />}
                title={text.chatgpt.title}
                line={text.chatgpt.line}
              >
                {null}
              </Section>
              {connect.genericClientId ? (
                <OtherApps connect={connect} clientId={connect.genericClientId} say={say} />
              ) : null}
              <Examples />
            </div>
          ) : (
            <p className="m-0 text-sm text-muted-foreground">{text.unavailable}</p>
          )
        }
      </QueryRegion>
      <p role="status" className="sr-only">
        {spoken}
      </p>
    </div>
  );
}

export function Claude({ connect, say }: { connect: McpConnect; say: (words: string) => void }) {
  const text = copy.connectPage;
  const [first, address, client, last] = text.claude.steps;
  const steps =
    'm-0 mt-[21px] grid list-decimal gap-4 ps-5 text-[0.9375rem] marker:font-[700] marker:text-ink-soft';
  if (admitsDocument(connect, CLAUDE_CLIENT_DOCUMENT)) {
    const [open, finish] = text.claude.addSteps;
    return (
      <Section
        id="connect-claude"
        icon={<SparkIcon className="size-[22px]" />}
        title={text.claude.title}
        line={text.claude.line}
      >
        <ol className={steps}>
          <li>
            <div className="grid justify-items-start gap-2">
              {open}
              <Button asChild>
                <a href={addToClaudeUrl(connect.url)} target="_blank" rel="noopener noreferrer">
                  {text.claude.add}
                  <span className="sr-only"> {text.newTab}</span>
                </a>
              </Button>
            </div>
          </li>
          <li>{finish}</li>
        </ol>
        <div className="mt-6 grid gap-2">
          <p className="m-0 text-sm text-muted-foreground">{text.claude.byHand}</p>
          <Value label={text.address} value={connect.url} say={say} multiline />
        </div>
      </Section>
    );
  }
  return (
    <Section
      id="connect-claude"
      icon={<SparkIcon className="size-[22px]" />}
      title={text.claude.title}
      line={text.claude.line}
    >
      <ol className={steps}>
        <li>{first}</li>
        {/* A list item stays one (its number shows); the value sits in a grid inside it. */}
        <li>
          <div className="grid gap-2">
            {address}
            <Value label={text.address} value={connect.url} say={say} multiline />
          </div>
        </li>
        <li>
          <div className="grid gap-2">
            {client}
            <Value label={text.clientId} value={connect.clientId} say={say} />
          </div>
        </li>
        <li>{last}</li>
      </ol>
    </Section>
  );
}

export function ClaudeCode({
  connect,
  say,
  pending = false,
}: {
  connect: McpConnect;
  say: (words: string) => void;
  /** The cell's client ID is still being read: its command's place is kept, unseen. */
  pending?: boolean;
}) {
  const text = copy.connectPage;
  const command = claudeCodeCommand(connect);
  // #582: the address alone needs a Claude Code that sends its own client document.
  const older = admitsDocument(connect, CLAUDE_CODE_CLIENT_DOCUMENT)
    ? claudeCodeClientCommand(
        pending ? { ...connect, claudeCodeClientId: 'x'.repeat(CLIENT_ID_LENGTH) } : connect,
      )
    : undefined;
  return (
    <Section
      id="connect-claude-code"
      icon={<TerminalIcon className="size-[22px]" />}
      title={text.claudeCode.title}
      line={text.claudeCode.line}
    >
      <div className="mt-[21px]">
        {command ? (
          <Value label={text.command} value={command} say={say} multiline />
        ) : (
          <p className="m-0 text-sm text-muted-foreground">{text.claudeCode.unavailable}</p>
        )}
      </div>
      {older ? (
        <div className={cn('mt-6 grid gap-2', pending && 'invisible')}>
          <p className="m-0 text-sm text-muted-foreground">{text.claudeCode.older}</p>
          <Value label={text.claudeCode.olderCommand} value={older} say={say} multiline />
        </div>
      ) : null}
    </Section>
  );
}

/**
 * The "Other apps" card's line. #582, #586: it first names the apps whose own client document
 * the pool admits (VS Code, Codex), which need only the address; the rest take the shared
 * client ID as before.
 */
export function otherAppsLine(connect: McpConnect): string {
  const text = copy.connectPage.otherApps;
  const names = addressOnlyApps(connect).map((app) => text.apps[app]);
  const last = names.pop();
  if (last === undefined) return text.line;
  if (names.length === 0) return fill(text.lineAddressOnly, { apps: last });
  return fill(text.lineAddressOnlyMany, {
    apps: fill(text.and, { most: names.join(', '), last }),
  });
}

/** #246: any other MCP app, through the one shared client (one grant for them all). */
function OtherApps({
  connect,
  clientId,
  say,
}: {
  connect: McpConnect;
  clientId: string;
  say: (words: string) => void;
}) {
  const text = copy.connectPage.otherApps;
  return (
    <Section
      id="connect-other-apps"
      icon={<KeyIcon className="size-[22px]" />}
      title={text.title}
      line={otherAppsLine(connect)}
    >
      <div className="mt-[21px] grid gap-4">
        <Value label={copy.connectPage.address} value={connect.url} say={say} multiline />
        <Value label={copy.connectPage.clientId} value={clientId} say={say} />
        <p className="m-0 text-sm text-muted-foreground">{text.shared}</p>
      </div>
    </Section>
  );
}

function Examples() {
  const text = copy.connectPage.examples;
  return (
    <Section
      id="connect-examples"
      icon={<ChatIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <ul aria-label={text.label} className="m-0 mt-[21px] grid list-none gap-2 p-0">
        {text.items.map((item) => (
          <li
            key={item}
            className="rounded-[14px] border border-line-soft bg-surface-strong px-[15px] py-2.5 text-[0.9375rem]"
          >
            {fill(text.quoted, { item })}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/**
 * A value to paste elsewhere: shown whole in a labelled read-only field, with Copy. A
 * refused clipboard says so, and the text can still be selected.
 */
export function Value({
  label,
  value,
  say,
  multiline = false,
}: {
  label: string;
  value: string;
  say: (words: string) => void;
  /** A value that can be long (the address, the command): it wraps over lines. */
  multiline?: boolean;
}) {
  const text = copy.connectPage;
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  // "Copied" for a moment, so a later Copy shows again that it worked.
  const back = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(back.current), []);
  // Each Copy's own number: only the newest one's result shows.
  const attempt = useRef(0);
  async function copyValue() {
    const mine = ++attempt.current;
    clearTimeout(back.current);
    // A failure shown again is a new alert, so it is read again.
    setState('idle');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(value);
      if (mine !== attempt.current) return;
      setState('copied');
      say(fill(text.copiedWhat, { what: label }));
      clearTimeout(back.current);
      back.current = setTimeout(() => setState('idle'), COPIED_FOR_MS);
    } catch {
      // Said by the alert below.
      if (mine === attempt.current) setState('failed');
    }
  }
  const id = useId();
  // A long value's box is as tall as its lines at this width, in every browser.
  const area = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new value (Help's command, once the config answers) can take more lines.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    };
    fit();
    // Whenever its width changes (the window, the button beside it saying Copied).
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [value]);
  // A read-only field: labelled, selectable and copyable by hand too; long values (the command)
  // wrap in a box of their own height.
  const box =
    'min-w-0 flex-1 resize-none rounded-[14px] border border-line bg-surface-strong px-[15px] py-2.5 font-mono text-[0.8125rem] text-ink outline-none focus:border-green focus:shadow-[0_0_0_4px_var(--color-green-wash)]';
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-[0.8125rem] font-[680] tracking-[0.01em]">
        {label}
      </label>
      <div className="flex flex-wrap items-start gap-2">
        {multiline ? (
          <textarea
            ref={area}
            id={id}
            readOnly
            value={value}
            rows={1}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className={box}
          />
        ) : (
          <input
            id={id}
            readOnly
            value={value}
            spellCheck={false}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className={cn(box, 'min-h-11')}
          />
        )}
        <Button variant="outline" onClick={() => void copyValue()}>
          {state === 'copied' ? text.copied : text.copy}
          <span className="sr-only"> {label}</span>
        </Button>
      </div>
      {state === 'failed' && (
        <p role="alert" className="m-0 text-[0.8125rem] font-[650] text-danger-ink">
          {text.copyFailed}
        </p>
      )}
    </div>
  );
}
