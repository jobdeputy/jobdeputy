/**
 * #1290: a person's phone number and name in a résumé's text, for the ATS checker. Plain rules:
 * a range of years ("2019 - 2024") is not a phone number, and a name may be in capitals, long, or
 * followed by letters ("JANE EXAMPLE, RN").
 */
const PHONE_LIKE = /\+?\(?\d[\d\s().-]{6,}\d/g;
const YEARS = /\b(19|20)\d{2}\b[\s().-]+(?:\d{1,2}[\s.-]+)?(19|20)\d{2}\b/;
const ISO_DATE = /^(19|20)\d{2}[-.\s]\d{1,2}[-.\s]\d{1,2}$/;

export function hasPhone(text: string): boolean {
  return text.split(/\r?\n/).some((line) =>
    (line.match(PHONE_LIKE) ?? []).some((found) => {
      const digits = found.replace(/\D/g, '').length;
      if (digits < 8 || digits > 15) return false;
      return found.startsWith('+') || (!YEARS.test(found) && !ISO_DATE.test(found.trim()));
    }),
  );
}

const FILE_TITLE = /^(r[ée]sum[ée]|curriculum vitae|cv)$/i;
/** Small words inside a name: "María de la Cruz", "Ludwig van Example". */
const PARTICLE =
  /^(de|del|della|la|las|los|da|das|do|dos|di|du|van|von|der|den|bin|ibn|al|el|y|e)$/;
const NAME_WORD = /^(\p{Lu}[\p{L}'’.-]*|\p{Lo}+)$/u;

/** Whether the résumé opens with a name. `taken`: a line that is something else (a heading, a job). */
export function opensWithName(text: string, taken: (line: string) => boolean): boolean {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  const first = FILE_TITLE.test(lines[0] ?? '') ? lines[1] : lines[0];
  // The name ends where other details begin: "Sam Example | Engineer", "Jane Example, RN".
  const name = (first ?? '').split(/\s*[|•·,(\t]\s*|\s+[-–—]\s+/)[0] ?? '';
  const words = name.split(' ').filter(Boolean);
  return (
    words.length > 0 &&
    words.length <= 7 &&
    !taken(name) &&
    words.every((w, i) => NAME_WORD.test(w) || (i > 0 && PARTICLE.test(w.toLowerCase())))
  );
}
