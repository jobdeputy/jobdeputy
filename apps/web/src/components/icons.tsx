import type { ReactNode } from 'react';

/** The prototype's line icons (24 viewBox, 1.75 stroke), shared where they repeat. */

/** A person: the Profile page, in the sidebar and on its About you section. */
export function PersonIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <circle cx="12" cy="8.25" r="3.75" />
      <path d="M4.75 20c.6-3.75 3.4-6 7.25-6s6.65 2.25 7.25 6" />
    </svg>
  );
}

/** A pencil: a group's Edit button on the Profile page. */
export function EditIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <path d="M14.5 5.5 18.5 9.5M4.5 19.5l1-4.5 10-10a2.1 2.1 0 0 1 3 3l-10 10z" />
    </svg>
  );
}

/** A target: the Profile page's Job preferences section. */
export function TargetIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      <circle cx="12" cy="12" r="8.25" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </svg>
  );
}

/** A document: a résumé's line (the set-up's step 3, the Résumés page) and the sidebar. */
export function DocumentIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
      <path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" />
    </LineIcon>
  );
}

/** A clipboard with a tick: the Profile page's Application answers (#53). */
export function ClipboardIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M9 4.5H7.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-12a2 2 0 0 0-2-2H15" />
      <rect x="9" y="3" width="6" height="3" rx="1" />
      <path d="m9 13 2 2 4-4" />
    </LineIcon>
  );
}

/** A briefcase: the Job matches page, in the sidebar (the round 7 prototype's nav icon). */
export function BriefcaseIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <rect x="3.5" y="7.25" width="17" height="12.5" rx="2" />
      <path d="M8.75 7.25V5.5c0-.83.67-1.5 1.5-1.5h3.5c.83 0 1.5.67 1.5 1.5v1.75M3.5 12.5h17" />
    </LineIcon>
  );
}

/** A chevron pointing down: a select's own arrow (the jobs table's stage). */
export function ChevronDownIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />
    </LineIcon>
  );
}

/** Two links of a chain: a link to read (the Find jobs section). */
export function LinkIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M10 13.5a3.75 3.75 0 0 0 5.3.2l2.75-2.75a3.75 3.75 0 0 0-5.3-5.3L11.5 6.9" />
      <path d="M14 10.5a3.75 3.75 0 0 0-5.3-.2L5.95 13.05a3.75 3.75 0 0 0 5.3 5.3l1.25-1.25" />
    </LineIcon>
  );
}

/** #498: a magnifier: Search's More places to look (other sites' own search). */
export function SearchIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <circle cx="10.75" cy="10.75" r="6.25" />
      <path d="m15.25 15.25 4.5 4.5" />
    </LineIcon>
  );
}

/** #498: an arrow out of a box: a link that opens another site in a new tab. */
export function ExternalIcon({ className = 'size-4' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M13.5 4.5h6v6M19.5 4.5 11 13" />
      <path d="M17.5 14v4a2 2 0 0 1-2 2h-9.5a2 2 0 0 1-2-2V8.5a2 2 0 0 1 2-2H10" />
    </LineIcon>
  );
}

/** A file the server couldn't use. */
export function AlertIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V13M12 16.5h.01" />
    </LineIcon>
  );
}

/** Sign out: an arrow leaving through a door. */
export function SignOutIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10M15 8l4 4-4 4M19 12H9.5" />
    </LineIcon>
  );
}

/** A file going up: the résumé drop zone. */
export function UploadIcon({ className = 'size-6' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M12 15.5v-11M7.5 9 12 4.5 16.5 9M4.5 14.5V18a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5" />
    </LineIcon>
  );
}

/** #197: a key: the AI model page's own keys. */
export function KeyIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.5 19 4M16 7l2.5 2.5M13.5 9.5 15.5 11.5" />
    </LineIcon>
  );
}

/** #197: a spark: what runs the AI (the AI model page and its nav link). */
export function SparkIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M12 3.5 13.8 10.2 20.5 12 13.8 13.8 12 20.5 10.2 13.8 3.5 12 10.2 10.2Z" />
    </LineIcon>
  );
}

/** #122: a terminal prompt: the Connect page's Claude Code. */
export function TerminalIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M7.5 10l2.5 2-2.5 2M12.5 15h4" />
    </LineIcon>
  );
}

/** #122: a speech bubble: the Connect page's things to ask. */
export function ChatIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M5 5.5h14a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V16.5H5A1.5 1.5 0 0 1 3.5 15V7A1.5 1.5 0 0 1 5 5.5Z" />
    </LineIcon>
  );
}

/** #304: a shield with a tick: privacy, and what an assistant may do (the prototype's Privacy). */
export function ShieldIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M12 3.75 5.5 6.25v5.5c0 4 2.75 7.25 6.5 8.5 3.75-1.25 6.5-4.5 6.5-8.5v-5.5Z" />
      <path d="m9.25 12 2 2 3.5-3.75" />
    </LineIcon>
  );
}

/** #304: a puzzle piece: the browser extension. */
export function PuzzleIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M9.5 4.5a2 2 0 0 1 4 0V6H18a1 1 0 0 1 1 1v4h-1.5a2 2 0 0 0 0 4H19v3a1 1 0 0 1-1 1h-4v-1.5a2 2 0 0 0-4 0V19H6a1 1 0 0 1-1-1v-4h1.5a2 2 0 0 0 0-4H5V7a1 1 0 0 1 1-1h3.5Z" />
    </LineIcon>
  );
}

/** #304: an envelope: writing to support. */
export function MailIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <rect x="3.5" y="5.5" width="17" height="13" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </LineIcon>
  );
}

function LineIcon({ className, children }: { className: string; children: ReactNode }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}
