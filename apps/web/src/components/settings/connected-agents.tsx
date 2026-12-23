import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import { type UseQueryResult, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { LinkIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import {
  AutoApplyRow,
  AutoApplySheet,
  autoApplyInAddress,
  type WithAutoApply,
} from '@/components/settings/auto-apply-sheet.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  AGENT_LEVELS,
  AGENT_SCOPES,
  type AgentLevel,
  type AgentScope,
  changeScopes,
  disconnect,
  GRANTS_QUERY_KEY,
  type Grants,
  type GrantView,
  levelOf,
  scopesAddedBy,
  scopesOfLevel,
} from '@/lib/api/grants.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

/** A UTC date (`2026-12-03`) as the person reads it: "Dec 3, 2026". */
function day(value: string): string {
  return new Intl.DateTimeFormat(copy.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

/** The page's own title, which keeps the person's place once no assistant is left. */
const PAGE_TITLE_ID = 'connect-title';

/** Live or expired (to connect again). Revoked ones are history (the audit log). */
function shownOf(grants: Grants | undefined): GrantView[] {
  return (grants?.grants ?? []).filter((g) => g.status !== 'revoked');
}

/**
 * #238 (decision 0027): the assistants the person has allowed, first on the AI assistants page: what
 * each may do (#849: three plain choices, or one by one), when it was last used and when it
 * disconnects unused, and Disconnect. A disconnected assistant's writes stop at once, its reads
 * within a minute. Nothing at all until one is connected, unless reading them failed.
 */
export function ConnectedAgents({
  grants,
  say,
}: {
  /** The person's grants (`useGrants`), which the page waits for too. */
  grants: UseQueryResult<Grants>;
  say: (words: string) => void;
}) {
  const text = copy.connectPage.agents;
  // Focusable (tabIndex -1), for after a disconnect.
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Whose auto-apply is open. Kept here, not on the card: a saved change is a new card.
  const [autoApplyOf, setAutoApplyOf] = useState<string | null>(autoApplyInAddress);
  const shown = shownOf(grants.data);
  const open = shown.find(
    (g): g is WithAutoApply =>
      g.platform === autoApplyOf && g.status === 'active' && g.autoApply !== undefined,
  );
  // Disconnected elsewhere while its auto-apply was open: the sheet goes, and the page says why.
  const wasOpen = useRef(false);
  const missing = autoApplyOf !== null && grants.data !== undefined && !open;
  useEffect(() => {
    if (missing) {
      setAutoApplyOf(null);
      if (wasOpen.current) say(text.changed);
    }
    wasOpen.current = open !== undefined;
  }, [missing, open, say, text.changed]);

  if (!grants.isFetched || (grants.data && shown.length === 0)) return null;
  return (
    <Section
      id="connect-agents"
      headingRef={headingRef}
      icon={<LinkIcon className="size-[22px]" />}
      title={text.title}
      line={text.line}
    >
      <QueryRegion
        className="mt-[21px]"
        query={grants}
        skeleton={{ kind: 'block', rows: 2 }}
        label={text.loading}
        error={
          <LoadFailed
            error={grants.error}
            message={text.loadFailed}
            retry={copy.connectPage.retry}
            onRetry={() => grants.refetch()}
            retrying={grants.isFetching}
          />
        }
      >
        {(data) => (
          <ul className="m-0 grid list-none gap-4 p-0">
            {shownOf(data).map((grant, _, all) => (
              // A saved change (or one made elsewhere) starts its card from what is stored.
              <li key={`${grant.grantId}:${grant.version}`}>
                <Agent
                  grant={grant}
                  say={say}
                  only={all.length === 1}
                  onAutoApply={() => setAutoApplyOf(grant.platform)}
                />
              </li>
            ))}
          </ul>
        )}
      </QueryRegion>
      {open && <AutoApplySheet grant={open} onClose={() => setAutoApplyOf(null)} />}
    </Section>
  );
}

/** What a choice holds, in words: every permission it adds, and the choice it builds on. */
function levelLine(level: AgentLevel): string {
  const text = copy.connectPage.agents;
  const added = scopesAddedBy(level).map((scope) => text.can[scope]);
  return fill(text.levels[level].line, {
    list: new Intl.ListFormat(copy.locale, { type: 'conjunction' }).format(added),
  });
}

function Agent({
  grant,
  say,
  only,
  onAutoApply,
}: {
  grant: GrantView;
  say: (words: string) => void;
  /** The one assistant listed: once disconnected, the whole list goes. */
  only: boolean;
  onAutoApply: () => void;
}) {
  const text = copy.connectPage.agents;
  const api = useApi();
  const queryClient = useQueryClient();
  const [ticked, setTicked] = useState<Set<AgentScope>>(() => new Set(grant.scopes));
  // #849: the tick boxes are open when asked for, or when what is saved is none of the choices.
  const [oneByOne, setOneByOne] = useState(() => levelOf(grant.scopes) === undefined);
  const level = levelOf(ticked);
  const [busy, setBusy] = useState<'saving' | 'disconnecting' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const active = grant.status === 'active';
  const changed =
    ticked.size !== grant.scopes.length || grant.scopes.some((scope) => !ticked.has(scope));

  const refresh = () => queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });
  const failed = async (failure: unknown) => {
    if (failure instanceof ApiError && (failure.status === 409 || failure.status === 404)) {
      // The card starts again from what is saved (a new version remounts it): said aloud, from
      // the page's live region, which outlasts the card.
      say(text.changed);
      await refresh();
    } else {
      setError(text.failed);
    }
  };

  const save = async () => {
    if (busy) return;
    if (ticked.size === 0) {
      setError(text.atLeastOne);
      return;
    }
    setBusy('saving');
    setError(null);
    try {
      await changeScopes(api, grant, [...ticked]);
      await refresh();
      say(text.saved);
      // The saved card is a new one: keep the person's place on it.
      document.getElementById(`agent-${grant.platform}`)?.focus();
    } catch (failure) {
      await failed(failure);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy('disconnecting');
    setError(null);
    try {
      await disconnect(api, grant.platform);
      await refresh();
      say(fill(text.disconnected, { name: grant.name }));
      // Its card is gone: the list's heading keeps the person's place (the page's, if none is left).
      document.getElementById(only ? PAGE_TITLE_ID : 'connect-agents-title')?.focus();
    } catch (failure) {
      await failed(failure);
    } finally {
      setBusy(null);
    }
  };

  return (
    <article
      aria-labelledby={`agent-${grant.platform}`}
      className="grid gap-4 rounded-[21px] border border-line-soft bg-paper p-[21px]"
    >
      <header className="grid gap-1">
        <h3
          id={`agent-${grant.platform}`}
          tabIndex={-1}
          className="m-0 text-base font-[650] outline-none"
        >
          {grant.name}
        </h3>
        <p className="m-0 text-[0.8125rem] text-muted-foreground">
          {active
            ? [
                fill(text.lastUsed, { date: day(grant.lastUsedOn) }),
                ...(grant.expiresOn ? [fill(text.expiresOn, { date: day(grant.expiresOn) })] : []),
              ].join(' · ')
            : text.expired}
        </p>
        {/* #246: a shared grant covers every app on the shared client. */}
        {isAgentPlatform(grant.platform) && AGENT_PLATFORMS[grant.platform].shared && (
          <p className="m-0 text-[0.8125rem] text-muted-foreground">{text.shared}</p>
        )}
      </header>
      {active && (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset
            className="m-0 grid min-w-0 gap-3 border-0 p-0"
            aria-describedby={error ? errorId : undefined}
          >
            <legend className="mb-2 p-0 text-[0.9375rem] font-[650]">
              {fill(text.mayLabel, { name: grant.name })}
            </legend>
            {AGENT_LEVELS.map((each) => (
              <Choice
                key={each}
                name={`may-${grant.platform}`}
                title={text.levels[each].title}
                line={levelLine(each)}
                checked={!oneByOne && level === each}
                disabled={busy !== null}
                onChoose={() => {
                  setTicked(new Set(scopesOfLevel(each)));
                  setOneByOne(false);
                  setError(null);
                }}
              />
            ))}
            {/* What is ticked stays, to start from. */}
            <Choice
              name={`may-${grant.platform}`}
              title={text.oneByOne}
              line={fill(level ? text.oneByOneLine : text.custom, {
                count: String(ticked.size),
                total: String(AGENT_SCOPES.length),
              })}
              checked={oneByOne}
              disabled={busy !== null}
              onChoose={() => {
                setOneByOne(true);
                setError(null);
              }}
            />
          </fieldset>
          {oneByOne && (
            <fieldset className="m-0 ms-7 grid min-w-0 gap-2.5 border-0 p-0">
              <legend className="sr-only">{text.oneByOne}</legend>
              {AGENT_SCOPES.map((scope) => (
                <label
                  key={scope}
                  className="flex cursor-pointer items-start gap-2.5 text-[0.9375rem]"
                >
                  <input
                    type="checkbox"
                    checked={ticked.has(scope)}
                    disabled={busy !== null}
                    onChange={(event) => {
                      const next = new Set(ticked);
                      if (event.target.checked) next.add(scope);
                      else next.delete(scope);
                      setTicked(next);
                      setError(null);
                    }}
                    className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green"
                  />
                  {copy.agentScopes[scope]}
                </label>
              ))}
            </fieldset>
          )}
          {error && (
            <p id={errorId} role="alert" className="m-0 text-sm font-[650] text-danger-ink">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={!changed || busy === 'disconnecting'}
              pending={busy === 'saving'}
              pendingLabel={text.saving}
            >
              {text.save}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy === 'saving'}
              pending={busy === 'disconnecting'}
              pendingLabel={text.disconnecting}
              onClick={() => void remove()}
            >
              {text.disconnect}
            </Button>
          </div>
        </form>
      )}
      {/* #248: auto-apply, for a live grant. */}
      {active && grant.autoApply && (
        <AutoApplyRow grant={{ ...grant, autoApply: grant.autoApply }} onOpen={onAutoApply} />
      )}
      {!active && (
        // Expired, but still stored as allowed: it can be disconnected all the same.
        <div className="grid gap-3">
          {error && (
            <p role="alert" className="m-0 text-sm font-[650] text-danger-ink">
              {error}
            </p>
          )}
          <div>
            <Button
              type="button"
              variant="outline"
              pending={busy === 'disconnecting'}
              pendingLabel={text.disconnecting}
              onClick={() => void remove()}
            >
              {text.disconnect}
            </Button>
          </div>
        </div>
      )}
    </article>
  );
}

/** One of the plain choices (a radio button): its title names it, its line says what it holds. */
function Choice({
  name,
  title,
  line,
  checked,
  disabled,
  onChoose,
}: {
  name: string;
  title: string;
  line: string;
  checked: boolean;
  disabled: boolean;
  onChoose: () => void;
}) {
  const id = useId();
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-line`}
        className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green"
      />
      <span className="grid min-w-0 gap-0.5">
        <span id={`${id}-title`} className="text-[0.9375rem] font-[650]">
          {title}
        </span>
        <span id={`${id}-line`} className="text-[0.8125rem] text-muted-foreground">
          {line}
        </span>
      </span>
    </label>
  );
}
