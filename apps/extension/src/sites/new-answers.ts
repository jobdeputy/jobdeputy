import {
  detailsOf,
  type Given,
  type NewAnswer,
  type NewDetail,
  newAnswersOf,
} from '../greenhouse/new-answers.ts';
import type { SiteForm } from './engine.ts';

/**
 * #54: what the person answered on a job site's form, for its page after the submit to offer to
 * save ("Save N new answers", #119), by the same rules as on Greenhouse's. Several answers,
 * consents and places are never offered (their slots give no `answer`).
 */
export function answersGiven(
  site: SiteForm,
  root: ParentNode,
): { answers: NewAnswer[]; details: NewDetail[] } {
  const given = site.scan(root).flatMap((slot): (Given & { own: boolean })[] => {
    if ((slot.kind !== 'text' && slot.kind !== 'choice') || slot.multi || !slot.answer) return [];
    const { kind, label } = slot;
    return [
      { id: slot.answerAs ?? slot.key, label, kind, answer: slot.answer(), own: slot.own === true },
    ];
  });
  return { answers: newAnswersOf(given.filter((one) => !one.own)), details: detailsOf(given) };
}

/**
 * Whether the person is submitting this form: the form's own submit, or their click on its
 * button. Lever's button isn't a submit: its script sends the form later, after a CAPTCHA. Only
 * what the browser made counts, never an event a page's script dispatched.
 */
export function isSubmit(
  event: Pick<Event, 'type' | 'target' | 'isTrusted'>,
  root: Element,
  button: string,
): boolean {
  if (!event.isTrusted || !(event.target instanceof Element)) return false;
  if (event.type === 'submit') return event.target === root;
  const pressed = event.target.closest(button);
  return event.type === 'click' && pressed !== null && root.contains(pressed);
}
