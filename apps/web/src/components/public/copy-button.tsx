import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button.tsx';
import { copy } from '@/copy/index.ts';

const text = copy.coverLetterPage;

/** Copy text, saying Copied for two seconds (#773; #943: the paragraphs to copy too). */
export function CopyButton({
  read,
  what,
  size,
}: {
  /** The text, read on the click. */
  read: () => string;
  /** Which text, for screen readers, when there is more than one to copy. */
  what?: string;
  size?: ComponentProps<typeof Button>['size'];
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const write = async () => {
    try {
      await navigator.clipboard.writeText(read());
      setCopied(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an insecure page, or refused): the text is still on the page to select.
    }
  };
  return (
    <>
      <Button type="button" size={size} variant="outline" onClick={() => void write()}>
        <span>
          {copied ? text.copied : text.copyText}
          {what && <span className="sr-only"> {what}</span>}
        </span>
      </Button>
      <span role="status" className="sr-only">
        {copied ? text.copied : ''}
      </span>
    </>
  );
}
