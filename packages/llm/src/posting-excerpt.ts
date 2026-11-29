// #172: a posting cut to a budget with what it asks for first. Most postings open with the
// company's story, so their requirements start past the first 1,500 characters (446 of 448 in
// the dev catalog, 2026-11-29; median ~2,900). The fit was scored without them.

/** One part of a posting: a heading line and the lines under it (the start has no heading). */
interface Section {
  heading?: string | undefined;
  body: string;
  rank: number;
}

/**
 * Pay and benefits, wherever the heading says so ("Minimum salary", "Our benefits"), unless it
 * leads with what the job asks for ("Requirements & compensation").
 */
const PAY = /salary|compensation|benefit|\bpay\b|\bperks?\b|total rewards|401k|paid time off/i;
const LEADS_WITH_NEEDS = /^(?:\w+ )?(?:requirements|qualifications)\b/i;
/** The company's story and the posting's small print: the same for every job there. */
const BOILERPLATE =
  /^(?:what we offer|what you(?:['’]ll| will) (?:get|have|gain)|life at\b|why join|why work|about us\b|about (?:the|our) company|about (?!you\b|your\b|the\b|this\b|our\b|a\b|an\b)|our (?:mission|principles|values|culture)|equal (?:employment )?opportunit|eeo|diversity|accommodation|privacy|(?:how )?to apply|application deadline|offer deadline)/i;
/** A wish: "Preferred qualifications" is not a requirement, "Required and preferred" is. */
const WISH = /prefer|desired|bonus|nice[- ]to[- ]have|\bplus\b/i;
/** What the job asks for, sent first. */
const MUST =
  /require|qualification|minimum|basic|must[- ]?have|what you(?:['’]ll| will)? ?(?:need|bring)|what you have|^you have|should have|who you are|who are you|about you\b|looking for/i;
/** What it uses or values, sent after the requirements ("Technologies we use"). */
const NICE =
  /^(?:(?:key |core |technical )?skills\b(?! you)|(?:relevant )?experience\b(?! at)|technolog|tech stack|our stack|what we value)/i;

/** 0: what the job asks for, 1: what it would like, 2: the rest, 3: boilerplate. */
function rank(heading: string | undefined): number {
  if (heading === undefined) return 2;
  if ((PAY.test(heading) && !LEADS_WITH_NEEDS.test(heading)) || BOILERPLATE.test(heading)) return 3;
  if (WISH.test(heading)) return /require|minimum|basic|must/i.test(heading) ? 0 : 1;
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

/**
 * "Requirements: 5+ years of Go." → a heading and its body, when the heading says what the job
 * asks for or would like. Never a bullet ("- Bonus: 10% annual target" is pay, not a wish).
 */
function inlineHeading(line: string): { heading: string; body: string } | undefined {
  if (BULLET.test(line.trim())) return undefined;
  const found = /^([^:：]{3,40})[:：]\s+(\S.*)$/.exec(line.trim());
  if (!found) return undefined;
  const heading = plain(found[1] as string);
  const at = rank(heading);
  const wanted = at === 0 || (at === 1 && !/bonus/i.test(heading));
  return wanted ? { heading, body: found[2] as string } : undefined;
}

/**
 * A heading that says what the job asks for or would like, by name ("Requirements",
 * "Preferred"), not a list item that happens to start like one ("Experience with Go").
 */
function asks(heading: string): boolean {
  const at = rank(heading);
  return (at === 0 || at === 1) && !NICE.test(heading) && !/bonus/i.test(heading);
}

const COMPANY = /^(?:about (?!you\b|your\b|the (?:role|team|job|position)\b)|life at\b|why join)/i;

/** The first line's rank: the rest, or boilerplate when it is about the company. */
function titleRank(heading: string | undefined): number {
  return heading !== undefined && COMPANY.test(heading) ? 3 : 2;
}

function sections(text: string): Section[] {
  const out: { heading?: string; lines: string[]; inline?: boolean }[] = [{ lines: [] }];
  let previous = '';
  for (const line of text.split('\n')) {
    // A heading starts a paragraph: after a blank line or a long finished paragraph, or marked
    // in Markdown. So a list without bullets ("Experience with Go" under "Requirements:") stays
    // one section. In the dev catalog, 1,475 of 1,484 headings follow a blank line, and the
    // rest a paragraph.
    // A known heading right after a bullet opens too: a list ended there ("- Build APIs.",
    // then "Requirements").
    const opens =
      previous.trim() === '' ||
      (/[.!?]$/.test(previous.trim()) && previous.trim().length > 80) ||
      /^\s*(?:#+\s|\*\*)/.test(line) ||
      (BULLET.test(previous.trim()) && isHeading(line) && asks(plain(line)));
    const inline = opens ? inlineHeading(line) : undefined;
    if (inline) out.push({ heading: inline.heading, lines: [inline.body], inline: true });
    else if (opens && isHeading(line)) out.push({ heading: plain(line), lines: [] });
    else out.at(-1)?.lines.push(line);
    previous = line;
  }
  const untitled = out[0]?.lines.join('').trim() === '';
  const kept = out
    .map(({ heading, lines, inline }, at) => ({
      heading,
      body: lines.join('\n').trim(),
      // A posting's first line is its job's title ("Requirements Engineer", "Benefits Analyst"),
      // not a section, unless it is the company's ("About Example Co").
      rank: at === 1 && untitled && !inline ? titleRank(heading) : rank(heading),
    }))
    .filter((s) => s.heading !== undefined || s.body !== '');
  // A list with blank lines between unbulleted items ("Requirements", "Strong Go", "Kafka")
  // reads as headings with nothing under them: they are the first one's body.
  for (let i = 1; i < kept.length; i++) {
    const list = kept[i - 1] as Section & { folded?: boolean };
    const item = kept[i] as Section;
    const fold = list.body === '' || list.folded === true;
    if (list.heading !== undefined && fold && item.heading !== undefined && item.body === '') {
      list.body = list.body === '' ? item.heading : `${list.body}\n${item.heading}`;
      list.folded = true;
      kept.splice(i, 1);
      i -= 1;
    }
  }
  // A heading with nothing under it heads the next one ("Skills & Qualifications", "Minimum").
  // The higher rank wins ("Requirements" lifts "Experience"), but boilerplate stays last
  // ("About us" under a job's title is still the company's story).
  for (let i = kept.length - 2; i >= 0; i--) {
    const parent = kept[i] as Section;
    const child = kept[i + 1] as Section;
    if (parent.heading !== undefined && parent.body === '' && child.heading !== undefined) {
      child.heading = `${parent.heading}: ${child.heading}`;
      if (child.rank !== 3) {
        child.rank = child.rank === 2 ? parent.rank : Math.min(child.rank, parent.rank);
      }
      kept.splice(i, 1);
    }
  }
  // A heading left with nothing under it (the posting's last line) says nothing about the job.
  for (const section of kept) if (section.body === '') section.rank = Math.max(2, section.rank);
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
 * how to apply) last. The text is not reworded; only headings are tidied (Markdown marks and
 * closing colons dropped, an empty heading joined to the next as "Parent: Child"). A posting
 * that fits is sent as it is; one with no headings is cut at its start.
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
