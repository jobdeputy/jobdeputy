import { useEffect, useRef, useState } from 'react';
import { AutoApplySetting, dayOf } from '@/components/settings/auto-apply-setting.tsx';
import { useSaying } from '@/components/setup/parts.tsx';
import { Button } from '@/components/ui/button.tsx';
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from '@/components/ui/sheet.tsx';
import { copy, fill } from '@/copy/index.ts';
import type { GrantView } from '@/lib/api/grants.ts';

/** A live grant, with its auto-apply. */
export type WithAutoApply = GrantView & { autoApply: NonNullable<GrantView['autoApply']> };

/**
 * Whose auto-apply is open, in the page's address (`?auto-apply=claude`): turning it on can need a
 * new sign-in, which comes back to this address, and so to the open sheet.
 */
const PARAM = 'auto-apply';

export function autoApplyInAddress(): string | null {
  return new URLSearchParams(window.location.search).get(PARAM);
}

function keepInAddress(platform: string | null) {
  const url = new URL(window.location.href);
  if (platform) url.searchParams.set(PARAM, platform);
  else url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, '', url);
}

/** Auto-apply's state in one line, as the API decided it. */
function summaryOf({ name, autoApply: view }: WithAutoApply): string {
  const text = copy.connectPage.agents.autoApply;
  if (!view.eligible) return fill(text.summary.ineligible, { name });
  switch (view.state) {
    case 'available':
      return text.summary.available;
    case 'on':
      return fill(text.summary.on, { date: view.enabledAt ? dayOf(view.enabledAt) : '' });
    case 'paused':
      return fill(text.summary.paused, {
        reason: view.pausedReason ? text.pausedReasons[view.pausedReason] : '',
      });
    default:
      return fill(text.summary.locked, {
        count: String(view.streak),
        needed: String(view.needed),
      });
  }
}

const buttonId = (platform: string) => `auto-apply-open-${platform}`;

/** #849: auto-apply on an assistant's card: one line, and the button that opens the rest. */
export function AutoApplyRow({ grant, onOpen }: { grant: WithAutoApply; onOpen: () => void }) {
  const text = copy.connectPage.agents.autoApply;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
      <p className="m-0 min-w-0 text-[0.9375rem]">
        <span className="font-[650]">{text.title}</span>
        <span className="block text-[0.8125rem] text-muted-foreground">{summaryOf(grant)}</span>
      </p>
      <Button
        type="button"
        variant="outline"
        id={buttonId(grant.platform)}
        aria-haspopup="dialog"
        onClick={onOpen}
      >
        {text.open}
      </Button>
    </div>
  );
}

/**
 * #849: an assistant's auto-apply on its own sheet: where it stands, turning it on or off, and its
 * rules (`AutoApplySetting`, unchanged). It stays open through a saved change. It speaks for
 * itself: the page behind an open sheet is hidden from screen readers.
 */
export function AutoApplySheet({ grant, onClose }: { grant: WithAutoApply; onClose: () => void }) {
  const text = copy.connectPage.agents.autoApply;
  const { spoken, say } = useSaying();
  const { platform } = grant;
  const title = useRef<HTMLHeadingElement>(null);
  // Closed first, so it slides out; gone (`onClose`) once it has.
  const [open, setOpen] = useState(true);
  useEffect(() => {
    keepInAddress(platform);
    return () => {
      // Left for another page: its address is not ours to change.
      if (autoApplyInAddress() === platform) keepInAddress(null);
    };
  }, [platform]);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent
        className="grid content-start gap-5 px-[18px] pt-[60px] pb-8 md:px-10 md:pt-16 md:pb-10"
        onOpenAutoFocus={(event) => {
          // Its title first, not the first rule: a phone would open its keyboard over the state.
          event.preventDefault();
          title.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // The button may be on a newer card than the one it was opened from.
          event.preventDefault();
          (
            document.getElementById(buttonId(platform)) ?? document.getElementById('connect-title')
          )?.focus();
          if (!open) onClose();
        }}
      >
        <SheetTitle
          ref={title}
          tabIndex={-1}
          className="m-0 font-display text-[clamp(1.75rem,7vw,2.25rem)] leading-none font-medium tracking-[-0.04em] text-balance outline-none"
        >
          {fill(text.sheetTitle, { name: grant.name })}
        </SheetTitle>
        <SheetDescription className="sr-only">{summaryOf(grant)}</SheetDescription>
        {/* A saved change (or one made elsewhere) starts from what is stored. */}
        <AutoApplySetting key={`${grant.grantId}:${grant.version}`} grant={grant} say={say} />
        <div className="border-t border-line-soft pt-4">
          <SheetClose asChild>
            <Button type="button" variant="outline">
              {text.close}
            </Button>
          </SheetClose>
        </div>
        <p role="status" className="sr-only">
          {spoken}
        </p>
      </SheetContent>
    </Sheet>
  );
}
