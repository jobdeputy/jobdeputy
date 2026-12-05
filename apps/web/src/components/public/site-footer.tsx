import type { ReactNode } from 'react';
import { HELP_PATH, PRIVACY_PATH } from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #304: the footer under every page, signed in or not (the round 7 prototype's `.site-footer`,
 * on ink): the brand and its line, then Help, Privacy and the support address. From the landing
 * page or the app (`newTab`), Help and Privacy open in a new tab, so nothing there is lost (a
 * set-up's step, a half-filled form, a sign-in that failed); between public pages they open here.
 */
export function SiteFooter({ newTab = false }: { newTab?: boolean } = {}) {
  const text = copy.footer;
  return (
    <footer className="bg-ink py-[34px] text-xs leading-snug text-on-ink-muted">
      <div className="flex flex-wrap items-center justify-between gap-x-[21px] gap-y-3 px-[17px] sm:px-[clamp(21px,4vw,55px)]">
        <span className="grid flex-[1_0_233px] gap-1">
          <strong className="text-[0.8125rem] font-[700] text-white">{text.brand}</strong>
          <span>{text.line}</span>
        </span>
        <nav aria-label={text.label} className="flex flex-wrap items-center gap-x-[21px]">
          <FooterLink href={HELP_PATH} app={!newTab} newTab={newTab}>
            {text.help}
          </FooterLink>
          <FooterLink href={PRIVACY_PATH} app={!newTab} newTab={newTab}>
            {text.privacy}
          </FooterLink>
          <FooterLink href={`mailto:${copy.support.email}`} hint={text.contactHint}>
            {text.contact}
          </FooterLink>
        </nav>
      </div>
    </footer>
  );
}

/** The prototype's `.footer-link`: white, a green underline, at least 44px to tap. */
function FooterLink({
  href,
  app = false,
  newTab = false,
  hint,
  children,
}: {
  href: string;
  /** One of the app's own pages, opened here without reloading. */
  app?: boolean;
  /** Opened in a new tab, which its name says. */
  newTab?: boolean;
  /** Said after the name to a screen reader (where the link goes). */
  hint?: string;
  children: ReactNode;
}) {
  const said = newTab ? copy.footer.newTabHint : hint;
  return (
    <a
      href={href}
      {...(newTab ? { target: '_blank', rel: 'noopener' } : {})}
      onClick={app ? (event) => followLink(event, href) : undefined}
      className="inline-flex min-h-11 min-w-11 items-center justify-center text-[0.8125rem] font-[620] whitespace-nowrap text-white underline decoration-green-line underline-offset-3 transition-colors duration-180 hover:decoration-green focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
    >
      {children}
      {said ? <span className="sr-only"> {said}</span> : null}
    </a>
  );
}
