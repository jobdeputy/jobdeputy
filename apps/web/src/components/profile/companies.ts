/**
 * #1036: the companies to leave out as a form's one field (`useProfileForm`): a name a line, each
 * ended by a line break, then what is typed and not added yet.
 */

const oneLine = (name: string) => name.replace(/\s+/g, ' ').trim();

/** The field's text: the names added, then what is typed. */
export const companiesText = (names: readonly string[], draft = ''): string =>
  names.map((name) => `${oneLine(name)}\n`).join('') + draft;

/** The names added, and what is typed and not added yet. */
export function companyLines(text: string): { names: string[]; draft: string } {
  const lines = text.split('\n');
  return { draft: lines.at(-1) ?? '', names: lines.slice(0, -1) };
}

/** The names with one more; the same names where it is empty or there already, whatever its case. */
export function addCompany(names: readonly string[], typed: string): string[] {
  const name = oneLine(typed);
  const there = names.some((each) => each.toLowerCase() === name.toLowerCase());
  return name && !there ? [...names, name] : [...names];
}

/** The names a save sends: those added, and the one typed. */
export function companiesToSave(text: string): string[] {
  const { names, draft } = companyLines(text);
  return [...names, draft].reduce<string[]>(addCompany, []);
}
