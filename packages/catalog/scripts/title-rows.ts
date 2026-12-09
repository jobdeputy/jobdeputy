/**
 * #376: what each of the three title lists gives the classifier's table: a code, a kind and a
 * title per line. The reading of each publisher's file, apart from `import-titles.ts` (which
 * reads and writes the files) so it can be tested.
 */
export type Row = [code: string, kind: string, title: string];

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A list's file in the repo: one line a title, without repeats, in one fixed order. */
export function titleLines(rows: readonly Row[]): string[] {
  const lines = [
    ...new Set(rows.map(([code, kind, title]) => `${code}\t${kind}\t${oneLine(title)}`)),
  ];
  return lines.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** RFC 4180: quoted fields may hold commas, quotes (doubled) and line breaks. */
export function csv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i] as string;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** The named columns of a CSV file with a header line, row by row. */
export function columns<const N extends readonly string[]>(text: string, ...names: N) {
  const [header, ...rows] = csv(text);
  const at = names.map((name) => {
    const i = (header ?? []).indexOf(name);
    if (i < 0) throw new Error(`The file has no column ${name}`);
    return i;
  });
  return rows
    .filter((row) => row.length > 1)
    .map((row) => at.map((i) => (row[i] ?? '').trim()) as { [K in keyof N]: string });
}

/**
 * O*NET, from the text of its three CSV files: `o` an occupation's own title, `r` a title
 * people reported (the sample O*NET publishes), `a1` to `a9` another job title with the number
 * of O*NET's sources that have it. A title with a short form ("Chief Executive Officer (CEO)")
 * also gives its short form.
 */
export function onetRows(titles: string, occupations: string, reported: string): Row[] {
  const rows: Row[] = [];
  for (const row of columns(occupations, 'O*NET-SOC Code', 'Title')) {
    rows.push([row[0], 'o', row[1]]);
  }
  for (const row of columns(reported, 'O*NET-SOC Code', 'Reported Job Title')) {
    rows.push([row[0], 'r', row[1]]);
  }
  const named = columns(titles, 'O*NET-SOC Code', 'Job Title', 'Short Title', 'Source(s)');
  for (const [code, title, short, sources] of named) {
    const kind = `a${Math.min(9, Math.max(1, sources.split(',').filter(Boolean).length))}`;
    rows.push([code, kind, title]);
    if (short !== '' && short !== 'n/a') rows.push([code, kind, short]);
  }
  return rows;
}

/**
 * The UK coding index: the ISCO-08 code of each entry, with the title in natural word order.
 * `d` the index's default entry for the title, `p` an entry with no qualifying term, `q` one
 * that holds only for an industry or with an additional term.
 */
export function ukSocRows(index: string): Row[] {
  const entries = columns(
    index,
    'D',
    'ADD',
    'IND',
    'ISCO-08 code based on SOC2020',
    'INDEXOCC_-_natural_word_order',
  );
  const rows: Row[] = [];
  for (const [flag, add, ind, code, title] of entries) {
    if (!/^\d{4}$/.test(code) || title === '') continue;
    const kind = flag !== '' ? 'd' : add !== '' || ind !== '' ? 'q' : 'p';
    rows.push([code, kind, title]);
  }
  return rows;
}

export interface EscoOccupation {
  uri: string;
  code?: string | null;
  pref?: string | null;
  alt?: string[];
}

/**
 * ESCO: the ISCO-08 unit group of each occupation (the first four digits of its code), with
 * `p` its preferred label and `a` an alternative one. The ISCO groups themselves are left out.
 */
export function escoRows(occupations: readonly EscoOccupation[]): Row[] {
  const rows: Row[] = [];
  for (const o of occupations) {
    const code = /^(\d{4})\./.exec(o.code ?? '')?.[1];
    if (!o.uri.includes('/esco/occupation/') || code === undefined) continue;
    if (o.pref) rows.push([code, 'p', o.pref]);
    for (const label of o.alt ?? []) rows.push([code, 'a', label]);
  }
  return rows;
}
