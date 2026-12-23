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
  const right = query.replace(/\p{L}{5,}/gu, (word) => {
    const low = word.toLowerCase();
    if (OTHER_WORDS.has(low)) return word;
    if (JOB_WORDS.includes(low) || JOB_WORDS.includes(low.replace(/s$/, ''))) return word;
    return (
      JOB_WORDS.find((known) => isOneOff(low, known)) ??
      JOB_WORDS.map((known) => `${known}s`).find((known) => isOneOff(low, known)) ??
      word
    );
  });
  return right === query ? undefined : right;
}
