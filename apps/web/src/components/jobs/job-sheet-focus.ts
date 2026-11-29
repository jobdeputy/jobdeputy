/** #121: where the focus is, as a job's sheet (in Matches or Applications) closes. */

/** The job's sheet, while it is in the page (open, or sliding out). */
export function sheetPanel(): Element | null {
  return document.querySelector('[data-slot="sheet-content"]');
}

/**
 * The job's sheet and the dialogs opened from it (a résumé's Preview or Edit, portaled outside
 * it): focus in any of them goes when the job does.
 */
export function jobLayers(): Element[] {
  return [...document.querySelectorAll('[data-slot="sheet-content"], [role="dialog"]')];
}

/**
 * Whether a line replacing what just went (`gone`: a job's pane and row, Undo's line) may take the
 * focus: only if the focus was in it, or is lost. Never from where the person has moved on to.
 */
export function focusFreed(...gone: (Element | null)[]): boolean {
  const at = document.activeElement;
  return (
    at === null ||
    at === document.body ||
    // WebKit can keep a removed element as the active one: its focus is lost all the same.
    !at.isConnected ||
    gone.some((each) => each?.contains(at))
  );
}
