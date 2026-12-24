import type { CellId } from './cells.js';

export type StageName = 'dev' | 'prod';

export interface StageConfig {
  readonly name: StageName;
  /** Every cell the code builds for the stage (the cell code stays, decision 0017). */
  readonly cells: readonly CellId[];
  /**
   * #305: the cells that have an account and are deployed. The stage scripts
   * (infra/bootstrap/06, 07) set up only these. Decision 0017: one prod Region, us-east-1, for
   * every country; bom and lhr are built in code but never created.
   */
  readonly accounts: readonly CellId[];
  /**
   * #857 (decision 0036): whether the stage has the in-app chat. Off, none of its resources exist
   * and the web app's config has no `chat`. Prod's goes on with slice 3's privacy and Help wording.
   */
  readonly chat: boolean;
}

/** Dev runs only in the US; prod's code has three cells, and only the US one exists (0017). */
export const STAGES: Record<StageName, StageConfig> = {
  dev: { name: 'dev', cells: ['iad'], accounts: ['iad'], chat: true },
  prod: { name: 'prod', cells: ['iad', 'bom', 'lhr'], accounts: ['iad'], chat: false },
};

export function isStageName(value: unknown): value is StageName {
  return value === 'dev' || value === 'prod';
}

/**
 * Account IDs are never committed (the repo is public). They come from
 * environment variables such as JD_ACCOUNT_DEV_IAD.
 */
export function accountEnvVar(stage: StageName, cell: CellId): string {
  return `JD_ACCOUNT_${stage.toUpperCase()}_${cell.toUpperCase()}`;
}
