/**
 * #1204: how the header's search matches: every word typed starts a word of what is searched, in
 * any order, whatever the case or accents ("resume" finds "Résumés").
 */
const plain = (words: string) =>
  words
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export function matchesWords(typed: string, ...searched: (string | undefined)[]): boolean {
  const asked = plain(typed);
  const words = plain(searched.filter(Boolean).join(' '));
  return asked.length > 0 && asked.every((word) => words.some((each) => each.startsWith(word)));
}

/** Whether what was typed is a link ("https://…", "boards.greenhouse.io/acme"), not words. */
export function isLink(typed: string): boolean {
  return /^(https?:\/\/\S+|[\w-]+(\.[\w-]+)+(\/\S*)?)$/i.test(typed.trim());
}
