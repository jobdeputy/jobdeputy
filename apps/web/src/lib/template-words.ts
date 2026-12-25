import { DESIGN_IDS } from '@jobdeputy/shared/document-designs';
import { copy, fill } from '@/copy/index.ts';

/**
 * #943: what the pages say of the templates, from the templates themselves: `{templates}` is how
 * many there are, `{templateNames}` all their names, and a template's id (`{proven}`) its name. The
 * words once said "3 designs" and named three that were gone.
 */
const designs = copy.resumeTemplatesPage.designs;
const SLOTS: Record<string, string> = {
  ...Object.fromEntries(DESIGN_IDS.map((id) => [id, designs[id].name])),
  templates: String(DESIGN_IDS.length),
  templateNames: new Intl.ListFormat(copy.locale, { type: 'disjunction' }).format(
    DESIGN_IDS.map((id) => designs[id].name),
  ),
};

/** The same words with those slots filled, however deep they are; any other slot stays. */
export function withTemplates<T>(words: T): T {
  if (typeof words === 'string') return fill(words, SLOTS) as T;
  if (Array.isArray(words)) return words.map(withTemplates) as T;
  if (words && typeof words === 'object') {
    return Object.fromEntries(
      Object.entries(words).map(([key, value]) => [key, withTemplates(value)]),
    ) as T;
  }
  return words;
}
