import { setText } from '../greenhouse/dom.ts';
import { clean, fileSlot, otherSlot, shown, textSlot, typeInto, until } from './controls.ts';
import type { SiteForm, Slot } from './engine.ts';

/**
 * #553 (decision 0020): SmartRecruiters' application form
 * (`jobs.smartrecruiters.com/oneclick-ui/company/<company>/publication/<id>`), checked against a
 * live form on 2026-12-21, nothing sent. Its fields are web components (`spl-input`, …) named by
 * their `id`, `data-test` and `label`, each drawing its real box inside its own open shadow root.
 * Read: text boxes, the city search, the phone number and the résumé. The form's later steps
 * weren't seen (they open only after sending the first): their text boxes are the same component;
 * their lists and choices aren't read, so they are the person's.
 */
export const SMARTRECRUITERS_FORM = 'oc-oneclick-form-root';

/** The form's own fields, by the component's ID, as the answers know them. */
const OWN: Record<string, string> = {
  'first-name-input': 'first_name',
  'last-name-input': 'last_name',
  'email-input': 'email',
};
const CONFIRM_EMAIL = 'confirm-email-input';
/** Written to one employer: never one written to another, so only the person's. */
const MESSAGE = 'hiring-manager-message-input';

/** How long the city search and the list of files may take. */
const SEARCH_MS = 5000;
const FILE_MS = 5000;

type Box = HTMLInputElement | HTMLTextAreaElement;

/** The first match inside a component, looking into the components it is drawn with. */
function inside<T extends Element>(host: Element, selector: string): T | null {
  const root = host.shadowRoot;
  if (!root) return null;
  const own = root.querySelector<T>(selector);
  if (own) return own;
  for (const element of root.querySelectorAll('*')) {
    const found = element.shadowRoot ? inside<T>(element, selector) : null;
    if (found) return found;
  }
  return null;
}

const baseOf = (host: HTMLElement, key: string) => ({
  key,
  label: clean(host.getAttribute('label')),
  required: host.hasAttribute('required'),
  wrapper: host,
});

/** The email typed again: what the form's email box holds, so the two are always the same. */
function confirmSlot(host: HTMLElement, box: HTMLInputElement, email: () => Box | null): Slot {
  const slot = textSlot(baseOf(host, CONFIRM_EMAIL), box);
  return {
    ...slot,
    answerAs: 'email',
    setText: () => {
      const value = email()?.value.trim() ?? '';
      return value !== '' && setText(box, value);
    },
  };
}

/** The phone: given with its country code, which the form moves to its own list beside it. */
function phoneSlot(host: HTMLElement, box: HTMLInputElement): Slot {
  const digits = (text: string) => text.replace(/\D/g, '');
  return {
    ...textSlot(baseOf(host, 'phone'), box),
    setText(value) {
      if (setText(box, value)) return true;
      const left = digits(box.value);
      return left.length >= 4 && digits(value).endsWith(left);
    },
  };
}

/** The city: typing searches, and pressing a result keeps the place, not just its words. */
function citySlot(host: HTMLElement, box: HTMLInputElement): Slot {
  const results = () => [
    ...(host.shadowRoot?.querySelectorAll<HTMLElement>('spl-select-option') ?? []),
  ];
  return {
    ...baseOf(host, 'candidate-location'),
    kind: 'choice',
    empty: () => box.value.trim() === '',
    focus: () => box.focus({ preventScroll: true }),
    async search(term, pick) {
      const view = box.ownerDocument.defaultView;
      if (!view) return false;
      typeInto(box, term);
      const found = await until(
        view,
        () => {
          const now = results();
          return now.length > 0 ? now : null;
        },
        SEARCH_MS,
      );
      const index = found ? pick(found.map((option) => clean(option.textContent))) : null;
      const option = index === null ? undefined : found?.[index];
      if (!option) {
        // Nothing that is the person's place: the box is emptied, never left half answered.
        typeInto(box, '');
        box.blur();
        // Never 'none' (then the country is searched): a slow search isn't one of countries only.
        return false;
      }
      const text = clean(option.textContent);
      option.click();
      const kept = await until(view, () => (clean(box.value) === text ? true : null), 500);
      box.blur();
      if (kept) return true;
      typeInto(box, '');
      return false;
    },
  };
}

/** The résumé: the form takes the file, empties its input and lists the file below it. */
function resumeSlot(host: HTMLElement, input: HTMLInputElement): Slot {
  const listed = () => Boolean(host.shadowRoot?.querySelector('[class*="file-list-item"]'));
  // Its label ("Resume *") is beside it, not on it.
  const around = host.closest('spl-form-field')?.parentElement ?? host.parentElement;
  const required = /\*/.test(around?.textContent ?? '');
  const slot = fileSlot({ ...baseOf(host, 'resume'), label: 'Resume', required }, input, listed);
  return {
    ...slot,
    async attach(file) {
      const view = input.ownerDocument.defaultView;
      if (slot.attach?.(file) === true) return true;
      return view ? (await until(view, () => (listed() ? true : null), FILE_MS)) === true : false;
    },
  };
}

const CITY = 'spl-autocomplete[data-test="location-autocomplete"]';
const TEXT_TYPES = ['text', 'email', 'tel', 'url', ''];

function slotOf(host: HTMLElement, root: ParentNode): Slot | null {
  // "Easy Apply", which fills the form from a file, isn't the résumé: only the résumé's own box.
  if (host.matches('spl-dropzone')) {
    const input = inside<HTMLInputElement>(host, 'input[type="file"]');
    return input ? resumeSlot(host, input) : null;
  }
  const box = inside<Box>(
    host,
    host.matches('spl-textarea')
      ? 'textarea'
      : host.matches('spl-phone-field')
        ? 'input[type="tel"]'
        : 'input',
  );
  if (!box || box.disabled || !shown(box)) return null;
  if (host.matches('spl-phone-field')) return phoneSlot(host, box as HTMLInputElement);
  if (host.matches(CITY)) return citySlot(host, box as HTMLInputElement);
  // A number, a date, another list searched by typing: counted, and left for the person.
  if (
    host.id === MESSAGE ||
    host.matches('spl-autocomplete') ||
    (host.matches('spl-input') && !TEXT_TYPES.includes(box.type))
  ) {
    return otherSlot(baseOf(host, `id:${host.id}`), () => box.value.trim() === '');
  }
  if (host.id === CONFIRM_EMAIL) {
    return confirmSlot(host, box as HTMLInputElement, () => {
      const email = root.querySelector('spl-input#email-input');
      return email ? inside<Box>(email, 'input') : null;
    });
  }
  return host.id ? textSlot(baseOf(host, OWN[host.id] ?? `id:${host.id}`), box) : null;
}

const RESUME = 'spl-dropzone[data-test="resume-upload"]';
const FIELDS = ['spl-input', 'spl-textarea', 'spl-phone-field', 'spl-autocomplete', RESUME].join(
  ', ',
);

export const smartrecruiters: SiteForm = {
  scan(root) {
    const slots: Slot[] = [];
    const keys = new Set<string>();
    for (const host of root.querySelectorAll<HTMLElement>(FIELDS)) {
      const slot = slotOf(host, root);
      if (!slot || keys.has(slot.key)) continue;
      keys.add(slot.key);
      slots.push(slot);
    }
    return slots;
  },
  // The résumé the person attaches is listed inside its box.
  hidden: (root) => [...root.querySelectorAll(RESUME)].flatMap((host) => host.shadowRoot ?? []),
};
