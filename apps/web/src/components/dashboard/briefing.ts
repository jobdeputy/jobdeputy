import { copy, fill, plural } from '@/copy/index.ts';

const text = copy.dashboard;

/**
 * #855: what the Dashboard says at its top: a greeting, and at most three short sentences from what the
 * lists under it hold, by fixed rules (no AI call, nothing stored). Pure: the page gives the facts.
 */
export interface BriefingFacts {
  /** Applications whose follow-up is due, and the first one's company. */
  due: number;
  dueCompany?: string | undefined;
  /** Résumés, an assistant's drafts among them, to look at. */
  review: number;
  /** Jobs with a résumé looked at: to apply to. */
  apply: number;
  /** New jobs that fit. */
  found: number;
  /** Applications waiting, and whether one of them is an offer (that one waits for the person). */
  waiting: number;
  offers?: boolean;
}

const MOST_SENTENCES = 3;

/** The greeting for an hour here (0 to 23), with the person's first name when it is known. */
export function greeting(hour: number, name?: string): string {
  const part =
    hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening';
  const words = { greeting: text.greetings[part] };
  const known = name?.trim();
  return known ? fill(text.named, { ...words, name: known }) : fill(text.unnamed, words);
}

/** The sentences that are true, the most urgent first, three at most; none: nothing to say. */
export function briefing(facts: BriefingFacts): string[] {
  const say = text.sentences;
  const said: string[] = [];
  const add = (count: number, forms: { one: string; other: string }) => {
    if (count > 0) said.push(plural(forms, count));
  };
  add(facts.due, {
    ...say.due,
    one: fill(say.due.one, { company: facts.dueCompany ?? '' }),
  });
  add(facts.review, say.review);
  add(facts.apply, say.apply);
  add(facts.found, say.found);
  add(facts.waiting, facts.offers ? say.inProgress : say.waiting);
  return said.slice(0, MOST_SENTENCES);
}
