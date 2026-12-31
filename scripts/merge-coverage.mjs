// One Cobertura report from every workspace's coverage (CI's Build and test job). Each workspace's
// tests write their own `coverage/coverage-final.json`; this adds them together. It is all that nyc
// was here for, and nyc brought in old releases of glob and minimatch, with advisories that no
// release of nyc fixes. These three libraries are the ones nyc itself merged and reported with.
//
//   node scripts/merge-coverage.mjs <report directory>
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import coverage from 'istanbul-lib-coverage';
import report from 'istanbul-lib-report';
import reports from 'istanbul-reports';

const SKIPPED = new Set(['node_modules', '.git', 'dist', 'cdk.out']);

/** Every `coverage/coverage-final.json` under a folder, not looking in installed packages. */
export function coverageFiles(root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (!entry.isDirectory() || SKIPPED.has(entry.name)) return [];
    const folder = join(root, entry.name);
    if (entry.name !== 'coverage') return coverageFiles(folder);
    return readdirSync(folder).includes('coverage-final.json')
      ? [join(folder, 'coverage-final.json')]
      : [];
  });
}

/** Code that is measured: not data, types or tests (nyc's own defaults, so the numbers go on). */
export function isMeasured(file) {
  const path = file.replaceAll('\\', '/');
  if (!/\.(?:[cm]?js|tsx?|jsx)$/.test(path) || path.endsWith('.d.ts')) return false;
  return !/^(?:packages\/[^/]+\/)?tests?\/|(?:^|\/)__tests__\/|[.-]test\.[a-z]+$/.test(path);
}

/** Writes `cobertura-coverage.xml`; a run with no coverage at all is an error, not an empty report. */
export function mergeCoverage(root, dir) {
  const files = coverageFiles(root);
  if (files.length === 0) throw new Error(`No coverage-final.json under ${root}`);
  const map = coverage.createCoverageMap({});
  for (const file of files) map.merge(JSON.parse(readFileSync(file, 'utf8')));
  map.filter((file) => isMeasured(relative(root, file)));
  reports
    .create('cobertura', { projectRoot: root })
    .execute(report.createContext({ dir, coverageMap: map }));
  return files.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: node scripts/merge-coverage.mjs <report directory>');
  const root = process.cwd();
  console.log(`Merged ${mergeCoverage(root, resolve(root, dir))} coverage reports`);
}
