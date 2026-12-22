/** As many as fit under the field without covering the screen's button. */
const MAX_SHOWN = 3;

/** As words are compared: lowercase, with hyphens and slashes as spaces ("Full-stack"). */
const plain = (text: string) =>
  text
    .toLowerCase()
    .split(/[\s/-]+/)
    .filter(Boolean)
    .join(' ');

/**
 * #436: the job titles offered for what is typed, three at most: those a whole short form names
 * ("SWE", "front end") first; then the titles that start as typed, or with a word that does, in the
 * list's order (the likeliest first); then those a short form still being typed would name ("SD" for
 * "SDE"). Enter picks the first one offered, so nothing is offered over a title typed in full
 * ("Software engineer" stays it), and several words match from a title's start only ("Program
 * manager" is not "Technical program manager").
 */
export function titlesFor(
  typed: string,
  {
    titles,
    shortForms,
  }: { titles: readonly string[]; shortForms: Readonly<Record<string, string>> },
): string[] {
  const query = plain(typed);
  if (!query || titles.some((title) => plain(title) === query)) return [];
  const forms = Object.entries(shortForms);
  const found = [
    ...forms.filter(([form]) => form === query).map(([, title]) => title),
    ...titles.filter(
      (title) =>
        plain(title).startsWith(query) ||
        plain(title)
          .split(' ')
          .some((word) => word.startsWith(query)),
    ),
    // One letter begins too many short forms to mean any.
    ...(query.length > 1 ? forms.filter(([form]) => form.startsWith(query)) : []).map(
      ([, title]) => title,
    ),
  ];
  return [...new Set(found)].slice(0, MAX_SHOWN);
}
