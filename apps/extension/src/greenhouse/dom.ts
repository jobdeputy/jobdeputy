import type { FileData } from '../fill/files.ts';

/**
 * #54 PR C (decision 0020): filling a field the way a person would, so the page's own code (React
 * on Greenhouse's form) sees the change: the native value setter and the page's own events. Each
 * returns whether the field now holds the value.
 */

/** A text box or text area, through the native setter (React ignores a plain `value =`). */
export function setText(field: HTMLInputElement | HTMLTextAreaElement, value: string): boolean {
  const view = field.ownerDocument.defaultView;
  const proto =
    field instanceof (view?.HTMLTextAreaElement ?? HTMLTextAreaElement)
      ? (view?.HTMLTextAreaElement ?? HTMLTextAreaElement).prototype
      : (view?.HTMLInputElement ?? HTMLInputElement).prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  field.focus();
  if (setter) setter.call(field, value);
  else field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  field.blur();
  // A phone box may format the number as it takes it (intl-tel-input: "+1 555-010-0").
  const digits = (text: string) => text.replace(/\D/g, '');
  return field.type === 'tel'
    ? digits(value) !== '' && digits(field.value) === digits(value)
    : field.value === value;
}

/**
 * #159: types a search into a search-as-you-type combobox (react-select's input), keeping focus:
 * a blur would clear it and close the menu before its options arrive.
 */
export function typeSearch(field: HTMLInputElement, value: string): boolean {
  const view = field.ownerDocument.defaultView;
  const setter = Object.getOwnPropertyDescriptor(
    (view?.HTMLInputElement ?? HTMLInputElement).prototype,
    'value',
  )?.set;
  field.focus();
  // Greenhouse's own selects show a search's options only in a menu a press opened.
  if (value !== '' && !isOpen(field)) press(field);
  if (setter) setter.call(field, value);
  else field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field.value === value;
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A file input, as if the person chose the file. */
export function attachFile(field: HTMLInputElement, file: FileData): boolean {
  const view = field.ownerDocument.defaultView ?? window;
  const transfer = new view.DataTransfer();
  transfer.items.add(new view.File([bytesOf(file.base64)], file.name, { type: file.type }));
  field.files = transfer.files;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  return field.files?.length === 1 && field.files[0]?.name === file.name;
}

/** Waits for a fact, checking each animation frame, up to `ms`. */
async function until<T>(view: Window, fact: () => T | null, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = fact();
    if (found) return found;
    if (Date.now() > end) return null;
    await new Promise((resolve) => view.setTimeout(resolve, 25));
  }
}

/** How long a press is given to open a menu before the key is tried instead. */
const OPEN_MS = 100;

/** Whether a combobox's menu is open. */
export function isOpen(combobox: HTMLInputElement): boolean {
  return combobox.getAttribute('aria-expanded') === 'true';
}

/**
 * A press on a combobox's control, as a person's click: Greenhouse's own selects open their menu
 * on the press's mouseup, and ignore the keys react-select opens with.
 */
export function press(combobox: HTMLInputElement): void {
  const view = combobox.ownerDocument.defaultView;
  const control = controlOf(combobox);
  if (!view || !control) return;
  for (const type of ['mousedown', 'mouseup', 'click']) {
    control.dispatchEvent(
      new view.MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }),
    );
  }
}

/** A react-select combobox's options: its own menu (aria-controls) first, else by its ID. */
export function optionsOf(combobox: HTMLInputElement): HTMLElement[] {
  const listbox = combobox.getAttribute('aria-controls');
  const scope = listbox ? combobox.ownerDocument.getElementById(listbox) : null;
  const found = scope
    ? [...scope.querySelectorAll<HTMLElement>('[role="option"]')]
    : [
        ...combobox.ownerDocument.querySelectorAll<HTMLElement>(
          `[id^="react-select-${CSS.escape(combobox.id)}-option-"]`,
        ),
      ];
  return found;
}

/** The value a react-select combobox shows, or '' when none is chosen. */
export function chosenText(combobox: HTMLInputElement): string {
  const single = controlOf(combobox)?.querySelector('[class*="single-value"]');
  return single?.textContent?.trim() ?? '';
}

/** The react-select control around a combobox (its value, its loading indicator). */
export function controlOf(combobox: HTMLInputElement): Element | null {
  return combobox.closest('[class*="control"]') ?? combobox.parentElement?.parentElement ?? null;
}

/** A combobox that takes several answers (react-select's `isMulti`): never filled by us. */
export function isMulti(combobox: HTMLInputElement): boolean {
  return Boolean(controlOf(combobox)?.querySelector('[class*="value-container--is-multi"]'));
}

/** Whether a combobox holds any answer: its one value, or any of several. */
export function hasChoice(combobox: HTMLInputElement): boolean {
  return (
    chosenText(combobox) !== '' ||
    Boolean(controlOf(combobox)?.querySelector('[class*="multi-value"]'))
  );
}

/**
 * A react-select combobox (Greenhouse's choice questions): open it, read its options, choose the
 * one `pick` names, and check it was taken. Nothing is chosen when the options don't appear
 * (a search-as-you-type question, say) or `pick` names none.
 */
export async function choose(
  combobox: HTMLInputElement,
  pick: (options: string[]) => number | null,
  ms = 1500,
): Promise<boolean> {
  const view = combobox.ownerDocument.defaultView;
  if (!view) return false;
  combobox.focus();
  // A press opens both react-select and Greenhouse's own selects (job-boards.greenhouse.io, which
  // ignore the keys); only on a closed menu, as a press on an open one (a search's) closes it.
  if (!isOpen(combobox)) press(combobox);
  // A select a press didn't open: the key react-select opens with.
  if (!(await until(view, () => (isOpen(combobox) ? true : null), OPEN_MS))) {
    combobox.dispatchEvent(
      new view.KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true }),
    );
  }
  const options = await until(
    view,
    () => {
      const now = optionsOf(combobox);
      return now.length > 0 ? now : null;
    },
    ms,
  );
  const close = () =>
    combobox.dispatchEvent(new view.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  if (!options) {
    close();
    return false;
  }
  const texts = options.map((option) => option.textContent?.trim() ?? '');
  const index = pick(texts);
  const option = index === null ? undefined : options[index];
  if (!option) {
    close();
    combobox.blur();
    return false;
  }
  option.click();
  const taken = await until(
    view,
    () => (chosenText(combobox) === texts[index ?? -1] ? true : null),
    ms,
  );
  combobox.blur();
  return taken === true;
}
