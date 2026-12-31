import type { AtsReport } from '@/lib/ats-check.ts';
import { waysOf } from '@/lib/ats-keywords.ts';
import {
  type Fix,
  type FormatRow,
  type FormatState,
  lineMarks,
  pageScore,
  type Section,
  type SectionState,
  sectionsOf,
} from '@/lib/ats-view.ts';

/**
 * #1290: what the deputy's desk shows of a check: his findings, each with the résumé's line it is
 * about, and the score the person's plan would give. Worked out from the check by fixed rules.
 */
type WritingId = AtsReport['writing'][number]['id'];
export type Finding =
  | { kind: 'fix'; id: string; fix: Exclude<Fix, { kind: 'keyword' }>; line: number | null }
  | { kind: 'oddDate'; id: string; example: string; line: number }
  | { kind: 'dates'; id: string; example: string; line: number | null }
  | { kind: 'writing'; id: string; check: WritingId; example: string; line: number | null };

/** The line an example comes from: a wrapped one is found by how it starts. */
function lineOf(lines: readonly string[], example: string): number | null {
  const start = example.slice(0, 28).toLowerCase();
  const at = lines.findIndex((line) => line.toLowerCase().includes(start));
  return at < 0 ? null : at;
}

/** What to fix, the scored ones first, then jobs without dates and the first line of each slip. */
export function findingsOf(report: AtsReport, fixes: readonly Fix[], text: string): Finding[] {
  const lines = text.split('\n');
  const marks = lineMarks(text);
  const markedAs = (fix: Fix) =>
    fix.kind === 'unusual'
      ? marks.findIndex(
          (m) => m.mark === 'heading' && sectionsOf(m.line)[fix.section] === 'unusual',
        )
      : -1;
  const odd = marks.findIndex((m) => m.mark === 'date');
  const onLines: Finding[] = [
    ...fixes.flatMap((fix): Finding[] =>
      fix.kind === 'keyword'
        ? []
        : [
            {
              kind: 'fix',
              id: `fix-${JSON.stringify(fix)}`,
              fix,
              line: markedAs(fix) < 0 ? null : markedAs(fix),
            },
          ],
    ),
    ...(odd < 0
      ? []
      : [
          {
            kind: 'oddDate' as const,
            id: 'odd-date',
            example: marks[odd]?.line.trim() ?? '',
            line: odd,
          },
        ]),
    ...report.roles.undated.map(
      (example): Finding => ({
        kind: 'dates',
        id: `dates-${example}`,
        example,
        line: lineOf(lines, example),
      }),
    ),
    ...report.writing.flatMap((check): Finding[] => {
      const example = check.examples[0];
      if (check.ok || !example) return [];
      return [
        {
          kind: 'writing',
          id: `writing-${check.id}`,
          check: check.id,
          example,
          line: lineOf(lines, example),
        },
      ];
    }),
  ];
  // The ones about the whole file first, then down the page, so their numbers run in order.
  return onLines.sort((a, b) => (a.line ?? -1) - (b.line ?? -1));
}

/** The score once the plan is done: every layout and section fix, and the keywords they have. */
export function planScore(
  report: AtsReport,
  formatting: Record<FormatRow, FormatState>,
  sections: Record<Section, SectionState>,
  have: ReadonlySet<string>,
): number {
  const fixed = Object.fromEntries(
    Object.entries(formatting).map(([row, state]) => [row, state === false ? true : state]),
  ) as Record<FormatRow, FormatState>;
  const whole = Object.fromEntries(
    Object.entries(sections).map(([s, state]) => [s, s === 'summary' ? state : 'found']),
  ) as Record<Section, SectionState>;
  const added = report.missing.filter((k) => have.has(k.term));
  return pageScore(
    {
      ...report,
      matched: [...report.matched, ...added],
      missing: report.missing.filter((k) => !have.has(k.term)),
    },
    fixed,
    whole,
  );
}

const escaped = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A line cut where the job's keywords are, so they can be marked on the résumé. */
export function markKeywords(
  line: string,
  terms: readonly string[],
): { text: string; hit: boolean; at: number }[] {
  const ways = terms.flatMap(waysOf).sort((a, b) => b.length - a.length);
  if (ways.length === 0) return [{ text: line, hit: false, at: 0 }];
  const any = new RegExp(
    `(?<![\\p{L}\\p{N}])(${ways.map(escaped).join('|')})(?![\\p{L}\\p{N}+#])`,
    'giu',
  );
  let at = 0;
  return line.split(any).flatMap((text, i) => {
    const part = { text, hit: i % 2 === 1, at };
    at += text.length;
    return text ? [part] : [];
  });
}
