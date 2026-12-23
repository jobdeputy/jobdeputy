/**
 * #773, #602: a download's file name from the person's name, for example
 * `Sam-Example-resume.docx`: letters, digits and dashes only, so it is safe on every system.
 */
export function fileName(name: string, kind: 'resume' | 'cover-letter', ext = 'docx'): string {
  const safe = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${safe ? `${safe}-` : ''}${kind}.${ext}`;
}
