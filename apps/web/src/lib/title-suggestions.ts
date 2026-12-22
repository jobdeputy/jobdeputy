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
   * The first one is what was meant, so Enter may pick it unasked: it starts as typed, or a whole
   * short form names it. Otherwise ("Analyst" for "Data analyst") Enter adds what was typed.
   */
  sure: boolean;
}

/**
 * #436: the job titles offered for what is typed, three at most: those a whole short form names
 * ("SWE", "front end") first; then the titles that start as typed; then those with a later word
 * that does; then those a short form still being typed would name ("SD" for "SDET"); each in the
 * list's order, the likeliest first. Never one already `chosen`, and nothing over a title typed in
 * full ("Software engineer"). Several words match from a title's start only ("Program manager" is
 * not "Technical program manager").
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
  if (!query || titles.some((title) => plain(title) === query)) return { titles: [], sure: false };
  const taken = new Set(chosen.map(plain));
  const free = (found: readonly string[]) => found.filter((title) => !taken.has(plain(title)));
  const forms = Object.entries(shortForms);
  const meant = free([
    ...forms.filter(([form]) => form === query).map(([, title]) => title),
    ...titles.filter((title) => plain(title).startsWith(query)),
  ]);
  const near = free([
    ...titles.filter((title) =>
      plain(title)
        .split(' ')
        .some((word) => word.startsWith(query)),
    ),
    // One letter begins too many short forms to mean any.
    ...(query.length > 1 ? forms.filter(([form]) => form.startsWith(query)) : []).map(
      ([, title]) => title,
    ),
  ]);
  return {
    titles: [...new Set([...meant, ...near])].slice(0, MAX_SHOWN),
    sure: meant.length > 0,
  };
}
