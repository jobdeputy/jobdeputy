/**
 * #379: the hand-labelled set (`data/labelled/`) and how the IT pack is measured on it.
 * Shared by the gate (`classify-gate.test.ts`) and the full report
 * (`pnpm --filter @jobdeputy/catalog measure:labelled`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Classification } from '../src/classify/classify.js';
import { IT_FAMILIES, type ItFamily } from '../src/classify/packs/it.js';

export const COUNTRIES = ['US', 'GB', 'IN', 'unknown'] as const;
export type SetCountry = (typeof COUNTRIES)[number];
export const SOURCES = ['greenhouse', 'lever', 'ashby', 'workable'] as const;
export type SetSource = (typeof SOURCES)[number];
export type Label = 'it' | 'not' | 'unsure';

export interface LabelledRow {
  id: string;
  country: SetCountry;
  source: SetSource;
  title: string;
  label: Label;
  family?: ItFamily;
}

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'labelled');

function tsv(name: string): string[][] {
  const [head, ...lines] = readFileSync(join(DIR, name), 'utf8').split('\n');
  if (head === undefined) throw new Error(`${name} is empty`);
  const width = head.split('\t').length;
  return lines
    .filter((line) => line !== '')
    .map((line, i) => {
      const cells = line.split('\t');
      if (cells.length !== width) throw new Error(`${name}, line ${i + 2}: ${cells.length} cells`);
      return cells;
    });
}

/** The set, every row checked: a row that does not fit throws, so the gate cannot pass on a broken file. */
export function loadLabelledSet(): LabelledRow[] {
  const labels = new Map<string, { label: Label; family?: ItFamily }>();
  for (const [id, label, family] of tsv('labels.tsv')) {
    if (id === undefined || labels.has(id)) throw new Error(`labels.tsv: ${id} twice`);
    if (label !== 'it' && label !== 'not' && label !== 'unsure') {
      throw new Error(`labels.tsv: ${id} has the label "${label}"`);
    }
    if (label === 'it') {
      if (!IT_FAMILIES.includes(family as ItFamily)) {
        throw new Error(`labels.tsv: ${id} has the family "${family}"`);
      }
      labels.set(id, { label, family: family as ItFamily });
    } else {
      if (family !== '') throw new Error(`labels.tsv: ${id} is ${label} with a family`);
      labels.set(id, { label });
    }
  }
  const rows = tsv('titles.tsv').map(([id = '', country, source, title = '']) => {
    if (!COUNTRIES.includes(country as SetCountry)) throw new Error(`${id}: country ${country}`);
    if (!SOURCES.includes(source as SetSource)) throw new Error(`${id}: source ${source}`);
    if (title.trim() === '') throw new Error(`${id}: no title`);
    const label = labels.get(id);
    if (!label) throw new Error(`${id} has no label`);
    labels.delete(id);
    return { id, country: country as SetCountry, source: source as SetSource, title, ...label };
  });
  if (labels.size > 0) throw new Error(`labels for no title: ${[...labels.keys()].join(', ')}`);
  return rows;
}

/** A share with its count and a 95% Wilson interval (sound for small counts and for 0% or 100%). */
export interface Share {
  hits: number;
  of: number;
  value: number;
  low: number;
  high: number;
}

export function share(hits: number, of: number): Share {
  if (of === 0) return { hits, of, value: Number.NaN, low: Number.NaN, high: Number.NaN };
  const z = 1.959964;
  const p = hits / of;
  const centre = (p + (z * z) / (2 * of)) / (1 + (z * z) / of);
  const half = (z * Math.sqrt((p * (1 - p)) / of + (z * z) / (4 * of * of))) / (1 + (z * z) / of);
  return { hits, of, value: p, low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export interface Scored extends LabelledRow {
  got: Pick<Classification, 'field' | 'family'>;
}

export interface Measure {
  /** Of the rows labelled `it` or `not` that the pack calls IT, the share labelled IT. */
  precision: Share;
  /** Of the rows labelled `it`, the share the pack calls IT. */
  recall: Share;
  /** Of the rows both call IT, the share in the same family. */
  sameFamily: Share;
  /**
   * Of the rows labelled `not`, the share the pack calls IT. Unlike precision it does not
   * depend on how much of the set is IT (28.5% here, far less in a real feed).
   */
  notCalledIt: Share;
}

/** The precision `recall` and `notCalledIt` rates give when a share `itShare` of jobs is IT. */
export function precisionAt(itShare: number, recall: number, notCalledIt: number): number {
  const found = recall * itShare;
  return found / (found + notCalledIt * (1 - itShare));
}

export function measure(rows: readonly Scored[]): Measure {
  const sure = rows.filter((row) => row.label !== 'unsure');
  const calledIt = sure.filter((row) => row.got.field === 'it');
  const truePositive = calledIt.filter((row) => row.label === 'it');
  const labelledIt = sure.filter((row) => row.label === 'it');
  const labelledNot = sure.filter((row) => row.label === 'not');
  return {
    notCalledIt: share(
      labelledNot.filter((row) => row.got.field === 'it').length,
      labelledNot.length,
    ),
    precision: share(truePositive.length, calledIt.length),
    recall: share(truePositive.length, labelledIt.length),
    sameFamily: share(
      truePositive.filter((row) => row.got.family === row.family).length,
      truePositive.length,
    ),
  };
}
