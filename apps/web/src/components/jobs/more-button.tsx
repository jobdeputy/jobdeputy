import type { ReactNode } from 'react';

/** A quiet button that shows more of the text it controls, or less: a line of text to see, 44px tall to press. */
export function MoreButton({
  open,
  controls,
  onClick,
  children,
}: {
  open: boolean;
  controls: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onClick}
      className="inline-flex min-h-11 cursor-pointer items-center text-start text-sm font-[650] text-green-ink underline-offset-3 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      {children}
    </button>
  );
}
