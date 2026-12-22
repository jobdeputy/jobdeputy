/** As many as fit under the field without covering the screen's button. */
const MAX_SHOWN = 3;

/** As words are compared: lowercase, with hyphens and slashes as spaces ("Full-stack"). */
const plain = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s/-]+/)
    .filter(Boolean)
    .join(' ');

export interface TitleOffer {
  titles: string[];
  /**
   * The title a whole short form names ("SWE"), chosen already or not: what Enter means. Without
   * one, Enter adds what was typed: a guess would swap "Engineer" for "Engineering manager".
   */
  named?: string;
}

/**
 * #436: the job titles offered for what is typed, three at most: the one a whole short form names
 * ("SWE", "front end") first; then the titles that start as typed; then those with a later word
 * that does; then those a short form still being typed would name ("SD" for "SDET"); each in the
 * list's order, the likeliest first. Never one already `chosen`, and none for a title typed in full.
 */
export function titlesFor(
  typed: string,
  {
    titles,
    shortForms,
    chosen = [],
  }: {
    titles: readonly string[];
    shortForms: Readonly<Record<string, string>>;
    chosen?: readonly string[];
  },
): TitleOffer {
  const query = plain(typed);
  if (!query || titles.some((title) => plain(title) === query)) return { titles: [] };
  const taken = new Set(chosen.map(plain));
  const forms = Object.entries(shortForms);
  const named = forms.find(([form]) => form === query)?.[1];
  const found = [
    ...(named ? [named] : []),
    ...titles.filter((title) => plain(title).startsWith(query)),
    ...titles.filter((title) =>
      plain(title)
        .split(' ')
        .some((word) => word.startsWith(query)),
    ),
    // One letter begins too many short forms to mean any.
    ...(query.length > 1 ? forms.filter(([form]) => form.startsWith(query)) : []).map(
      ([, title]) => title,
    ),
  ];
  return {
    titles: [...new Set(found)].filter((title) => !taken.has(plain(title))).slice(0, MAX_SHOWN),
    ...(named ? { named } : {}),
  };
}
