// #172: a posting cut to a budget with what it asks for first. Most postings open with the
// company's story, so their requirements start past the first 1,500 characters (446 of 448 in
// the dev catalog, 2026-11-29; median ~2,900). The fit was scored without them.

/** One part of a posting: a heading line and the lines under it (the start has no heading). */
interface Section {
  heading?: string | undefined;
  body: string;
}

/** What the job asks for, sent first. */
const MUST =
  /require|qualification|minimum|basic|must[- ]?have|what you(?:['’]ll| will)? ?(?:need|bring|have)|should have|who you are|about you|you have|looking for/i;
/** A wish, whatever else the heading says: "Preferred qualifications" is not a requirement. */
const WISH = /prefer|bonus|nice[- ]to[- ]have|\bplus\b/i;
/** What it would like, or uses, sent next ("Technologies we use", "What we value"). */
const NICE = /technolog|skills|what we value|experience/i;
/** The same for every job at a company, or not about the work: sent last. */
const BOILERPLATE =
  /^(?:salary|base salary|compensation|pay\b|benefits|perks|life at\b|why join|why work|about us|about the company|our (?:mission|principles|values|culture)|equal (?:employment )?opportunit|eeo|diversity|accommodation|privacy|(?:how )?to apply|application deadline|offer deadline)/i;

const BULLET = /^(?:[-•*–·▪◦]\s|\d+[.)]\s)/;

/** A line that reads as a heading: short, a few words, not a bullet or a sentence. */
function isHeading(line: string): boolean {
  const text = plain(line);
  return (
    text.length >= 3 &&
    text.length <= 60 &&
    text.split(/\s+/).length <= 8 &&
    !BULLET.test(line.trim()) &&
    /^\p{L}/u.test(text) &&
    !/[.,;!?]$/.test(text)
  );
}

/** A heading without Markdown marks or a closing colon ("**Requirements:**" → "Requirements"). */
function plain(line: string): string {
  return line
    .trim()
    .replace(/^#+\s*|^\*+|\*+$/g, '')
    .replace(/[:：]\s*$/, '')
    .trim();
}

function sections(text: string): Section[] {
  const out: (Section & { lines: string[] })[] = [{ body: '', lines: [] }];
  for (const line of text.split('\n')) {
    if (isHeading(line)) out.push({ heading: plain(line), body: '', lines: [] });
    else out[out.length - 1]?.lines.push(line);
  }
  const kept = out
    .map(({ heading, lines }) => ({ heading, body: lines.join('\n').trim() }))
    .filter((s) => s.heading !== undefined || s.body !== '');
  // A heading with nothing under it heads the next one ("Skills & Qualifications", "Minimum").
  for (let i = kept.length - 2; i >= 0; i--) {
    const parent = kept[i] as Section;
    const child = kept[i + 1] as Section;
    if (parent.heading !== undefined && parent.body === '' && child.heading !== undefined) {
      child.heading = `${parent.heading}: ${child.heading}`;
      kept.splice(i, 1);
    }
  }
  return kept;
}

/** 0: what the job asks for, 1: what it would like, 2: the rest, 3: boilerplate. */
function rank({ heading }: Section): number {
  if (heading === undefined) return 2;
  if (BOILERPLATE.test(heading)) return 3;
  if (WISH.test(heading)) return 1;
  if (MUST.test(heading)) return 0;
  return NICE.test(heading) ? 1 : 2;
}

/**
 * The posting's text in at most `budget` characters: its requirements first, then what it would
 * like, then the rest in the posting's order, and the company's boilerplate (benefits, salary,
 * how to apply) last. Nothing is reworded. A posting with no headings is cut at its start, as
 * before.
 */
export function postingExcerpt(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const ordered = sections(text)
    .map((section, at) => ({ section, at, rank: rank(section) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map(({ section: { heading, body } }) =>
      [heading, body.replace(/\n{3,}/g, '\n\n')].filter((part) => part).join('\n'),
    );
  return ordered.join('\n\n').slice(0, budget);
}
