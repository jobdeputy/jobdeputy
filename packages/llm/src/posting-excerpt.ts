// #172: a posting cut to a budget with what it asks for first. Most postings open with the
// company's story, so their requirements start past the first 1,500 characters (446 of 448 in
// the dev catalog, 2026-11-29; median ~2,900). The fit was scored without them.

/** One part of a posting: a heading line and the lines under it (the start has no heading). */
interface Section {
  heading?: string | undefined;
  body: string;
  rank: number;
}

/** Benefits and the company's story: the same for every job there, so sent last. */
const BOILERPLATE =
  /^(?:salary|base salary|compensation|pay\b|benefits|perks|total rewards|what we offer|what you(?:['’]ll| will) (?:get|have|gain)|life at\b|why join|why work|about us|about the company|our (?:mission|principles|values|culture)|equal (?:employment )?opportunit|eeo|diversity|accommodation|privacy|(?:how )?to apply|application deadline|offer deadline)/i;
/** A wish, whatever else the heading says: "Preferred qualifications" is not a requirement. */
const WISH = /prefer|desired|bonus|nice[- ]to[- ]have|\bplus\b/i;
/** What the job asks for, sent first. */
const MUST =
  /require|qualification|minimum|basic|must[- ]?have|what you(?:['’]ll| will)? ?(?:need|bring)|what you have|^you have|should have|who you are|who are you|about you|looking for/i;
/** What it uses or values, sent after the requirements ("Technologies we use"). */
const NICE =
  /^(?:(?:key |core |technical )?skills\b(?! you)|(?:relevant )?experience\b(?! at)|technolog|tech stack|our stack|what we value)/i;

/** 0: what the job asks for, 1: what it would like, 2: the rest, 3: boilerplate. */
function rank(heading: string | undefined): number {
  if (heading === undefined) return 2;
  if (BOILERPLATE.test(heading)) return 3;
  if (WISH.test(heading)) return 1;
  if (MUST.test(heading)) return 0;
  return NICE.test(heading) ? 1 : 2;
}

const BULLET = /^(?:[-•*–·▪◦]\s|\d+[.)]\s)/;

/** A heading without Markdown marks, symbols, or a closing colon ("### **Requirements:**"). */
function plain(line: string): string {
  return line
    .trim()
    .replace(/^#+\s*/, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/[:：]\s*$/, '')
    .replace(/\*+$/, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim();
}

/** A line that reads as a heading: short, a few words, not a bullet or a sentence. */
function isHeading(line: string): boolean {
  const text = plain(line);
  return (
    text.length >= 3 &&
    text.length <= 60 &&
    text.split(/\s+/).length <= 8 &&
    !BULLET.test(line.trim()) &&
    /^\p{L}/u.test(text) &&
    !/[.,;!]$/.test(text)
  );
}

/** "Requirements: 5+ years of Go." → a heading and its body, when the heading is a known one. */
function inlineHeading(line: string): { heading: string; body: string } | undefined {
  const found = /^([^:：]{3,40})[:：]\s+(\S.*)$/.exec(line.trim());
  if (!found) return undefined;
  const heading = plain(found[1] as string);
  return rank(heading) < 2 ? { heading, body: found[2] as string } : undefined;
}

function sections(text: string): Section[] {
  const out: { heading?: string; lines: string[] }[] = [{ lines: [] }];
  let previous = '';
  for (const line of text.split('\n')) {
    // A heading starts a paragraph (after a blank line or a finished sentence) or is marked in
    // Markdown, so a list without bullets ("Experience with Go" under "Requirements") stays one
    // section. In the dev catalog, 1,475 of 1,484 headings follow a blank line.
    const opens =
      previous.trim() === '' || /[.!?:：]$/.test(previous.trim()) || /^\s*(?:#+\s|\*\*)/.test(line);
    const inline = opens ? inlineHeading(line) : undefined;
    if (inline) out.push({ heading: inline.heading, lines: [inline.body] });
    else if (opens && isHeading(line)) out.push({ heading: plain(line), lines: [] });
    else out.at(-1)?.lines.push(line);
    previous = line;
  }
  const kept = out
    .map(({ heading, lines }) => ({ heading, body: lines.join('\n').trim(), rank: rank(heading) }))
    .filter((s) => s.heading !== undefined || s.body !== '');
  // A heading with nothing under it heads the next one ("Skills & Qualifications", "Minimum").
  // The more telling of the two ranks it: "Requirements" lifts "Minimum", but "About us" under
  // a job's title is still the company's story.
  for (let i = kept.length - 2; i >= 0; i--) {
    const parent = kept[i] as Section;
    const child = kept[i + 1] as Section;
    if (parent.heading !== undefined && parent.body === '' && child.heading !== undefined) {
      child.heading = `${parent.heading}: ${child.heading}`;
      if (child.rank === 2) child.rank = parent.rank;
      kept.splice(i, 1);
    }
  }
  return kept;
}

/** `text` cut to `budget` UTF-16 units, never through the middle of a character. */
function cut(text: string, budget: number): string {
  const end = /[\uD800-\uDBFF]/.test(text.charAt(budget - 1)) ? budget - 1 : budget;
  return text.slice(0, end);
}

/**
 * The posting's text in at most `budget` characters: its requirements first, then what it would
 * like, then the rest in the posting's order, and the company's boilerplate (benefits, salary,
 * how to apply) last. Nothing is reworded. A posting that fits is sent as it is; one with no
 * headings is cut at its start.
 */
export function postingExcerpt(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const ordered = sections(text)
    .map((section, at) => ({ section, at }))
    .sort((a, b) => a.section.rank - b.section.rank || a.at - b.at)
    .map(({ section: { heading, body } }) =>
      [heading, body.replace(/\n{3,}/g, '\n\n')].filter((part) => part).join('\n'),
    );
  return cut(ordered.join('\n\n'), budget);
}
