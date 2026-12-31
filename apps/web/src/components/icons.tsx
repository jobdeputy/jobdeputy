import type { ReactNode } from 'react';

/** The prototype's line icons (24 viewBox, 1.75 stroke), shared where they repeat. */

/** A person: You in the menu, the Profile page's About you, and Settings' Account. */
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

/** A sun: the Dashboard in the menu. */
export function SunIcon({ className = 'size-5' }: { className?: string }) {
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
      <circle cx="12" cy="12" r="3.75" />
      <path d="M12 3.25v2M12 18.75v2M3.25 12h2M18.75 12h2M5.8 5.8l1.4 1.4M16.8 16.8l1.4 1.4M5.8 18.2l1.4-1.4M16.8 7.2l1.4-1.4" />
    </svg>
  );
}

/** A speech bubble: the in-app chat, in the menu (#857). */
/** A microphone: Interview prep (#1213). */
export function MicIcon({ className = 'size-5' }: { className?: string }) {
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
      <rect x="9" y="3.5" width="6" height="11" rx="3" />
      <path d="M5.75 11.5a6.25 6.25 0 0 0 12.5 0M12 17.75v2.75M9 20.5h6" />
    </svg>
  );
}

export function ChatIcon({ className = 'size-5' }: { className?: string }) {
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
      <path d="M5.5 4.75h13a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-6.75L7.5 20.5v-3.25h-2a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2z" />
      <path d="M8 9.25h8M8 12.75h5" />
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

/** A document: a résumé's line (the set-up's step 3, the Résumés page). */
export function DocumentIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" />
      <path d="M14 3.5V8h4.5M9 12.5h6M9 16h4" />
    </LineIcon>
  );
}

/** A clipboard with a tick: Applications in the menu, and the Profile page's Application answers (#53). */
export function ClipboardIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M9 4.5H7.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-12a2 2 0 0 0-2-2H15" />
      <rect x="9" y="3" width="6" height="3" rx="1" />
      <path d="m9 13 2 2 4-4" />
    </LineIcon>
  );
}

/** A briefcase: Jobs, in the menu (the round 7 prototype's nav icon). */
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

/** Two links of a chain: a link to read (a careers link). */
export function LinkIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M10 13.5a3.75 3.75 0 0 0 5.3.2l2.75-2.75a3.75 3.75 0 0 0-5.3-5.3L11.5 6.9" />
      <path d="M14 10.5a3.75 3.75 0 0 0-5.3-.2L5.95 13.05a3.75 3.75 0 0 0 5.3 5.3l1.25-1.25" />
    </LineIcon>
  );
}

/** #498: a magnifier: a search. */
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

/** #197: a key: Your own AI key, on its page and in Settings. */
export function KeyIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.5 19 4M16 7l2.5 2.5M13.5 9.5 15.5 11.5" />
    </LineIcon>
  );
}

/** #197: a spark: what runs the AI (the choice on Your own AI key's page). */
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

/** #853: a gear: Settings, in the side menu and in a phone's header. */
export function GearIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M10.48 5.78 L10.55 3.52 L13.45 3.52 L13.52 5.78 L15.32 6.53 L16.96 4.98 L19.02 7.04 L17.47 8.68 L18.22 10.48 L20.48 10.55 L20.48 13.45 L18.22 13.52 L17.47 15.32 L19.02 16.96 L16.96 19.02 L15.32 17.47 L13.52 18.22 L13.45 20.48 L10.55 20.48 L10.48 18.22 L8.68 17.47 L7.04 19.02 L4.98 16.96 L6.53 15.32 L5.78 13.52 L3.52 13.45 L3.52 10.55 L5.78 10.48 L6.53 8.68 L4.98 7.04 L7.04 4.98 L8.68 6.53Z" />
      <circle cx="12" cy="12" r="2.75" />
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

export function BellIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4.5 2 6 2 6h-15s2-1.5 2-6Z" />
      <path d="M10 19a2.2 2.2 0 0 0 4 0" />
    </LineIcon>
  );
}

export function FlagIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <path d="M6 21V4" />
      <path d="M6 4.5c4-2 7 2 12 0v9c-5 2-8-2-12 0" />
    </LineIcon>
  );
}

export function HelpIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <LineIcon className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M9.6 9.6a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1.1.8-1.1 1.6" />
      <path d="M12 16.4v.1" />
    </LineIcon>
  );
}

/** #1217: Send, in the chat. */
export function SendIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <path d="M12 19V5M5.75 11.25 12 5l6.25 6.25" />
    </svg>
  );
}

/** #1217: Stop an answer. */
export function StopIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}

/** #1217: copy an answer. */
export function CopyIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

/** #1217: ask again. */
export function AgainIcon({ className = 'size-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={`shrink-0 ${className}`}
    >
      <path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4" />
    </svg>
  );
}
