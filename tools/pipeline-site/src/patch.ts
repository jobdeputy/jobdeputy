/**
 * Redraws by changing only what differs: the page's HTML is rendered whole (view.ts), then the
 * elements already on screen are patched to match it instead of being replaced. So a redraw
 * (every poll, every keystroke in the search box) keeps the list's scroll position, the focused
 * row, the caret and hover, and never restarts a spinner, a progress bar or a picture.
 *
 * Children are matched in order: a node of the same type and tag is patched, any other replaced.
 * An element with data-key is matched by its key wherever it is among its siblings, so a list
 * row stays the same element when a change is added above it or rows around it are filtered out.
 */

function keyOf(node: Node): string | undefined {
  return node.nodeType === 1
    ? ((node as Element).getAttribute('data-key') ?? undefined)
    : undefined;
}

/** Whether the node on screen can become `next` by patching (else it is replaced). */
function alike(had: Node, next: Node): boolean {
  if (had.nodeType !== next.nodeType) return false;
  if (had.nodeType !== 1) return true;
  const a = had as Element;
  const b = next as Element;
  if (a.tagName !== b.tagName || keyOf(a) !== keyOf(b)) return false;
  // A picture with another address is a new picture: patched, it would show the old one meanwhile.
  return a.tagName !== 'IMG' || a.getAttribute('src') === b.getAttribute('src');
}

function sync(had: Node, next: Node): void {
  if (had.nodeType !== 1) {
    if (had.nodeValue !== next.nodeValue) had.nodeValue = next.nodeValue;
    return;
  }
  const a = had as Element;
  const b = next as Element;
  for (const { name, value } of [...b.attributes]) {
    if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  }
  for (const { name } of [...a.attributes]) {
    if (!b.hasAttribute(name)) a.removeAttribute(name);
  }
  children(a, b);
}

function children(had: ParentNode & Node, next: ParentNode & Node): void {
  const keyed = new Map<string, Element>();
  for (const el of [...had.children]) {
    const key = keyOf(el);
    if (key !== undefined) keyed.set(key, el);
  }
  const wanted = new Set([...next.children].map(keyOf));
  // The next node on screen not yet matched; everything before it already is as `next` has it.
  let cursor = had.firstChild;
  const drop = (): void => {
    const gone = cursor as ChildNode;
    cursor = gone.nextSibling;
    gone.remove();
  };
  for (const node of [...next.childNodes]) {
    const key = keyOf(node);
    if (key !== undefined) {
      const match = keyed.get(key);
      if (!match || !alike(match, node)) {
        had.insertBefore(node, cursor);
        continue;
      }
      keyed.delete(key);
      // What stands before it and isn't on the new page goes, rather than moving the match up
      // (a move restarts its animations): unkeyed nodes, and rows whose key is gone.
      while (cursor && cursor !== match) {
        const k = keyOf(cursor);
        if (k !== undefined && wanted.has(k)) break;
        drop();
      }
      if (cursor === match) cursor = match.nextSibling;
      else had.insertBefore(match, cursor); // a true reorder
      sync(match, node);
    } else if (cursor && keyOf(cursor) === undefined) {
      const here = cursor;
      cursor = here.nextSibling;
      if (alike(here, node)) sync(here, node);
      else had.replaceChild(node, here);
    } else {
      had.insertBefore(node, cursor);
    }
  }
  while (cursor) drop();
}

/** Make `root`'s contents match `html`, touching only what differs. */
export function patch(root: Element, html: string): void {
  const doc = root.ownerDocument;
  const focused = doc.activeElement;
  const template = doc.createElement('template');
  template.innerHTML = html;
  children(root, template.content);
  // Moving an element takes the focus off it: give it back.
  if (focused instanceof HTMLElement && focused !== doc.activeElement && root.contains(focused)) {
    focused.focus({ preventScroll: true });
  }
}
