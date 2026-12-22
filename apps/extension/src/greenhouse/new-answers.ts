import { ANSWER_MAX, cleanQuestion, QUESTION_MAX, questionKey } from '@jobdeputy/shared/questions';
import { type ProfileDetail, profileDetailOf, type Question, savable } from './answers.ts';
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
  // #160: an AI draft the person never changed isn't theirs to save.
  return newAnswersOf(
    givenOn(form).filter((one) => one.kind !== 'text' || !isUnchangedDraft(one.id, one.answer)),
  );
}

/** A question on a form and what it holds as the form is submitted, on any job site. */
export interface Given extends Question {
  kind: 'text' | 'choice';
  answer: string;
}

/** Greenhouse's text boxes and lists, as they are now. */
function givenOn(form: ParentNode): Given[] {
  return scan(form).flatMap((field) => {
    const [element] = field.elements;
    if ((field.kind !== 'text' && field.kind !== 'choice') || !element) return [];
    const answer =
      field.kind === 'choice' ? chosenText(element as HTMLInputElement) : element.value;
    return [{ id: field.key, label: field.label, kind: field.kind, answer }];
  });
}

/** Those of a form's answers the person could save to "Your questions" (`collectNewAnswers`). */
export function newAnswersOf(given: Given[]): NewAnswer[] {
  const found: NewAnswer[] = [];
  const seen = new Set<string>();
  for (const one of given) {
    // As the API keeps it: without a form's marks ("*", "(optional)"), measured so.
    const question = cleanQuestion(one.label);
    if (!question || question.length > QUESTION_MAX) continue;
    if (!savable({ id: one.id, label: one.label, kind: one.kind })) continue;
    const answer = one.answer.trim();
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
  return detailsOf(givenOn(form));
}

/** The profile details among a form's answers (`collectProfileDetails`). */
export function detailsOf(given: Given[]): NewDetail[] {
  const found = new Map<string, NewDetail>();
  for (const { id, label, kind, answer } of given) {
    const shown = answer.trim();
    const detail = profileDetailOf({ id, label, kind }, shown);
    if (detail && !found.has(detail.field)) {
      found.set(detail.field, { ...detail, shown: shown.slice(0, 500) });
    }
  }
  return [...found.values()];
}
