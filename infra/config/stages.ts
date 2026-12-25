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
  /**
   * #157: whether the MCP server offers `get_interview_packet` (a practice interview). Off, the
   * tool is not listed, a call to it is refused and the instructions don't name it. Prod's goes on
   * once the maintainer has approved the tool's words.
   */
  readonly interviewPacket: boolean;
  /**
   * #1021: whether a person can keep a private note on each application (the web app only). Off,
   * the web app shows nothing of it and the API refuses one. Prod's goes on once the maintainer has
   * approved the privacy policy's sentence.
   */
  readonly applicationNotes: boolean;
  /**
   * #1037: whether a person can put a job aside, "Not for me" (the web app only). Off, the web app
   * shows nothing of it and the API refuses it; a job put aside before stays so. Prod's goes on once
   * the maintainer has approved the privacy policy's lines.
   */
  readonly putAside: boolean;
}

/** Dev runs only in the US; prod's code has three cells, and only the US one exists (0017). */
export const STAGES: Record<StageName, StageConfig> = {
  dev: {
    name: 'dev',
    cells: ['iad'],
    accounts: ['iad'],
    chat: true,
    interviewPacket: true,
    applicationNotes: true,
    putAside: true,
  },
  prod: {
    name: 'prod',
    cells: ['iad', 'bom', 'lhr'],
    accounts: ['iad'],
    chat: false,
    interviewPacket: false,
    applicationNotes: false,
    putAside: false,
  },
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
