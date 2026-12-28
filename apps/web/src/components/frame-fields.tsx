/**
 * #1204: the landing's closing colours ("Your next job, with a deputy.": green, blue and orange
 * melting into each other) behind the signed-in app's header and side menu. Both start green at the
 * logo's corner, so the two read as one piece. Plain gradients: a blur this large is slow in Safari.
 */
export function HeaderFields() {
  return (
    <span
      aria-hidden="true"
      data-testid="frame-fields"
      className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_right,var(--color-green-soft)_8%,var(--color-blue-soft)_50%,var(--color-orange-soft)_94%)] opacity-75"
    />
  );
}

/** The side menu's, from md up, fading out at its foot; a phone's bar stays plain. */
export function MenuFields() {
  return (
    <span
      aria-hidden="true"
      data-testid="frame-fields"
      className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(to_bottom,var(--color-green-soft)_8%,var(--color-blue-soft)_48%,var(--color-orange-soft)_86%)] opacity-75 [mask-image:linear-gradient(to_bottom,black_86%,transparent)] max-md:hidden"
    />
  );
}
