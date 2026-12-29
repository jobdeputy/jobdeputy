import { copy } from '../src/copy/index.ts';

/**
 * #1241: a fact's value as a test reads it. An empty row shows an Add button (Add a headline ·
 * Optional, or Answer · Required for a question), read as the "Not added" or "Not answered" it
 * stands for.
 */
export function factText(value: Element | null | undefined): string {
  if (!value) return '';
  if (value.querySelector('[data-slot="add-fact"]')) return copy.profilePage.notAdded;
  if (value.querySelector('[data-slot="answer-fact"]')) return copy.profilePage.answers.notAnswered;
  return value.textContent ?? '';
}
