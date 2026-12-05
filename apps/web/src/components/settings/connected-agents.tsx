import { AGENT_PLATFORMS, isAgentPlatform } from '@jobdeputy/shared/grants';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { LinkIcon } from '@/components/icons.tsx';
import { Section } from '@/components/section.tsx';
import { AutoApplySetting } from '@/components/settings/auto-apply-setting.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  AGENT_SCOPES,
  type AgentScope,
  changeScopes,
  disconnect,
  GRANTS_QUERY_KEY,
  type GrantView,
  useGrants,
} from '@/lib/api/grants.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

/** A UTC date (`2026-12-03`) as the person reads it: "Dec 3, 2026". */
function day(value: string): string {
  return new Intl.DateTimeFormat(copy.locale, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(new Date(`${value.slice(0, 10)}T00:00:00Z`));
}

/**
 * #238 (decision 0027): the assistants the person has allowed, on the Assistants page: what each
 * may do (ticked, changeable), when it was last used and when it disconnects unused, and
 * Disconnect. A disconnected assistant's writes stop at once, its reads within a minute.
 */
export function ConnectedAgents({ say }: { say: (words: string) => void }) {
  const text = copy.connectPage.agents;
  // Focusable (tabIndex -1), for after a disconnect.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const grants = useGrants();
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
        {(data) => {
          // Revoked ones are history (the audit log); expired ones are said, to connect again.
          const shown = data.grants.filter((g) => g.status !== 'revoked');
          return shown.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">{text.none}</p>
          ) : (
            <ul className="m-0 grid list-none gap-4 p-0">
              {shown.map((grant) => (
                // A saved change (or one made elsewhere) starts its card from what is stored.
                <li key={`${grant.grantId}:${grant.version}`}>
                  <Agent grant={grant} say={say} />
                </li>
              ))}
            </ul>
          );
        }}
      </QueryRegion>
    </Section>
  );
}

function Agent({ grant, say }: { grant: GrantView; say: (words: string) => void }) {
  const text = copy.connectPage.agents;
  const api = useApi();
  const queryClient = useQueryClient();
  const [ticked, setTicked] = useState<Set<AgentScope>>(() => new Set(grant.scopes));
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
      // Its card is gone: the list's heading keeps the person's place.
      document.getElementById('connect-agents-title')?.focus();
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
            className="m-0 grid gap-2.5 border-0 p-0"
            aria-describedby={error ? errorId : undefined}
          >
            <legend className="mb-2 p-0 text-[0.9375rem] font-[650]">
              {fill(text.mayLabel, { name: grant.name })}
            </legend>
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
        <AutoApplySetting grant={{ ...grant, autoApply: grant.autoApply }} say={say} />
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
