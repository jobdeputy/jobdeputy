import { inviteEmail } from '@jobdeputy/shared/admin';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Field } from '@/components/auth/fields.tsx';
import { MailIcon, PersonIcon } from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { Section } from '@/components/section.tsx';
import { BackToSettings } from '@/components/settings/back-to-settings.tsx';
import { LoadFailed, useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import { QueryRegion } from '@/components/ui/query-region.tsx';
import { copy, fill } from '@/copy/index.ts';
import {
  INVITES_QUERY_KEY,
  type InvitesView,
  invite,
  removeInvite,
  useInvites,
} from '@/lib/api/admin.ts';
import { ApiError, useApi } from '@/lib/api/index.ts';

/**
 * #324: the Admin page (`/admin`), in the nav for admins only: the private beta's invites (#321).
 * Invite an address (it gets an email from admin@jobdeputy.com), see who's invited, remove one.
 * The API refuses anyone who isn't an admin; the page then says so.
 */
export function AdminPage() {
  const text = copy.adminPage;
  const invites = useInvites();
  // What the last action did, read out and shown under the form.
  const [said, setSaid] = useState<{ words: string; alert: boolean } | null>(null);
  // Only the API's own word: an account being deleted (410) is refused too, for another reason.
  const forbidden = invites.error instanceof ApiError && invites.error.code === 'not-admin';
  // The page's live region is always there, so a message (even the same one again) is read out.
  const { spoken, say } = useSaying();
  const tell = (words: { words: string; alert: boolean }) => {
    setSaid(words);
    say(words.words);
  };
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <div className="grid gap-1">
        <BackToSettings />
        <PageIntro id="admin-title" title={text.title} intro={text.intro} compact />
      </div>
      {forbidden ? (
        <p className="m-0 text-[0.9375rem] font-[650]">{text.notAdmin}</p>
      ) : (
        <>
          <InviteForm onSaid={tell} />
          <p role="status" className="sr-only">
            {spoken}
          </p>
          {said && (
            <p
              data-alert={said.alert ? '' : undefined}
              className={
                said.alert
                  ? 'm-0 text-sm font-[650] text-danger-ink'
                  : 'm-0 text-sm font-[650] text-green-ink'
              }
            >
              {said.words}
            </p>
          )}
          <QueryRegion
            query={invites}
            skeleton={{ kind: 'block', rows: 2 }}
            label={text.loading}
            error={
              <LoadFailed
                error={invites.error}
                message={text.loadFailed}
                retry={text.retry}
                onRetry={() => invites.refetch()}
                retrying={invites.isFetching}
              />
            }
          >
            {(view) => <InviteList view={view} onSaid={tell} />}
          </QueryRegion>
        </>
      )}
    </div>
  );
}

type Said = (said: { words: string; alert: boolean }) => void;

function InviteForm({ onSaid }: { onSaid: Said }) {
  const text = copy.adminPage;
  const api = useApi();
  const queries = useQueryClient();
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const checked = inviteEmail.safeParse(email);
  const problem = checked.success ? null : (checked.error.issues[0]?.message ?? null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!checked.success) return;
    setSending(true);
    try {
      const result = await invite(api, checked.data);
      queries.setQueryData<InvitesView>(INVITES_QUERY_KEY, { invites: result.invites });
      onSaid({
        words: result.emailSent
          ? fill(text.invited, { email: result.email })
          : fill(text.invitedNoEmail, { email: result.email, site: window.location.origin }),
        alert: !result.emailSent,
      });
      setEmail('');
      setTried(false);
    } catch (error) {
      const full = error instanceof ApiError && error.code === 'list-full';
      onSaid({ words: full ? text.listFull : text.failed, alert: true });
    } finally {
      setSending(false);
    }
  }

  return (
    <Section
      id="admin-invite"
      icon={<MailIcon className="size-[22px]" />}
      title={text.inviteTitle}
      line={text.inviteLine}
    >
      <form noValidate onSubmit={submit} className="grid gap-4">
        <Field
          label={text.email}
          type="email"
          autoComplete="off"
          spellCheck={false}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          hint={text.emailHint}
          error={tried ? problem : null}
        />
        <div>
          <Button type="submit" pending={sending} pendingLabel={text.inviting}>
            {text.invite}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function InviteList({ view, onSaid }: { view: InvitesView; onSaid: Said }) {
  const text = copy.adminPage;
  const api = useApi();
  const queries = useQueryClient();
  const [removing, setRemoving] = useState<string | null>(null);

  async function remove(email: string) {
    setRemoving(email);
    try {
      const next = await removeInvite(api, email);
      queries.setQueryData<InvitesView>(INVITES_QUERY_KEY, next);
      onSaid({ words: fill(text.removed, { email }), alert: false });
    } catch {
      onSaid({ words: text.failed, alert: true });
    } finally {
      setRemoving(null);
    }
  }

  return (
    <Section
      id="admin-invited"
      icon={<PersonIcon className="size-[22px]" />}
      title={text.listTitle}
      line={
        view.invites.length > 0
          ? fill(text.listLine, { count: String(view.invites.length) })
          : text.empty
      }
    >
      {view.invites.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0">
          {view.invites.map((email) => (
            <li
              key={email}
              className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-[13px] py-2"
            >
              <span className="min-w-0 break-all text-[0.9375rem] font-[650]">{email}</span>
              <Button
                type="button"
                variant="outline"
                aria-label={fill(text.removeLabel, { email })}
                pending={removing === email}
                pendingLabel={text.removing}
                disabled={removing !== null && removing !== email}
                onClick={() => remove(email)}
              >
                {text.remove}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
