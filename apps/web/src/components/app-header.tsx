import { useState } from 'react';
import { AI_MODEL_PATH, SETTINGS } from '@/components/app-shell.tsx';
import { useSignOut } from '@/components/auth/sign-out-button.tsx';
import { PRACTICE_PAGE } from '@/components/jobs/tabs.ts';
import type { Mode } from '@/components/landing/day-night.tsx';
import { MissingMark } from '@/components/missing-mark.tsx';
import { useDetails } from '@/components/profile/profile-details.ts';
import { HELP_PATH, PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx';
import { copy, fill } from '@/copy/index.ts';
import { type AiModel, useAiModel } from '@/lib/api/ai.ts';
import { useProfile } from '@/lib/api/profile.ts';
import { useTier } from '@/lib/auth/use-tier.ts';
import { useChatEndpoint } from '@/lib/chat/service.ts';
import { useMenuNavigation } from '@/lib/menu-focus.ts';
import { FROM_MD, FROM_SM, useMedia } from '@/lib/use-media.ts';

const text = copy.appHeader;

/** The person's initials, else the first letter of their email. */
function initialsOf(first: string, last: string, email: string): string {
  const letters = `${first.trim().charAt(0)}${last.trim().charAt(0)}`.toUpperCase();
  return letters || email.charAt(0).toUpperCase();
}

/** What the menu says of the AI the deputy uses: their own key, else the free runs. */
function aiLine(model: AiModel | undefined): string {
  if (!model) return text.account.ai.none;
  const source = model.settings.defaultSource;
  const names = copy.aiPage.keys.names;
  if (source in names) {
    const own = model.keys.find((key) => key.provider === source);
    if (own) {
      const provider = names[source as keyof typeof names];
      return fill(text.account.ai.own, { provider, last4: own.last4 });
    }
  }
  return source === 'platform' ? text.account.ai.free : text.account.ai.none;
}

/**
 * The AI in use, under its page's name. Read only once the menu is open (its content is drawn
 * then), so no page asks for it on loading.
 */
function AiStatus() {
  const { data: model } = useAiModel(0);
  return <span className="text-xs/snug font-normal text-muted-foreground">{aiLine(model)}</span>;
}

/**
 * #1204: the account button (their initials, name and plan; on a phone, the initials) and its menu.
 * #1216: each thing has one place. The menu is about the person: who is signed in, the AI the deputy
 * uses, Settings and Sign out. What the side menu (from md) or the header's switch (from sm) already
 * shows is here only on the smaller screens that have neither: Profile, Help, Report a problem, and
 * day or night.
 */
export function AccountMenu({
  email,
  mode,
  onToggleMode,
  onSignedOut,
}: {
  email: string;
  mode: Mode;
  onToggleMode: () => void;
  onSignedOut: () => void;
}) {
  const { data: profile } = useProfile();
  const tier = useTier(email);
  const { failed, signOut } = useSignOut(onSignedOut);
  const [reporting, setReporting] = useState(false);
  const first = typeof profile?.firstName === 'string' ? profile.firstName : '';
  const last = typeof profile?.lastName === 'string' ? profile.lastName : '';
  const fullName = `${first} ${last}`.trim();
  const name = fullName || email;
  const plan = tier === 'premium' ? text.account.premium : text.account.free;
  const { go, onCloseAutoFocus } = useMenuNavigation();
  const sideMenu = useMedia(FROM_MD);
  const practice = Boolean(useChatEndpoint());
  const headerSwitch = useMedia(FROM_SM);
  const missingRequired = (useDetails() ?? []).some((each) => each.required && !each.done);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="group inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface p-1 text-start text-ink outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[379px]:min-h-10 md:pe-2.5">
          {/* The prototype's, with their own initials for its picture. */}
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-green-soft text-sm font-[720] text-ink max-[379px]:size-8"
          >
            {initialsOf(first, last, email)}
          </span>
          <span className="sr-only min-w-0 leading-none md:not-sr-only md:grid md:gap-px">
            <strong className="max-w-40 truncate text-[0.8125rem] leading-tight font-[720]">
              {name}
            </strong>
            <span className="sr-only">, </span>
            <span className="text-[0.6875rem] text-muted-foreground">{plan}</span>
          </span>
          <span className="sr-only">, {text.account.menu}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="hidden size-3 text-muted-foreground transition-transform group-data-[state=open]:rotate-180 md:block"
          >
            <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </DropdownMenuTrigger>
        {/* The round 7 prototype's account popover: who is signed in on paper, then full-width
            rows split by thin lines, Sign out last in red. */}
        <DropdownMenuContent
          align="end"
          // Drawn at the end of the page, outside the app's own data-mode.
          data-mode={mode}
          onCloseAutoFocus={onCloseAutoFocus}
          className="max-h-(--radix-dropdown-menu-content-available-height) w-[min(280px,calc(100vw-26px))] gap-0 overflow-x-hidden overflow-y-auto p-0 [&>[role=menuitem]]:min-h-12 [&>[role=menuitem]]:rounded-none [&>[role=menuitem]]:border-t [&>[role=menuitem]]:border-line-soft [&>[role=menuitem]]:px-[13px] [&>[role=menuitem]]:text-[0.8125rem] [&>[role=menuitem]]:data-highlighted:bg-paper"
        >
          <div className="grid gap-0.5 bg-paper p-[13px] text-xs/snug text-muted-foreground">
            {fullName && (
              <strong className="truncate text-[0.8125rem] font-[720] text-ink">{fullName}</strong>
            )}
            <span className="truncate">{email}</span>
            {/* The button says the plan where it has room for it. */}
            {!sideMenu && <span>{plan}</span>}
          </div>
          {!sideMenu && (
            <DropdownMenuItem onSelect={go('/profile')}>
              {text.account.profile}
              {missingRequired && <MissingMark className="ms-auto" />}
            </DropdownMenuItem>
          )}
          {/* #1213: the phone's bar has no room for it. */}
          {!sideMenu && practice && (
            <DropdownMenuItem onSelect={go(PRACTICE_PAGE.path)}>
              {PRACTICE_PAGE.label}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={go(AI_MODEL_PATH)}>
            <span className="grid gap-0.5">
              {text.account.aiRow}
              <AiStatus />
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={go(SETTINGS.path)}>{text.account.settings}</DropdownMenuItem>
          {!sideMenu && (
            <>
              {/* Help is a public page: in a new tab, so the app stays where it was. */}
              <DropdownMenuItem asChild>
                <a
                  href={HELP_PATH}
                  target="_blank"
                  rel="noopener"
                  className="text-ink no-underline"
                >
                  {text.account.help}
                  <span className="sr-only"> {copy.footer.newTabHint}</span>
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setReporting(true)}>
                {text.account.report}
              </DropdownMenuItem>
            </>
          )}
          {!headerSwitch && (
            <DropdownMenuItem
              onSelect={(event) => {
                event.preventDefault();
                onToggleMode();
              }}
            >
              {mode === 'night' ? text.account.toDay : text.account.toNight}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void signOut()} className="text-danger-ink">
            {text.account.signOut}
          </DropdownMenuItem>
          {/* #1211: what the app's footer held, quiet under Sign out; each in a new tab. Items, so
              the arrow keys reach them. */}
          <div className="flex items-center justify-center gap-1 border-t border-line-soft px-2 py-1.5 text-xs text-muted-foreground">
            {[
              { path: PRIVACY_PATH, name: copy.footer.privacy },
              { path: TERMS_PATH, name: copy.footer.terms },
            ].map(({ path, name }, at) => (
              <span key={path} className="flex items-center gap-1">
                {at > 0 && <span aria-hidden="true">·</span>}
                <DropdownMenuItem
                  asChild
                  className="min-h-9 px-2 py-1 text-xs font-normal text-muted-foreground data-highlighted:bg-paper data-highlighted:text-ink"
                >
                  <a href={path} target="_blank" rel="noopener" className="no-underline">
                    {name}
                    <span className="sr-only"> {copy.footer.newTabHint}</span>
                  </a>
                </DropdownMenuItem>
              </span>
            ))}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {failed && (
        <p role="alert" className="m-0 basis-full text-end text-sm font-[650] text-danger-ink">
          {failed}
        </p>
      )}
      <ReportProblemSheet open={reporting} onOpenChange={setReporting} />
    </>
  );
}
