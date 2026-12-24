/** What a screen reader gets of `el`: its text without what is hidden from it (#1095: the dots). */
export function readOut(el: Element | null | undefined): string | undefined {
  if (!el) return undefined;
  const read = el.cloneNode(true) as Element;
  for (const hidden of read.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return read.textContent;
}
