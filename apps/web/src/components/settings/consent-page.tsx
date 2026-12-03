import { AGENT_PLATFORMS, CONSENT_PATH } from '@jobdeputy/shared/grants';
import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { LoadFailed } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  AGENT_SCOPES,
  type AgentScope,
  activeGrant,
  allowScopes,
  type ConsentAsk,
  GRANTS_QUERY_KEY,
  type Grants,
  readConsentAsk,
  useGrants,
} from '@/lib/api/grants.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';
import { rememberReturnTo } from '@/lib/auth/return-to.ts';
import { followLink } from '@/lib/router.ts';

export { CONSENT_PATH };

/** Where the person sees and changes their connected assistants. */
const ASSISTANTS_PATH = '/settings/connect';

/**
 * #238 (decision 0027): the consent page. An assistant refused for want of a grant links here
 * (`/connect?platform&scopes&acct`, a link JobDeputy built). It names the assistant from the
 * registry only, shows who is signed in, and grants to that account only on an explicit Allow:
 * a link made for another account (`acct`) is blocked, with a way to sign out. Nothing is stored
 * until Allow; Cancel grants nothing.
 */
export function ConsentPage({
  email,
  onSignedOut,
  search = window.location.search,
}: {
  email: string;
  onSignedOut: () => void;
  /** The link's query (the tests give their own). */
  search?: string;
}) {
  const text = copy.consentPage;
  const ask = readConsentAsk(search);
  const grants = useGrants();
  if (!ask) {
    return (
      <Frame title={text.badLinkTitle} email={email}>
        <p className="m-0 text-[0.9375rem]">{text.badLink}</p>
      </Frame>
    );
  }
  return (
    <QueryRegion
      query={grants}
      skeleton={{ kind: 'block', rows: 4 }}
      label={text.loading}
      error={
        <LoadFailed
          error={grants.error}
          message={text.loadFailed}
          retry={text.retry}
          onRetry={() => grants.refetch()}
          retrying={grants.isFetching}
        />
      }
    >
      {(data) =>
        ask.account !== data.account ? (
          <WrongAccount ask={ask} email={email} search={search} onSignedOut={onSignedOut} />
        ) : (
          <Consent ask={ask} grants={data} email={email} />
        )
      }
    </QueryRegion>
  );
}

function Frame({
  title,
  email,
  children,
}: {
  title: string;
  email: string;
  children: React.ReactNode;
}) {
  const text = copy.consentPage;
  return (
    <div className="grid w-full max-w-[640px] content-start gap-6">
      <PageIntro
        id="consent-title"
        eyebrow={text.eyebrow}
        title={title}
        intro={fill(text.signedInAs, { email })}
      />
      {children}
    </div>
  );
}

/** A link made for another account: nothing can be granted here; sign out to switch. */
function WrongAccount({
  ask,
  email,
  search,
  onSignedOut,
}: {
  ask: ConsentAsk;
  email: string;
  search: string;
  onSignedOut: () => void;
}) {
  const text = copy.consentPage;
  return (
    <Frame title={text.wrongAccountTitle} email={email}>
      <div
        role="alert"
        className="grid gap-4 rounded-[21px] border border-line-soft bg-surface p-[21px]"
      >
        <p className="m-0 text-[0.9375rem]">{fill(text.wrongAccount, { name: ask.name })}</p>
        <div>
          <SignOutButton
            onSignedOut={() => {
              // Back here once the right account signs in.
              rememberReturnTo(`${CONSENT_PATH}${search}`);
              onSignedOut();
            }}
          />
        </div>
      </div>
    </Frame>
  );
}

type Ended = { kind: 'allowed' } | { kind: 'cancelled' };

function Consent({ ask, grants, email }: { ask: ConsentAsk; grants: Grants; email: string }) {
  const text = copy.consentPage;
  const api = useApi();
  const queryClient = useQueryClient();
  const live = activeGrant(grants, ask.platform);
  const already = new Set<AgentScope>(live?.scopes ?? []);
  // What the assistant asked for starts ticked; what it already has shows as allowed.
  const [ticked, setTicked] = useState<Set<AgentScope>>(
    () => new Set(ask.scopes.filter((scope) => !already.has(scope))),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState<Ended | null>(null);
  const listId = useId();

  if (ended) {
    return (
      <Frame
        // A new frame for each outcome: its title is focused, as every page's is.
        key={ended.kind}
        title={
          ended.kind === 'allowed' ? fill(text.doneTitle, { name: ask.name }) : text.cancelledTitle
        }
        email={email}
      >
        <div role="status" className="grid gap-4">
          <p className="m-0 text-[0.9375rem]">
            {ended.kind === 'allowed'
              ? fill(text.doneLine, { name: ask.name })
              : text.cancelledLine}
          </p>
          <p className="m-0">
            <a
              href={ASSISTANTS_PATH}
              onClick={(event) => followLink(event, ASSISTANTS_PATH)}
              className="text-[0.9375rem] font-[650] text-green-ink underline underline-offset-4"
            >
              {text.manage}
            </a>
          </p>
        </div>
      </Frame>
    );
  }

  const allow = async () => {
    if (pending) return;
    if (ticked.size === 0) {
      setError(text.noneTicked);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await allowScopes(api, grants, ask.platform, [...ticked]);
      await queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });
      setEnded({ kind: 'allowed' });
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 409) {
        // Connected or changed meanwhile (another tab, the Assistants page): show what is saved.
        setError(text.changed);
        await queryClient.invalidateQueries({ queryKey: GRANTS_QUERY_KEY });
      } else {
        setError(text.failed);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Frame key="ask" title={fill(text.title, { name: ask.name })} email={email}>
      <form
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          void allow();
        }}
      >
        <p className="m-0 text-[0.9375rem] text-muted-foreground">{text.intro}</p>
        {/* #243: where it signs in, so a person can tell Claude's apps from a program here. */}
        <p className="m-0 text-[0.9375rem] text-muted-foreground">
          {fill(text.signsInThrough, { where: ask.signsInThrough })}
        </p>
        {/* #246: one yes for many apps; said before the person allows it. */}
        {AGENT_PLATFORMS[ask.platform].shared && (
          <p className="m-0 text-[0.9375rem] font-[600]">{text.shared}</p>
        )}
        <fieldset
          className="m-0 grid gap-2.5 border-0 p-0"
          aria-describedby={error ? listId : undefined}
        >
          <legend className="mb-2 p-0 text-[0.9375rem] font-[650]">
            {fill(text.scopesLabel, { name: ask.name })}
          </legend>
          {AGENT_SCOPES.map((scope) => {
            const has = already.has(scope);
            return (
              <label
                key={scope}
                className="flex cursor-pointer items-start gap-2.5 text-[0.9375rem] has-[:disabled]:cursor-default"
              >
                <input
                  type="checkbox"
                  checked={has || ticked.has(scope)}
                  disabled={has || pending}
                  onChange={(event) => {
                    const next = new Set(ticked);
                    if (event.target.checked) next.add(scope);
                    else next.delete(scope);
                    setTicked(next);
                    setError(null);
                  }}
                  className="mt-1 size-[18px] shrink-0 cursor-pointer accent-green disabled:cursor-default"
                />
                <span>
                  {copy.agentScopes[scope]}
                  {has && (
                    <span className="ms-2 text-[0.8125rem] text-muted-foreground">
                      {text.already}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
        {error && (
          <p id={listId} role="alert" className="m-0 text-sm font-[650] text-danger-ink">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" pending={pending} pendingLabel={text.allowing}>
            {text.allow}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => setEnded({ kind: 'cancelled' })}
          >
            {text.cancel}
          </Button>
        </div>
      </form>
    </Frame>
  );
}
