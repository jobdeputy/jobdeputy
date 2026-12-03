/**
 * #250: runs the smoke checks against JD_SITE_URL (for example https://dev.jobdeputy.com), prints
 * one line per check, and exits non-zero if any fail.
 */
import { runSmokeChecks, siteOrigin } from './checks.js';

/** Exit code for a missing or unusable JD_SITE_URL: no check ran (1 means a check failed). */
const USAGE = 2;

const siteUrl = process.env.JD_SITE_URL;
if (!siteUrl) {
  console.error('JD_SITE_URL must be set, for example https://dev.jobdeputy.com');
  process.exit(USAGE);
}
try {
  siteOrigin(siteUrl);
} catch {
  console.error(
    `JD_SITE_URL must be an https:// address, for example https://dev.jobdeputy.com; got "${siteUrl}"`,
  );
  process.exit(USAGE);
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
