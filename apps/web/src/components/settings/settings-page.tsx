import { type ReactNode, useEffect } from 'react';
import { AI_MODEL_PATH, type AppPagePath } from '@/components/app-shell.tsx';
import { SignOutButton } from '@/components/auth/sign-out-button.tsx';
import {
  ChevronDownIcon,
  DocumentIcon,
  KeyIcon,
  LinkIcon,
  PersonIcon,
  ShieldIcon,
} from '@/components/icons.tsx';
import { PageIntro } from '@/components/page-intro.tsx';
import { DeleteAccount } from '@/components/profile/delete-account.tsx';
import { HELP_PATH, PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { CARD_CLASS, Section } from '@/components/section.tsx';
import { copy, fill } from '@/copy/index.ts';
import { useIsAdmin } from '@/lib/api/admin.ts';
import { followLink } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

/** #535: Delete account's own section, at the end of this page (#1241: moved from Profile). */
const DELETE_ACCOUNT_PATH = '#delete-account';

/** Brings Delete account into view, with the focus, so a keyboard or screen reader is there too. */
function goToDeleteAccount() {
  const section = document.getElementById('delete-account');
  if (!section) return;
  section.tabIndex = -1;
  section.style.outline = 'none';
  section.scrollIntoView?.({ block: 'start' });
  section.focus({ preventScroll: true });
}

/**
 * #853: Settings (`/settings`): what is set once and then left alone. A row each opens the AI
 * assistants page and Your own AI key (#848), and Admin for admins (#324); then the account: who
 * is signed in, Sign out, and the way to delete it.
 */
export function SettingsPage({ email, onSignedOut }: { email: string; onSignedOut: () => void }) {
  const text = copy.settingsPage;
  const admin = useIsAdmin(email);
  // #1241: `/settings#delete-account` (from Profile) opens at Delete account.
  useEffect(() => {
    const atHash = () => {
      if (window.location.hash === DELETE_ACCOUNT_PATH) goToDeleteAccount();
    };
    atHash();
    window.addEventListener('hashchange', atHash);
    return () => window.removeEventListener('hashchange', atHash);
  }, []);
  return (
    <div className="grid w-full max-w-[880px] content-start gap-8">
      <PageIntro id="settings-title" title={text.title} intro={text.intro} compact />
      <ul className="m-0 grid list-none gap-3 p-0">
        <Row path="/settings/connect" icon={<LinkIcon />} text={text.assistants} />
        <Row path={AI_MODEL_PATH} icon={<KeyIcon />} text={text.aiKey} />
        {admin && <Row path="/admin" icon={<ShieldIcon />} text={text.admin} />}
      </ul>
      <Section
        id="account"
        icon={<PersonIcon className="size-[22px]" />}
        title={text.account.title}
        line={fill(text.account.signedInAs, { email })}
      >
        <div className="mt-[21px] grid justify-items-start gap-4">
          <SignOutButton onSignedOut={onSignedOut} className="min-h-11" />
          <a
            href={DELETE_ACCOUNT_PATH}
            onClick={(event) => {
              event.preventDefault();
              goToDeleteAccount();
            }}
            className="inline-flex min-h-11 items-center rounded-sm text-sm text-muted-foreground underline underline-offset-4 outline-none hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
          >
            {text.account.delete}
          </a>
        </div>
      </Section>
      {/* #1211: the links the app's footer held. Help and the policies open in a new tab, so
          Settings stays where it was. */}
      <Section
        id="help-and-legal"
        icon={<DocumentIcon className="size-[22px]" />}
        title={text.helpAndLegal.title}
        line={text.helpAndLegal.line}
      >
        <ul className="m-0 mt-[21px] grid list-none justify-items-start gap-1 p-0">
          {[
            { href: HELP_PATH, name: text.helpAndLegal.help, tab: true },
            { href: `mailto:${copy.support.email}`, name: text.helpAndLegal.contact, tab: false },
            { href: PRIVACY_PATH, name: text.helpAndLegal.privacy, tab: true },
            { href: TERMS_PATH, name: text.helpAndLegal.terms, tab: true },
          ].map(({ href, name, tab }) => (
            <li key={href}>
              <a
                href={href}
                {...(tab ? { target: '_blank', rel: 'noopener' } : {})}
                className="inline-flex min-h-11 items-center rounded-sm text-sm text-ink underline underline-offset-4 outline-none hover:text-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid"
              >
                {name}
                {tab && <span className="sr-only"> {copy.footer.newTabHint}</span>}
              </a>
            </li>
          ))}
        </ul>
      </Section>
      <DeleteAccount onSignedOut={onSignedOut} />
    </div>
  );
}

/** A settings page to open: its icon, its name, what it is for, and a mark that it opens. */
function Row({
  path,
  icon,
  text,
}: {
  path: AppPagePath;
  icon: ReactNode;
  text: { title: string; line: string };
}) {
  return (
    <li>
      <a
        href={path}
        onClick={(event) => followLink(event, path)}
        className={cn(
          CARD_CLASS,
          'flex items-center gap-[21px] text-ink no-underline outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring focus-visible:outline-solid sm:py-[21px]',
        )}
      >
        <span
          aria-hidden="true"
          className="grid size-11 shrink-0 place-items-center rounded-full bg-paper-deep text-ink-soft"
        >
          {icon}
        </span>
        <span className="grid min-w-0 flex-1 gap-1">
          <span className="text-base font-[700]">{text.title}</span>
          <span className="text-sm text-muted-foreground">{text.line}</span>
        </span>
        <ChevronDownIcon className="size-4 -rotate-90 text-ink-soft" />
      </a>
    </li>
  );
}
