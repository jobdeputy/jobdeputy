import type { ReactNode } from 'react';
import { HELP_PATH, PRIVACY_PATH } from '@/components/public/public-paths.ts';
import { copy } from '@/copy/index.ts';
import { followLink } from '@/lib/router.ts';

/**
 * #304: the footer under every page, signed in or not (the round 7 prototype's `.site-footer`,
 * on ink): the brand and its line, then Help, Privacy and the support address.
 */
export function SiteFooter() {
  const text = copy.footer;
  return (
    <footer className="bg-ink py-[34px] text-xs leading-snug text-on-ink-muted">
      <div className="flex flex-wrap px-[17px] sm:px-[clamp(21px,4vw,55px)] items-center justify-between gap-x-[21px] gap-y-3">
        <span className="grid flex-[1_0_233px] gap-1">
          <strong className="text-[0.8125rem] font-[700] text-white">{text.brand}</strong>
          <span>{text.line}</span>
        </span>
        <nav aria-label={text.label} className="flex flex-wrap items-center gap-x-[21px]">
          <FooterLink href={HELP_PATH} app>
            {text.help}
          </FooterLink>
          <FooterLink href={PRIVACY_PATH} app>
            {text.privacy}
          </FooterLink>
          <FooterLink href={`mailto:${copy.support.email}`}>{text.contact}</FooterLink>
        </nav>
      </div>
    </footer>
  );
}

/** The prototype's `.footer-link`: white, a green underline, at least 44px to tap. */
function FooterLink({
  href,
  app = false,
  children,
}: {
  href: string;
  /** One of the app's own pages: opened without reloading. */
  app?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      onClick={app ? (event) => followLink(event, href) : undefined}
      className="inline-flex min-h-11 min-w-11 items-center justify-center text-[0.8125rem] font-[620] whitespace-nowrap text-white underline decoration-green-line underline-offset-3 transition-colors duration-180 hover:decoration-green focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-ring focus-visible:outline-solid"
    >
      {children}
    </a>
  );
}
