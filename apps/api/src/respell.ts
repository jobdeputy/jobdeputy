/** #902: the words most job titles are made of. Each is long enough that one letter off is a slip. */
const JOB_WORDS =
  'software engineer engineering developer development analyst analytics scientist science manager management designer architect administrator technician specialist consultant director support systems security network database product program project business machine learning frontend backend fullstack senior junior associate principal intern internship python javascript typescript kubernetes cloud platform infrastructure reliability quality assurance research technical operations information technology mobile android embedded hardware firmware robotics'.split(
    ' ',
  );

/** Words of their own, one letter from one of those. */
const OTHER_WORDS = new Set(
  'analysis analyses sensor sensors managed backed directory leaning robotic system operation associated businesses'.split(
    ' ',
  ),
);

/** #1054: misspellings more than a letter off, by name: "administration" is two from "administrator". */
const SLIPS = new Map([
  ['softwer', 'software'],
  ['sofwer', 'software'],
  ['phyton', 'python'],
  ['phython', 'python'],
  ['stak', 'stack'],
  ['engeneer', 'engineer'],
  ['engenier', 'engineer'],
  ['ingeneer', 'engineer'],
  ['develeper', 'developer'],
  ['devlopper', 'developer'],
  ['anylist', 'analyst'],
]);

/** Job words short enough to be part of another word, beside the longer ones when written as one. */
const SHORT_WORDS = 'web data full stack front back end java react node test help desk'.split(' ');

/** "Frontend" is "front" and "end" too: each more doubles the ways to take a word apart. */
const LONGEST_APART = 40;

/** "softwareengineer" as "software engineer": words written as one, each of them a job word. */
function apart(word: string): string | undefined {
  for (const known of [...JOB_WORDS, ...SHORT_WORDS]) {
    if (!word.startsWith(known)) continue;
    const left = word.slice(known.length);
    if (JOB_WORDS.includes(left) || JOB_WORDS.includes(left.replace(/s$/, '')))
      return `${known} ${left}`;
    const others = left && apart(left);
    if (others) return `${known} ${others}`;
  }
  return undefined;
}

/** Whether one letter added, left out, changed or swapped with the next makes `a` into `b`. */
function isOneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const [restA, restB] = [a.slice(at), b.slice(at)];
  return (
    restA.slice(1) === restB ||
    restA === restB.slice(1) ||
    restA.slice(1) === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2))
  );
}

/**
 * #902: the search with its misspelled job words put right: "sofware enginer" is "software engineer".
 * Undefined when there are none. For a search that found nothing: a word it doesn't know may also be
 * an employer's name.
 */
export function respelled(query: string): string | undefined {
  const right = query.replace(/(?<!\p{L})\p{L}{4,}/gu, (word) => {
    const low = word.toLowerCase();
    const slip = SLIPS.get(low) ?? SLIPS.get(low.replace(/s$/, ''));
    if (slip) return SLIPS.has(low) ? slip : `${slip}s`;
    if (low.length < 5) return word;
    if (OTHER_WORDS.has(low)) return word;
    if (JOB_WORDS.includes(low) || JOB_WORDS.includes(low.replace(/s$/, ''))) return word;
    return (
      JOB_WORDS.find((known) => isOneOff(low, known)) ??
      JOB_WORDS.map((known) => `${known}s`).find((known) => isOneOff(low, known)) ??
      (low.length <= LONGEST_APART ? apart(low) : undefined) ??
      word
    );
  });
  return right === query ? undefined : right;
}

/**
 * #1033: the places where most of the jobs are, as they are written. Not those one letter from a
 * common word: "Leeds" and "leads", "Reading".
 */
const PLACES =
  'San Francisco|San Jose|San Diego|Los Angeles|Sacramento|Seattle|Bellevue|Redmond|Portland|Denver|Boulder|Phoenix|Las Vegas|Salt Lake City|Austin|Dallas|Houston|San Antonio|Chicago|Detroit|Minneapolis|Milwaukee|Indianapolis|Columbus|Cincinnati|Cleveland|Pittsburgh|Philadelphia|New York|Brooklyn|Boston|Baltimore|Washington|Arlington|Charlotte|Raleigh|Nashville|Atlanta|Orlando|Tampa|Miami|California|Texas|Florida|Virginia|Massachusetts|Pennsylvania|Illinois|Colorado|Arizona|Georgia|Michigan|Minnesota|Tennessee|Connecticut|Maryland|New Jersey|North Carolina|Bangalore|Bengaluru|Hyderabad|Chennai|Mumbai|Kolkata|Ahmedabad|Gurgaon|Gurugram|Noida|Delhi|Coimbatore|London|Manchester|Birmingham|Edinburgh|Glasgow|Bristol|Cambridge|Liverpool|Sheffield|Newcastle'
    .split('|')
    // The longest first: "New York" before "York".
    .sort((a, b) => b.length - a.length);

/** Those places as they are typed: in as many words, or as one ("sanfrancisco"). */
const WRITTEN = PLACES.flatMap((place) => {
  const known = place.toLowerCase();
  const asIs = { place, known, long: known.split(' ').length };
  return asIs.long === 1 ? [asIs] : [asIs, { place, known: known.replaceAll(' ', ''), long: 1 }];
});

/** Places, names and words of their own, a letter or two from one of those. */
const OTHER_NAMES = new Set(
  'bolton|cortland|columbia|abington|georgian|georgina|virginian|virginias|texan|texts|taxes|bristow|delphi|cartridge|new yorker|new work|new world|plattsburgh|minneola|warrington|wallington|suffield|orland|orland park|parkland|brookline|milwaukie|loudon|loudoun|coronado|lyndon|settler|sacrament|bounder|boulter|maitland|dalles|houlton|phenix|chisago|belleview|new port|new dorp|new core|santiago|biltmore'.split(
    '|',
  ),
);

/** How many letters to add, leave out, change or swap to make `a` into `b`. */
function slips(a: string, b: string): number {
  const differ =
    a.length === b.length ? [...a].flatMap((_, at) => (a[at] === b[at] ? [] : [at])) : [];
  const [one = 0, two = 0] = differ;
  // Two letters in each other's place: "Chigaco".
  if (differ.length === 2 && a[one] === b[two] && a[two] === b[one]) return 1;
  let row = Array.from({ length: b.length + 1 }, (_, at) => at);
  for (const [i, letter] of [...a].entries()) {
    const next = [i + 1];
    for (let j = 1; j <= b.length; j += 1)
      next.push(
        Math.min(
          (row[j] ?? 0) + 1,
          (next[j - 1] ?? 0) + 1,
          (row[j - 1] ?? 0) + (letter === b[j - 1] ? 0 : 1),
        ),
      );
    row = next;
  }
  return row[b.length] ?? 0;
}

/** The longest line read for places: each is compared with every few of its words. */
const MOST_WORDS = 16;

/**
 * #1033: the search with its misspelled places put right: "java in san fransisco" is "java in San
 * Francisco". Undefined when there are none. For a search that found nothing, and words no place was read
 * in: a small town is not to become the city its name is like.
 */
export function placesRespelled(query: string): string | undefined {
  // "Seatle/Austin" is two places.
  const words = query.replaceAll('/', ' / ').split(/\s+/).filter(Boolean);
  if (words.length > MOST_WORDS) return undefined;
  let isChanged = false;
  for (const { place, known, long } of WRITTEN) {
    for (let at = 0; at + long <= words.length; at += 1) {
      const text = words.slice(at, at + long).join(' ');
      // The letters alone: "(Seatle)", "Seatle, WA".
      const from = text.search(/\p{L}/u);
      const typed = (/\p{L}[\p{L} ]*/u.exec(text)?.[0] ?? '').trimEnd();
      const end = text.slice(from + typed.length);
      const said = typed.toLowerCase();
      if (said.length < 5 || /\p{L}/u.test(end) || said[0] !== known[0] || OTHER_NAMES.has(said))
        continue;
      if (said.split(' ').some((word) => JOB_WORDS.includes(word) || OTHER_WORDS.has(word)))
        continue;
      const count = slips(said, known);
      // Of the typed words too: "Poland" is two from "Portland", "virgin" from "Virginia".
      // "Sanfrancisco" is right but for the space.
      if (
        said === place.toLowerCase() ||
        count > (Math.min(said.length, known.length) >= 8 ? 2 : 1)
      )
        continue;
      words.splice(at, long, ...`${text.slice(0, from)}${place}${end}`.split(' '));
      isChanged = true;
    }
  }
  return isChanged ? words.join(' ').replaceAll(' / ', '/') : undefined;
}
