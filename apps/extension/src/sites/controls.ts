import { attachFile, setText } from '../greenhouse/dom.ts';
import type { Slot } from './engine.ts';

/**
 * #54: the plain widgets Lever's and Ashby's forms are made of, as slots: a text box, a native
 * list, a group of radio buttons or of buttons, a file. Each is filled the way a person would
 * (the native setter, a click, the page's own events) and checked to have taken the answer.
 */
type Base = Pick<Slot, 'key' | 'label' | 'required' | 'wrapper' | 'own'>;

/** A label as people read it: one line, without a required mark (`*`, Lever's `✱`). */
export function clean(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/\s+/g, ' ')
    .replace(/\s*[*✱]\s*$/, '')
    .trim();
}

/** Shown on the page (not `display: none`, not in a hidden section). */
export function shown(element: Element): boolean {
  return typeof element.checkVisibility === 'function'
    ? element.checkVisibility()
    : element.getClientRects().length > 0;
}

/** Waits for a fact, checking every 25 ms, up to `ms`. */
export async function until<T>(view: Window, fact: () => T | null, ms: number): Promise<T | null> {
  const end = Date.now() + ms;
  for (;;) {
    const found = fact();
    if (found) return found;
    if (Date.now() > end) return null;
    await new Promise((resolve) => view.setTimeout(resolve, 25));
  }
}

export function textSlot(base: Base, field: HTMLInputElement | HTMLTextAreaElement): Slot {
  return {
    ...base,
    kind: 'text',
    empty: () => field.value.trim() === '',
    answer: () => field.value,
    ...(field instanceof HTMLTextAreaElement ? { long: field } : {}),
    setText: (value) => setText(field, value),
    focus: () => field.focus({ preventScroll: true }),
  };
}

export function fileSlot(base: Base, field: HTMLInputElement, hasFile = () => false): Slot {
  return {
    ...base,
    kind: 'file',
    // Some sites show the file they took and empty the input: either counts.
    empty: () => (field.files?.length ?? 0) === 0 && !hasFile(),
    attach: (file) => attachFile(field, file),
  };
}

/** A native list: its options but the placeholder ("Select…", an empty value). */
export function selectSlot(base: Base, select: HTMLSelectElement): Slot {
  const real = () =>
    [...select.options].filter((option) => option.value !== '' && !option.disabled);
  return {
    ...base,
    kind: 'choice',
    multi: select.multiple,
    empty: () => select.value === '',
    answer: () => (select.value === '' ? '' : clean(select.selectedOptions[0]?.textContent)),
    options: () => real().map((option) => clean(option.textContent)),
    async choose(index) {
      const option = real()[index];
      if (!option) return false;
      const view = select.ownerDocument.defaultView;
      const setter = view
        ? Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, 'value')?.set
        : undefined;
      select.focus();
      if (setter) setter.call(select, option.value);
      else select.value = option.value;
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
      select.blur();
      return select.value === option.value;
    },
    focus: () => select.focus({ preventScroll: true }),
  };
}

/** A radio button's words: its label (by `for`, or around it). */
function radioText(radio: HTMLInputElement): string {
  const byFor = radio.id
    ? radio.ownerDocument.querySelector(`label[for="${CSS.escape(radio.id)}"]`)
    : null;
  return clean((byFor ?? radio.closest('label'))?.textContent);
}

/** One question's radio buttons: choosing clicks the one, as a person would. */
export function radioSlot(base: Base, radios: HTMLInputElement[]): Slot {
  return {
    ...base,
    kind: 'choice',
    empty: () => !radios.some((radio) => radio.checked),
    answer: () => {
      const picked = radios.find((radio) => radio.checked);
      return picked ? radioText(picked) : '';
    },
    options: () => radios.map(radioText),
    async choose(index) {
      const radio = radios[index];
      if (!radio) return false;
      radio.click();
      const view = radio.ownerDocument.defaultView;
      return view ? (await until(view, () => (radio.checked ? true : null), 500)) === true : false;
    },
    focus: () => radios[0]?.focus({ preventScroll: true }),
  };
}

/**
 * A choice drawn as buttons (Ashby's Yes and No): pressing one chooses it; it's chosen once
 * the page marks it pressed.
 */
export function buttonsSlot(
  base: Base,
  buttons: HTMLButtonElement[],
  chosen: (button: HTMLButtonElement) => boolean,
): Slot {
  return {
    ...base,
    kind: 'choice',
    empty: () => !buttons.some(chosen),
    options: () => buttons.map((button) => clean(button.textContent)),
    async choose(index) {
      const button = buttons[index];
      if (!button) return false;
      button.click();
      const view = button.ownerDocument.defaultView;
      return view ? (await until(view, () => (chosen(button) ? true : null), 500)) === true : false;
    },
    focus: () => buttons[0]?.focus({ preventScroll: true }),
  };
}

/** Types into a search box without leaving it (leaving may clear it or close its results). */
export function typeInto(field: HTMLInputElement, value: string): void {
  const view = field.ownerDocument.defaultView;
  const setter = view
    ? Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')?.set
    : undefined;
  field.focus();
  if (setter) setter.call(field, value);
  else field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A question no slot kind fills: counted, and left for the person. */
export function otherSlot(base: Base, empty: () => boolean, multi = false): Slot {
  return { ...base, kind: 'other', multi, empty };
}
