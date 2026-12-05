/**
 * What runs on dev and prod now: the newest `released-<stage>` artifact among our own release
 * runs on main (as scripts/last-good-release.sh picks it). Deploy dev, Release prod and Rollback
 * each upload one after a good deploy.
 */
import { type Release, type Run, releasedSha } from './model.js';

export interface Artifact {
  expired: boolean;
  created_at: string;
  workflow_run: {
    id: number;
    head_branch: string;
    head_sha: string;
    repository_id: number;
    head_repository_id: number;
  };
}

export interface KnownRun {
  run: Run;
  workflow: string;
}

export function liveRelease(
  artifacts: Artifact[],
  known: Map<number, KnownRun>,
  devRuns: Run[],
): Release | undefined {
  const newest = artifacts
    .filter((a) => !a.expired && a.workflow_run.head_branch === 'main')
    .filter((a) => a.workflow_run.head_repository_id === a.workflow_run.repository_id)
    .filter((a) => known.has(a.workflow_run.id))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (!newest) return undefined;
  const { run, workflow } = known.get(newest.workflow_run.id) as KnownRun;
  // A rollback's commit is main's tip, not the build it redeployed: say "see the run".
  const sha =
    workflow === 'Deploy dev'
      ? run.head_sha
      : workflow === 'Release prod'
        ? releasedSha(run, devRuns)
        : undefined;
  return {
    runUrl: run.html_url,
    runNumber: run.run_number,
    workflow,
    ...(sha ? { sha } : {}),
    at: newest.created_at,
  };
}
