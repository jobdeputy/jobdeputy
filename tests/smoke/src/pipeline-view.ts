/**
 * The release pipeline at a glance (#169, decision 0030): one row per commit on main, one cell
 * per stage from merge to prod, like a CodePipeline view. Pure: GitHub's runs and jobs in,
 * Markdown out. `pipeline-view-run.ts` reads them and writes the body of the pinned "Release
 * pipeline" issue (`.github/workflows/pipeline-view.yml`). The diagrams are in `pipeline-diagram.ts`.
 */
import {
  type Cell,
  fromConclusion,
  type PipelineInput,
  type Release,
  type Row,
  type Run,
  rows,
  STAGES,
  type State,
  splitTitle,
} from '@jobdeputy/pipeline-model';
import { focusCommit, liveDiagram, pipelineDiagram } from './pipeline-diagram.js';

// The model moved to packages/pipeline-model, shared with the live site; re-exported for callers.
export * from '@jobdeputy/pipeline-model';

export const ICON: Record<State, string> = {
  ok: '✅',
  running: '🟡',
  waiting: '⏳ waiting for you',
  fail: '❌',
  cancelled: '⏹',
  skip: '⏭',
  none: '⬜',
};

/** Markdown-safe text: no table breaks, links or mentions from a commit message. */
export function mdText(text: string, max = 90): string {
  const clean = text
    .replace(/[\\|[\]<>*_`~]/g, (c) => `\\${c}`)
    .replace(/@/g, '@​')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

function cellText(cell: Cell): string {
  const icon = ICON[cell.state];
  return cell.url ? `[${icon}](${cell.url})` : icon;
}

function releaseLine(stage: string, r: Release | undefined, repo: string): string {
  if (!r) return `- **${stage}:** no good build yet`;
  const commit = r.sha
    ? `[\`${r.sha.slice(0, 7)}\`](https://github.com/${repo}/commit/${r.sha})`
    : 'see the run';
  return `- **${stage}:** ${commit}, from [${r.workflow} #${r.runNumber}](${r.runUrl}) (${r.at.slice(0, 16).replace('T', ' ')} UTC)`;
}

function rollbackLine(run: Run): string {
  const job = run.jobs[0];
  const stage = job?.name.match(/Roll back (\S+)/)?.[1] ?? 'a stage';
  const state = ICON[fromConclusion(run.status, run.conclusion)];
  return `- ${state} [Rollback #${run.run_number}](${run.html_url}): ${mdText(stage)}, ${run.created_at.slice(0, 16).replace('T', ' ')} UTC`;
}

/** The live page (tools/pipeline-site on GitHub Pages). */
export const SITE_URL = 'https://jobdeputy.github.io/jobdeputy/';

export const MARKER = '<!-- release-pipeline: written by .github/workflows/pipeline-view.yml -->';
export const BODY_LIMIT = 65_536;
/** Older commits with no run, listed under the table at most. */
const FOLDED_MAX = 20;

/** Whether any run reached this commit (rows without one fold away under the table). */
function reached(row: Row): boolean {
  return row.cells.some((c) => c.state !== 'none');
}

function tableRow(row: Row, repo: string): string {
  const pr = row.pr ? ` [#${row.pr}](https://github.com/${repo}/pull/${row.pr})` : '';
  const back = row.rolledBack ? ` [↩](${row.rolledBack})` : '';
  return `| [\`${row.sha.slice(0, 7)}\`](${row.url}) | ${mdText(row.title, 60)}${pr} | ${row.cells
    .map(cellText)
    .join(' | ')}${back} |`;
}

export function render(input: PipelineInput): string {
  const flow = pipelineDiagram(input);
  const focus = focusCommit(input);
  const head = [
    MARKER,
    '## Release pipeline',
    '',
    `Every merge to main is built once, deployed to dev and tested, soaked, checked against dev's alarms, then the same build goes to prod (no approval since #405, unless releases are held or the last one failed in prod), watched for 60 minutes and rolled back on failure ([0030](https://github.com/${input.repo}/blob/main/docs/decisions/0030-release-path-dev-soak-prod.md)). A workflow rewrites this issue after every run; don't edit it by hand.`,
    '',
    `**▶ [Watch it live](${SITE_URL})**: the same pipeline, updating as it runs.`,
    '',
    ...(flow && focus
      ? [
          `### Newest change: \`${focus.commit.sha.slice(0, 7)}\` ${mdText(splitTitle(focus.commit.message).title, 60)}`,
          '',
          '```mermaid',
          flow.mermaid,
          '```',
          '',
          ...(flow.links.length
            ? [`**Open:** ${flow.links.map((l) => `[${l.name}](${l.url})`).join(' · ')}`, '']
            : []),
        ]
      : ['_No runs yet._', '']),
    "### What's live",
    '',
    '```mermaid',
    liveDiagram(input),
    '```',
    '',
    releaseLine('Dev', input.current.dev, input.repo),
    input.prodSetUp === false && !input.current.prod
      ? '- **Prod:** not set up yet'
      : releaseLine('Prod', input.current.prod, input.repo),
    '',
    '### Recent changes',
    '',
    `**Legend:** ✅ passed · 🟡 running · ⏳ waiting for your approval · ❌ failed · ⏹ cancelled · ⏭ skipped · ⬜ not reached · ↩ prod rolled back. Each mark links to its job.`,
    '',
    `| Commit | Change | ${STAGES.join(' | ')} |`,
    `|---|---|${STAGES.map(() => ':-:').join('|')}|`,
  ];
  const all = rows(input);
  const lines = all.filter(reached).map((row) => tableRow(row, input.repo));
  const quiet = all.filter((row) => !reached(row));
  const tail = [
    ...(quiet.length
      ? [
          '',
          `<details><summary>${quiet.length} older commit${quiet.length === 1 ? '' : 's'} with no run of their own (deployed together with a later one)</summary>`,
          '',
          ...quiet.slice(0, FOLDED_MAX).map((row) => {
            const pr = row.pr
              ? ` [#${row.pr}](https://github.com/${input.repo}/pull/${row.pr})`
              : '';
            return `- [\`${row.sha.slice(0, 7)}\`](${row.url}) ${mdText(row.title, 60)}${pr}`;
          }),
          '',
          '</details>',
        ]
      : []),
    '',
    '### Recent rollbacks',
    ...(input.rollbacks.length ? input.rollbacks.slice(0, 5).map(rollbackLine) : ['- none']),
    '',
    `_Updated ${input.now.slice(0, 16).replace('T', ' ')} UTC._`,
  ];
  // Never past GitHub's limit: keep the newest rows that fit (one pass), then cut as a last resort.
  let size = [...head, ...tail].join('\n').length;
  const kept: string[] = [];
  for (const line of lines) {
    if (kept.length > 0 && size + line.length + 1 > BODY_LIMIT) break;
    kept.push(line);
    size += line.length + 1;
  }
  const body = [...head, ...kept, ...tail].join('\n');
  return body.length > BODY_LIMIT ? body.slice(0, BODY_LIMIT) : body;
}
