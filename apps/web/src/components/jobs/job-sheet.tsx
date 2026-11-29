import type { ReactNode } from 'react';
import { Sheet, SheetContent } from '@/components/ui/sheet.tsx';

/**
 * #121: a job open over its tab's table (Matches, Applications): a sheet at the side, filling a
 * phone, one scroll; the table keeps its columns under it. Escape, a click outside, and Back
 * close it (`onClose`). Its content (JobPreview) takes the focus as it opens; `onCloseAutoFocus`
 * places it as it goes (the tab's to decide: the row that opened it, or a line saying why).
 */
export function JobSheet({
  open,
  onClose,
  onCloseAutoFocus,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
  children: ReactNode;
}) {
  return (
    <Sheet open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <SheetContent
        aria-labelledby="job-preview-title"
        aria-describedby={undefined}
        // It fills the screen below `sm`, where its button says Back to the tab.
        className="w-screen sm:w-[560px]"
        // The list stays readable beside it: dimmed, not blurred.
        overlayClassName="bg-ink/16 backdrop-blur-none"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={onCloseAutoFocus}
        // Marks a job's pane apart from other sheets (Applications' Change), for focus checks.
        data-job-sheet=""
      >
        {children}
      </SheetContent>
    </Sheet>
  );
}
