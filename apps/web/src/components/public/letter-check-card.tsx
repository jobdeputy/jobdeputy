import { coverLetterCopy, LENGTH_SLOTS } from '@/components/public/cover-letter-text.ts';
import { copy, fill, plural } from '@/copy/index.ts';
import type { LetterFinding } from '@/lib/letter-check.ts';
import { cn } from '@/lib/utils.ts';

const text = coverLetterCopy.check;
/** The most skills a row names. */
const SKILLS_SHOWN = 3;

const list = (items: readonly string[], type: 'conjunction' | 'disjunction') =>
  new Intl.ListFormat(copy.locale, { type }).format(items.slice(0, SKILLS_SHOWN));

/** A finding in words. */
export function findingWords(
  finding: LetterFinding,
  names: { company: string; role: string; readCompany: string | null },
): string {
  switch (finding.id) {
    case 'length': {
      const words = finding.state === 'short' && finding.words === 0 ? 'empty' : finding.state;
      return fill(text.length[words], { ...LENGTH_SLOTS, words: String(finding.words) });
    }
    case 'skills':
      return finding.state === 'ok'
        ? fill(text.skills.ok, { named: list(finding.named, 'conjunction') })
        : fill(finding.othersShown ? text.skills.fewShown : text.skills.few, {
            count: String(finding.named.length),
            asked: String(finding.asked),
            others: list(finding.others, finding.othersShown ? 'conjunction' : 'disjunction'),
          });
    case 'names':
      return fill(text.names[finding.state], {
        company: names.company.trim(),
        role: names.role.trim(),
        old: names.readCompany ?? '',
      });
    case 'number':
      return text.number[finding.state];
    case 'blanks':
      return finding.state === 'ok' ? text.blanks.ok : plural(text.blanks.left, finding.count);
  }
}

/** #943: the check beside the letter: what is there, and what is worth another look. */
export function LetterCheckCard({
  id,
  findings,
  names,
}: {
  id: string;
  findings: readonly LetterFinding[];
  names: { company: string; role: string; readCompany: string | null };
}) {
  const left = findings.filter((finding) => finding.state !== 'ok').length;
  return (
    <section
      aria-labelledby={id}
      data-testid="letter-check"
      className="grid gap-3 rounded-2xl border border-line-soft bg-white p-4 sm:p-5"
    >
      <h3 id={id} className="m-0 text-base font-[680]">
        {text.title}
      </h3>
      <p
        role="status"
        className={cn(
          'm-0 rounded-xl px-3 py-2 text-sm font-semibold text-ink',
          left > 0 ? 'bg-sun-soft' : 'bg-green-wash',
        )}
      >
        {left > 0 ? plural(text.toLookAt, left) : text.nothing}
      </p>
      {/* Read when gone to, not on every key typed: the line above says when the count changes. */}
      <ul aria-live="off" className="m-0 grid list-none gap-2.5 p-0">
        {findings.map((finding) => {
          const ok = finding.state === 'ok';
          return (
            <li
              key={finding.id}
              data-finding={finding.id}
              data-state={finding.state}
              className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5 text-sm wrap-anywhere"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'grid size-5 place-items-center rounded-full text-xs font-bold text-ink',
                  ok ? 'bg-green-soft' : 'bg-sun-soft',
                )}
              >
                {ok ? '✓' : '•'}
              </span>
              <span>
                <span className="sr-only">{ok ? text.good : text.look}</span>
                {findingWords(finding, names)}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="m-0 text-xs text-muted-foreground">{text.line}</p>
    </section>
  );
}
