/**
 * #160: the AI drafts placed on this page, by field key, as placed. A field whose value is still
 * its draft is the AI's words, not the person's: #119's "Save N new answers" never offers it.
 * Kept by key and text, not by a mark on a node: the page may draw the field again, and its own
 * scripts may fire events on it.
 */
const placed = new Map<string, string>();

export function rememberDraft(key: string, text: string): void {
  placed.set(key, text.trim());
}

/** Whether `value` is the field's AI draft, unchanged. */
export function isUnchangedDraft(key: string, value: string): boolean {
  const draft = placed.get(key);
  return draft !== undefined && draft === value.trim();
}

/** For tests: a new page. */
export function forgetDrafts(): void {
  placed.clear();
}
