import {
  clean,
  fileSlot,
  otherSlot,
  radioSlot,
  selectSlot,
  shown,
  textSlot,
  typeInto,
  until,
} from './controls.ts';
import type { SiteForm, Slot } from './engine.ts';

/**
 * #54 (decision 0020): Lever's application form (`jobs.lever.co/<company>/<id>/apply`), checked
 * against live forms on 2026-11-30. Plain HTML: each question is an `.application-question`
 * holding its label (`.application-label`, the words in `.text` on a company's own questions)
 * and its field: a text box, a native list, radio buttons, checkboxes, the résumé's file, or the
 * place search ("Current location"). Lever's own fields are known by their names.
 */
export const LEVER_FORM = 'form#application-form';

/** Lever's own fields, by name, as the answers know them. */
const OWN: Record<string, string> = {
  name: 'full_name',
  email: 'email',
  phone: 'phone',
  resume: 'resume',
  location: 'candidate-location',
  'eeo[gender]': 'gender',
  'eeo[race]': 'race_survey',
  'eeo[veteran]': 'veteran_status',
  'eeo[disability]': 'disability_status',
};

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** How long Lever's place search may take: half a second's pause, then its own lookup. */
const SEARCH_MS = 5000;

function labelOf(question: Element): string {
  const label = question.querySelector('.application-label');
  return clean((label?.querySelector('.text') ?? label)?.textContent);
}

function isRequired(question: Element, fields: Field[]): boolean {
  return (
    Boolean(question.querySelector('.application-label .required')) ||
    fields.some((field) => field.required || field.getAttribute('aria-required') === 'true')
  );
}

/**
 * Lever's "Current location": typing searches (on a key, after half a second), and choosing a
 * result is a press on it, which fills the box and its hidden twin (the place Lever keeps).
 */
function locationSlot(base: Omit<Slot, 'kind' | 'empty'>, input: HTMLInputElement): Slot {
  const question = input.closest('.application-question') ?? input.parentElement;
  const chosen = () =>
    question?.querySelector<HTMLInputElement>('#selected-location, input[name="selectedLocation"]');
  return {
    ...base,
    kind: 'choice',
    empty: () => input.value.trim() === '',
    focus: () => input.focus({ preventScroll: true }),
    async search(term, pick) {
      const view = input.ownerDocument.defaultView;
      if (!view) return false;
      typeInto(input, term);
      input.dispatchEvent(
        new view.KeyboardEvent('keydown', { key: term.at(-1) ?? 'a', bubbles: true }),
      );
      const results = await until(
        view,
        () => {
          const found = [
            ...(question?.querySelectorAll<HTMLElement>('.dropdown-results .dropdown-location') ??
              []),
          ];
          return found.length > 0 ? found : null;
        },
        SEARCH_MS,
      );
      const index = results ? pick(results.map((result) => clean(result.textContent))) : null;
      const result = index === null ? undefined : results?.[index];
      if (!result) {
        const none = results === null;
        // Nothing that is the person's place: the box is emptied (as Lever does on leaving it).
        typeInto(input, '');
        input.blur();
        return none ? 'none' : false;
      }
      const text = clean(result.textContent);
      result.dispatchEvent(new view.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      input.blur();
      return clean(input.value) === text && (chosen()?.value ?? '') !== '';
    },
  };
}

function slotOf(question: HTMLElement, index: number): Slot | null {
  const fields = [
    ...question.querySelectorAll<Field>('input:not([type="hidden"]), textarea, select'),
  ].filter(
    (field) =>
      !field.disabled &&
      // A file input is drawn as its button; any other field the page hides isn't asked now
      // (Lever's custom pronouns box, until "Custom" is ticked).
      (field.type === 'file' || shown(field)),
  );
  const [first] = fields;
  if (!first || (!shown(question) && first.type !== 'file')) return null;
  const label = labelOf(question);
  const name = first.getAttribute('name') ?? '';
  const base = {
    key: OWN[name] ?? (name ? `name:${name}` : `lever-${index}`),
    label,
    required: isRequired(question, fields),
    wrapper: question,
    // The company's own questions are its cards and surveys.
    own: !/^(cards|surveysResponses)\[/.test(name),
  };
  if (first instanceof HTMLInputElement && first.type === 'file') {
    return fileSlot(base, first);
  }
  if (first instanceof HTMLInputElement && first.classList.contains('location-input')) {
    return locationSlot(base, first);
  }
  const boxes = fields.filter(
    (field): field is HTMLInputElement =>
      field instanceof HTMLInputElement && (field.type === 'radio' || field.type === 'checkbox'),
  );
  if (boxes.length > 0) {
    const checked = () => boxes.some((box) => box.checked);
    // Several answers ("select all that apply", pronouns), or one consent box: the person's.
    if (boxes.some((box) => box.type === 'checkbox'))
      return otherSlot(base, () => !checked(), boxes.length > 1);
    return radioSlot(base, boxes);
  }
  if (first instanceof HTMLSelectElement) return selectSlot(base, first);
  if (first instanceof HTMLTextAreaElement) return textSlot(base, first);
  if (['text', 'email', 'tel', 'url', ''].includes(first.type)) {
    return textSlot(base, first as HTMLInputElement);
  }
  return otherSlot(base, () => first.value.trim() === '');
}

export const lever: SiteForm = {
  scan(root) {
    const slots: Slot[] = [];
    const keys = new Set<string>();
    root.querySelectorAll<HTMLElement>('.application-question').forEach((question, index) => {
      // A question inside another (a survey's list in its section) is read on its own.
      if (question.querySelector('.application-question')) return;
      const slot = slotOf(question, index);
      if (!slot || keys.has(slot.key)) return;
      keys.add(slot.key);
      slots.push(slot);
    });
    return slots;
  },
};
