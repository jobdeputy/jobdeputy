import type { BoardRef, SourceAdapter } from './adapter.js';
import { isNeverRead } from './never-read.js';
import { adapterForUrl } from './registry.js';
import { oneLine } from './text.js';

/**
 * #387 (docs/runbooks/catalog.md, "A stage's boards"): the board addresses of an open list,
 * read as candidates for the catalog. The list is untrusted input: only a row whose address one
 * of our adapters reads as a whole board (not one posting) becomes a candidate, and nothing but
 * its address and a bounded name is kept. Never anything else the list's project publishes
 * (0034: addresses only, never its job data).
 */

/** A board the list names, as the catalog would hold it. */
export interface BoardCandidate {
  boardKey: string;
  adapter: SourceAdapter['id'];
  ref: BoardRef;
  /** The host its requests go to: its lane. */
  lane: string;
  /** As the list writes it, on one line and bounded. */
  name?: string;
}

/** Why a row is not a candidate. */
export type ListDrop =
  /** No column we read, or an address that is not a URL, or not HTTPS. */
  | 'bad_row'
  /** None of our adapters reads it. */
  | 'not_a_board'
  /** It names one posting, not a board. */
  | 'posting'
  /** A host we never read. */
  | 'never_read'
  /** A board an earlier row (of this list or another) already named. */
  | 'duplicate';

export interface ListReading {
  candidates: BoardCandidate[];
  dropped: Record<ListDrop, number>;
}

/** The longest name kept (the board's `name`, shown and used as its employer's name). */
export const BOARD_NAME_CHARS = 200;
/** Rows read from one list at most: the largest file today has about 7,400. */
export const MAX_LIST_ROWS = 200_000;

/** RFC 4180 fields: quoted with `"`, a quote inside doubled. Rows end at a newline outside quotes. */
export function parseCsv(text: string, maxRows = MAX_LIST_ROWS): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    field = '';
    // A blank line is no row.
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  if ((field !== '' || row.length > 0) && rows.length < maxRows) endRow();
  return rows;
}

const noDrops = (): Record<ListDrop, number> => ({
  bad_row: 0,
  not_a_board: 0,
  posting: 0,
  never_read: 0,
  duplicate: 0,
});

/**
 * The candidates of one or more lists (`name,slug,url`, the list's own columns; any order, more
 * columns ignored), in the order they are listed. `seen` carries the boards of earlier lists, so
 * a board named twice is one candidate.
 */
export function readBoardList(
  csv: string,
  seen: Set<string> = new Set(),
): ListReading & { seen: Set<string> } {
  const dropped = noDrops();
  const candidates: BoardCandidate[] = [];
  const [header, ...rows] = parseCsv(csv.replace(/^﻿/, ''));
  const columns = (header ?? []).map((name) => name.trim().toLowerCase());
  const urlAt = columns.indexOf('url');
  const nameAt = columns.indexOf('name');
  if (urlAt < 0) {
    dropped.bad_row = rows.length;
    return { candidates, dropped, seen };
  }
  for (const row of rows) {
    const found = candidateOf(row[urlAt], nameAt >= 0 ? row[nameAt] : undefined);
    if (typeof found === 'string') {
      dropped[found] += 1;
      continue;
    }
    if (seen.has(found.boardKey)) {
      dropped.duplicate += 1;
      continue;
    }
    seen.add(found.boardKey);
    candidates.push(found);
  }
  return { candidates, dropped, seen };
}

/** One row's board, or why it is none. */
export function candidateOf(
  address: string | undefined,
  name: string | undefined,
): BoardCandidate | ListDrop {
  let url: URL;
  try {
    url = new URL((address ?? '').trim());
  } catch {
    return 'bad_row';
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return 'bad_row';
  if (isNeverRead(url.hostname.toLowerCase())) return 'never_read';
  const found = adapterForUrl(url);
  if (found === undefined) return 'not_a_board';
  const { adapter, ref } = found;
  if (ref.job !== undefined) return 'posting';
  let boardKey: string;
  let lane: string;
  try {
    boardKey = adapter.boardKey(ref);
    lane = adapter.host(ref);
  } catch {
    return 'not_a_board';
  }
  // The board's requests go to its lane; a host we never read is refused there too.
  if (isNeverRead(lane)) return 'never_read';
  const shown = oneLine(name?.replace(/\p{Cc}/gu, ' '), BOARD_NAME_CHARS);
  return { boardKey, adapter: adapter.id, ref, lane, ...(shown ? { name: shown } : {}) };
}
