/**
 * #250: runs the smoke checks against JD_SITE_URL (for example https://dev.jobdeputy.com), prints
 * one line per check, and exits non-zero if any fail.
 */
import { runSmokeChecks } from './checks.js';

const siteUrl = process.env.JD_SITE_URL;
if (!siteUrl) {
  console.error('JD_SITE_URL must be set, for example https://dev.jobdeputy.com');
  process.exit(2);
}

const results = await runSmokeChecks(siteUrl);
for (const { name, ok, skipped, detail } of results) {
  console.log(`${skipped ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(
  failed > 0
    ? `${failed} of ${results.length} smoke checks failed against ${siteUrl}`
    : `All smoke checks passed against ${siteUrl}`,
);
process.exitCode = failed > 0 ? 1 : 0;
