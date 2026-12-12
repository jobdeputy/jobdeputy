/**
 * #376: what a field pack gives the classifier (docs/flows/catalog.md, "Three ways to
 * extend"). A pack is data: its job families, its own title rules and names, the occupation
 * codes that are its own, the source hints it understands and its sector's level words. The
 * packs themselves come with their own tasks (the IT pack is #377).
 */
import type { JobField, JobLevel } from '@jobdeputy/shared';

export type PackField = Exclude<JobField, 'unclassified'>;

/**
 * One of the pack's own title rules (step 2). A rule matches a title that has `phrase` as
 * words next to each other, or every word of `all`, and no word of `none`. Written as an
 * employer would write them ("machine learning", "DevOps"): the classifier reads them as it
 * reads titles.
 */
export interface TitleRule {
  family: string;
  phrase?: string;
  all?: readonly string[];
  none?: readonly string[];
  /** The occupation the rule stands for, when it has one. */
  onet?: string;
  isco?: string;
}

/** A name the tables lack or get wrong, with what it is. */
export interface TitleAlias {
  family: string;
  onet?: string;
  isco?: string;
}

/** A level word of the sector: "SDE-2" is mid, "Member of Technical Staff" is no level. */
export interface PackLevel {
  phrase: string;
  /** The level it means; none, when the phrase only looks like a level. */
  level?: JobLevel;
  /** Kept as the job's grade, as the title wrote it. */
  grade?: boolean;
}

export interface FieldPack {
  id: PackField;
  families: readonly string[];
  /** Step 2: the first rule that matches decides. */
  rules: readonly TitleRule[];
  /** Step 3: titles looked up before the tables, by their exact words. */
  aliases?: Readonly<Record<string, TitleAlias>>;
  /** Spellings of the field, as the words they stand for: `swe` is "software engineer". */
  spellings?: Readonly<Record<string, string>>;
  /** The occupation codes that are the pack's, each with its family. */
  occupations: {
    onet?: Readonly<Record<string, string>>;
    isco?: Readonly<Record<string, string>>;
  };
  /**
   * Words that make a title another field's, whichever step would give it to the pack: a
   * rule, a name or a code of the tables, when the part of the title the answer is read from
   * has the word; a hint, when the title's first part has it. "IT Auditor" is an auditor though the tables
   * hold it under a computing code; "Software Engineer, Marketing Platform" is still an
   * engineer. One word each.
   */
  never?: readonly string[];
  /**
   * Of `never`, the words that name a team rather than a role (#515). A rule refuses them in
   * the part it reads and in every part before it, but not behind it: "Data Engineer - Talent
   * Acquisition" is a data engineer, "Talent Acquisition - Data Engineer" is not read as one.
   * Every other word a rule refuses (`none`) counts wherever the title has it. Only a rule:
   * the tables and the pack's names still ask only the part they read, as `never` has it.
   * And only a part as cleaned: where two parts are read as one ("Security - Analyst"), a
   * team's word anywhere in the title refuses.
   */
  teams?: readonly string[];
  /**
   * The names of a role that builds (#515). Behind the part a rule reads, a team's word
   * refuses it too unless the role read (that part's last word) is one of these, and the
   * later part names no role of its own: "Product Manager,
   * Marketing", "Data Analyst - Marketing" and "Data Engineer - Recruiting Coordinator" are
   * the team's own jobs; "Data Engineer - Talent Acquisition Operations" is a data engineer.
   */
  builders?: readonly string[];
  /** Step 5: what a source's department or job family says ("Engineering", "IT"). */
  hints?: readonly { phrase: string; family: string }[];
  levels?: readonly PackLevel[];
}

/** A pack that names a family it does not have is a mistake found at start, not per job. */
export function checkPack(pack: FieldPack): void {
  const families = new Set(pack.families);
  // #382: a field and a family are folders of the snapshots (`publish.ts`); a job whose
  // family is no folder name would be published nowhere. `none` is the family of a job
  // that has none.
  for (const name of [pack.id, ...pack.families]) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name) || name === 'none') {
      throw new Error(`The ${pack.id} pack has a name that is no folder name: ${name}`);
    }
  }
  const named = [
    ...pack.rules.map((rule) => rule.family),
    ...Object.values(pack.aliases ?? {}).map((alias) => alias.family),
    ...Object.values(pack.occupations.onet ?? {}),
    ...Object.values(pack.occupations.isco ?? {}),
    ...(pack.hints ?? []).map((hint) => hint.family),
  ];
  for (const family of named) {
    if (!families.has(family)) {
      throw new Error(`The ${pack.id} pack names a family it does not have: ${family}`);
    }
  }
  for (const rule of pack.rules) {
    if (rule.phrase === undefined && (rule.all === undefined || rule.all.length === 0)) {
      throw new Error(`A rule of the ${pack.id} pack for ${rule.family} matches nothing`);
    }
  }
}
