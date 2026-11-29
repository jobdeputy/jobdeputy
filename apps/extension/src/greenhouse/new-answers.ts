import { ANSWER_MAX, cleanQuestion, QUESTION_MAX, questionKey } from '@jobdeputy/shared/questions';
import { type ProfileDetail, profileDetailOf, savable } from './answers.ts';
import { chosenText } from './dom.ts';
import { isUnchangedDraft } from './drafted.ts';
import { scan } from './fill.ts';

/** One question the person answered themselves on a form, and their answer, as sent to save. */
export interface NewAnswer {
  question: string;
  answer: string;
}

/** At most this many from one form (the API's own limit for one save). */
export const MAX_NEW_ANSWERS = 50;

/**
 * #119: as the person submits a form, the questions they answered themselves that could be saved
 * to their profile ("Your questions"): typed text, or a choice's chosen option. Only questions
 * `savable` allows, each once (by `questionKey`), within the API's lengths; checkboxes, radio
 * groups and dates are never offered (`other` fields). Which are new is decided on the
 * confirmation page, against what is saved by then.
 */
export function collectNewAnswers(form: ParentNode): NewAnswer[] {
  const found: NewAnswer[] = [];
  const seen = new Set<string>();
  for (const field of scan(form)) {
    if (field.kind !== 'text' && field.kind !== 'choice') continue;
    const [element] = field.elements;
    if (!element) continue;
    // As the API keeps it: without a form's marks ("*", "(optional)"), measured so.
    const question = cleanQuestion(field.label);
    if (!question || question.length > QUESTION_MAX) continue;
    if (!savable({ id: field.key, label: field.label, kind: field.kind })) continue;
    // #160: an AI draft the person never changed isn't theirs to save.
    if (field.kind === 'text' && isUnchangedDraft(field.key, element.value)) continue;
    const answer = (
      field.kind === 'choice' ? chosenText(element as HTMLInputElement) : element.value
    ).trim();
    if (!answer || answer.length > ANSWER_MAX) continue;
    const key = questionKey(question);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    found.push({ question, answer });
    if (found.length === MAX_NEW_ANSWERS) break;
  }
  return found;
}

/** #118: a profile detail as the form gave it, with the answer as the person saw it. */
export interface NewDetail extends ProfileDetail {
  shown: string;
}

/**
 * #118: as the person submits a form, the profile details they gave on it (`profileDetailOf`: a
 * link, a name, pronouns, a plain yes or no, a self-ID choice they picked), each once. Which
 * their profile lacks is decided on the confirmation page.
 */
export function collectProfileDetails(form: ParentNode): NewDetail[] {
  const found = new Map<string, NewDetail>();
  for (const field of scan(form)) {
    if (field.kind !== 'text' && field.kind !== 'choice') continue;
    const [element] = field.elements;
    if (!element) continue;
    const answer = (
      field.kind === 'choice' ? chosenText(element as HTMLInputElement) : element.value
    ).trim();
    const detail = profileDetailOf({ id: field.key, label: field.label, kind: field.kind }, answer);
    if (detail && !found.has(detail.field)) {
      found.set(detail.field, { ...detail, shown: answer.slice(0, 500) });
    }
  }
  return [...found.values()];
}
