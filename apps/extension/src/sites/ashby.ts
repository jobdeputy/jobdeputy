import {
  buttonsSlot,
  clean,
  fileSlot,
  otherSlot,
  radioSlot,
  shown,
  textSlot,
  typeInto,
  until,
} from './controls.ts';
import type { SiteForm, Slot } from './engine.ts';

/**
 * #54 (decision 0020): Ashby's application form (`jobs.ashbyhq.com/<company>/<id>/application`,
 * also in a company site's frame), checked against live forms on 2026-11-30. A React form: each
 * question is an entry with its path (`data-field-path`: Ashby's own fields are `_systemfield_…`,
 * a company's are IDs) and its title (`.ashby-application-form-question-title`, marked required
 * by its class). Its widgets: text boxes, Yes and No buttons, radio groups, checkbox groups, a
 * place search, a date picker, files.
 */
/**
 * The pane holding the form and, in a container of its own beside it, the self-ID survey; else
 * the form alone.
 */
export const ASHBY_FORM = '.ashby-job-posting-right-pane, .ashby-application-form-container';

/** Ashby's own fields, by path, as the answers know them. */
const OWN: Record<string, string> = {
  _systemfield_name: 'full_name',
  _systemfield_email: 'email',
  _systemfield_phone: 'phone',
  _systemfield_resume: 'resume',
  _systemfield_location: 'candidate-location',
  _systemfield_eeoc_gender: 'gender',
  _systemfield_eeoc_race: 'race_survey',
  _systemfield_eeoc_veteran_status: 'veteran_status',
  _systemfield_eeoc_disability_status: 'disability_status',
};

/** Ashby's place lookup can be slow on a busy page: a search that lists nothing in this long has none. */
const SEARCH_MS = 8000;
const NO_RESULTS_AFTER_MS = 600;

/** Ashby's place search: typing lists places (`role="option"`), and a click chooses one. */
function placeSlot(
  base: Omit<Slot, 'kind' | 'empty'>,
  input: HTMLInputElement,
  searchMs: number,
): Slot {
  const scope = () => {
    const listbox = input.getAttribute('aria-controls');
    return (
      (listbox ? input.ownerDocument.getElementById(listbox) : null) ??
      input.closest('[data-field-path]') ??
      input.ownerDocument
    );
  };
  const optionsNow = () => [...scope().querySelectorAll<HTMLElement>('[role="option"]')];
  /** Ashby's own "No results", once its lookup has ended ("Loading…" before it). */
  const said = (state: 'loading' | 'empty') =>
    Boolean(scope().querySelector(`.ashby-application-form-input-autocomplete-popup-${state}`));
  return {
    ...base,
    kind: 'choice',
    empty: () => input.value.trim() === '',
    focus: () => input.focus({ preventScroll: true }),
    async search(term, pick) {
      const view = input.ownerDocument.defaultView;
      if (!view) return false;
      typeInto(input, term);
      // "No results" counts once this search's lookup was seen, or after a moment: never the
      // previous search's, still shown as this one starts.
      const start = Date.now();
      let looked = false;
      const results = await until<HTMLElement[] | 'none'>(
        view,
        () => {
          const found = optionsNow();
          if (found.length > 0) return found;
          if (said('loading')) looked = true;
          else if (said('empty') && (looked || Date.now() - start > NO_RESULTS_AFTER_MS)) {
            return 'none';
          }
          return null;
        },
        searchMs,
      );
      const listed = Array.isArray(results) ? results : null;
      const index = listed ? pick(listed.map((result) => clean(result.textContent))) : null;
      const result = index === null ? undefined : listed?.[index];
      if (!result) {
        const none = listed === null;
        typeInto(input, '');
        input.blur();
        return none ? 'none' : false;
      }
      const text = clean(result.textContent);
      result.click();
      const taken = await until(view, () => (clean(input.value) === text ? true : null), 1000);
      input.blur();
      return taken === true;
    },
  };
}

function slotOf(entry: HTMLElement, index: number, searchMs: number): Slot | null {
  if (!shown(entry)) return null;
  const path = entry.dataset.fieldPath ?? '';
  const title = entry.querySelector('.ashby-application-form-question-title');
  const label = clean(title?.textContent);
  const fields = [
    ...entry.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input:not([type="hidden"]), textarea',
    ),
  ].filter((field) => !field.disabled);
  const required =
    /(^|\s)_required_/.test(title?.className ?? '') ||
    fields.some((field) => field.required && field.type !== 'radio');
  const tel = fields.find((field) => field.type === 'tel');
  const base = {
    key: OWN[path] ?? (tel ? 'phone' : path ? `path:${path}` : `ashby-${index}`),
    label,
    required,
    wrapper: entry,
  };
  const yesNo = entry.querySelector('.ashby-application-form-input-yesno');
  if (yesNo) {
    const buttons = [...yesNo.querySelectorAll<HTMLButtonElement>('button')];
    return buttonsSlot(base, buttons, (button) => button.getAttribute('aria-pressed') === 'true');
  }
  const file = fields.find((field): field is HTMLInputElement => field.type === 'file');
  if (file) {
    const key = OWN[path] ?? (/cover letter/i.test(label) ? 'cover_letter' : base.key);
    // Ashby shows the file it took by its name, beside a button to remove it.
    const hasFile = () => Boolean(entry.querySelector('[class*="fileName"], [class*="filename"]'));
    return fileSlot({ ...base, key }, file, hasFile);
  }
  const radios = fields.filter((field): field is HTMLInputElement => field.type === 'radio');
  const checkboxes = fields.filter((field) => field.type === 'checkbox');
  const text = fields.find(
    (field) =>
      field instanceof HTMLTextAreaElement ||
      (['text', 'email', 'tel', 'url', 'number'].includes(field.type) &&
        field.getAttribute('role') !== 'combobox'),
  );
  const combobox = fields.find(
    (field): field is HTMLInputElement => field.getAttribute('role') === 'combobox',
  );
  if (combobox) {
    return path === '_systemfield_location'
      ? placeSlot(base, combobox, searchMs)
      : otherSlot(base, () => combobox.value.trim() === '');
  }
  // A date (a picker of its own): the person's.
  if (entry.querySelector('.ashby-application-form-input-date')) {
    return otherSlot(base, () => !text?.value.trim());
  }
  // The phone's box comes with its own consents to texts (radio buttons): the box is the question.
  if (text) return textSlot(base, text);
  if (entry.querySelector('.ashby-application-form-input-radio-group') && radios.length > 0) {
    return radioSlot(base, radios);
  }
  if (checkboxes.length > 0) {
    // "Select all that apply", or one box to tick (a consent, an acknowledgement): the person's.
    const checked = () => checkboxes.some((box) => (box as HTMLInputElement).checked);
    return otherSlot(base, () => !checked(), checkboxes.length > 1);
  }
  return null;
}

/** Ashby's form; `searchMs`: how long a place search may take to list anything. */
export function ashbyForm({ searchMs = SEARCH_MS } = {}): SiteForm {
  return {
    scan(root) {
      const slots: Slot[] = [];
      const keys = new Set<string>();
      root.querySelectorAll<HTMLElement>('[data-field-path]').forEach((entry, index) => {
        if (entry.querySelector('[data-field-path]')) return;
        const slot = slotOf(entry, index, searchMs);
        if (!slot || keys.has(slot.key)) return;
        keys.add(slot.key);
        slots.push(slot);
      });
      return slots;
    },
  };
}

export const ashby = ashbyForm();
