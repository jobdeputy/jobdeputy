import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AI_MODEL_PATH, SETTINGS } from '@/components/app-shell.tsx';
import { useSignOut } from '@/components/auth/sign-out-button.tsx';
import { SearchIcon } from '@/components/icons.tsx';
import { SEARCH_TAB } from '@/components/jobs/tabs.ts';
import type { Mode } from '@/components/landing/day-night.tsx';
import { HELP_PATH, PRIVACY_PATH, TERMS_PATH } from '@/components/public/public-paths.ts';
import { ReportProblemSheet } from '@/components/report-problem.tsx';
import { Button } from '@/components/ui/button.tsx';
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
import { askFindJobs } from '@/lib/header-search.ts';
import { navigate } from '@/lib/router.ts';
import { cn } from '@/lib/utils.ts';

const text = copy.appHeader;

/**
 * #1204: the header's search: the same one box as Find jobs (a role and its pay, a company, a
 * link). Enter opens Find jobs, which reads and sends the words. From md up a box in the middle of
 * the header (`/` goes to it from anywhere); on a phone a button that opens it across the header.
 */
export function HeaderSearch() {
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  // `/` from anywhere goes to the box, unless the person is typing somewhere already.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      setOpen(true);
      field.current?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const asked = words.trim();
    if (!asked) {
      field.current?.focus();
      return;
    }
    navigate(SEARCH_TAB.path);
    askFindJobs(asked);
    setWords('');
    setOpen(false);
    field.current?.blur();
  }

  return (
    <>
      <Button
        variant="outline"
        aria-label={text.search.open}
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={cn('size-11 shrink-0 p-0 max-[379px]:size-10 md:hidden', open && 'hidden')}
      >
        <SearchIcon className="size-[18px]" />
      </Button>
      <search
        aria-label={text.search.label}
        className={cn(
          'min-w-0 items-center',
          // A phone: across the header once opened, over the brand and the buttons.
          open
            ? 'absolute inset-x-2 top-1/2 z-10 flex -translate-y-1/2 gap-2 md:static md:translate-y-0'
            : 'hidden md:flex',
          'md:mx-auto md:w-full md:max-w-[520px] md:flex-1',
        )}
      >
        <form onSubmit={submit} className="flex min-w-0 flex-1 items-center gap-2">
          <label className="relative flex min-w-0 flex-1 items-center">
            <span className="sr-only">{text.search.label}</span>
            <SearchIcon className="pointer-events-none absolute start-4 size-[18px] text-muted-foreground" />
            <input
              ref={field}
              type="search"
              value={words}
              onChange={(event) => setWords(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setWords('');
                  setOpen(false);
                  field.current?.blur();
                }
              }}
              placeholder={text.search.placeholder}
              enterKeyHint="search"
              className="min-h-11 w-full min-w-0 rounded-full border border-line bg-surface ps-11 pe-12 text-sm text-ink shadow-[inset_0_1px_2px_rgba(55,48,36,0.04)] outline-none placeholder:text-muted-foreground hover:border-line-strong focus-visible:border-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-search-cancel-button]:hidden"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute end-3 hidden h-6 min-w-6 place-items-center rounded-md border border-line bg-paper px-1.5 font-sans text-xs font-[650] text-muted-foreground md:grid"
            >
              /
            </span>
          </label>
          {open && (
            <Button
              type="button"
              variant="outline"
              className="shrink-0 md:hidden"
              onClick={() => {
                setWords('');
                setOpen(false);
              }}
            >
              {text.search.close}
            </Button>
          )}
        </form>
      </search>
    </>
  );
}

/** The person's initials, else the first letter of their email. */
function initialsOf(first: string, last: string, email: string): string {
  const letters = `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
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
 * The menu's first line: the AI in use. Read only once the menu is open (its content is drawn
 * then), so no page asks for it on loading.
 */
function AiStatus() {
  const { data: model } = useAiModel(0);
  return (
    <p className="m-0 bg-paper p-[13px] text-xs/snug text-muted-foreground">{aiLine(model)}</p>
  );
}

/**
 * #1204: the prototype's account button (their initials, name and plan) and its menu: the AI the
 * deputy uses, Profile, Settings, Help and support, Report a problem, day or night, and Sign out.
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
  const name = `${first} ${last}`.trim() || email;
  const plan = tier === 'premium' ? text.account.premium : text.account.free;
  const go = (path: string) => () => navigate(path);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="group inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface p-1 text-start text-ink outline-none hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[379px]:min-h-10 md:pe-3">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-green-soft text-sm font-[720] text-ink max-[379px]:size-8"
          >
            {initialsOf(first, last, email)}
          </span>
          {/* Named by its words, as shown (on a phone, read out only): name, plan, "account menu". */}
          <span className="sr-only min-w-0 gap-0.5 leading-none md:not-sr-only md:grid">
            <strong className="max-w-40 truncate text-sm font-[720]">{name}</strong>
            <span className="sr-only">, </span>
            <span className="text-xs text-muted-foreground">{plan}</span>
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
          className="w-[min(280px,calc(100vw-26px))] gap-0 overflow-hidden p-0 [&>[role=menuitem]]:min-h-12 [&>[role=menuitem]]:rounded-none [&>[role=menuitem]]:border-t [&>[role=menuitem]]:border-line-soft [&>[role=menuitem]]:px-[13px] [&>[role=menuitem]]:text-[0.8125rem] [&>[role=menuitem]]:data-highlighted:bg-paper"
        >
          <AiStatus />
          <DropdownMenuItem onSelect={go('/profile')}>{text.account.profile}</DropdownMenuItem>
          <DropdownMenuItem onSelect={go(SETTINGS.path)}>{text.account.settings}</DropdownMenuItem>
          <DropdownMenuItem onSelect={go(AI_MODEL_PATH)}>{text.account.aiRow}</DropdownMenuItem>
          {/* Help is a public page: in a new tab, so the app stays where it was. */}
          <DropdownMenuItem asChild>
            <a href={HELP_PATH} target="_blank" rel="noopener" className="text-ink no-underline">
              {text.account.help}
              <span className="sr-only"> {copy.footer.newTabHint}</span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setReporting(true)}>
            {text.account.report}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              onToggleMode();
            }}
          >
            {mode === 'night' ? text.account.toDay : text.account.toNight}
          </DropdownMenuItem>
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
