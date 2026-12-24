/**
 * #399 (docs/runbooks/catalog.md, "Sponsor records (#399)"): builds the sponsor sources from the
 * public files the maintainer downloaded, and with `--write` stores them in the stack's documents
 * bucket (`catalog/sponsors/<source>.json.gz`), where the visit worker loads them. Maintainers
 * only, with their own role:
 *
 *   AWS_PROFILE=jobdeputy-dev-iad pnpm --filter @jobdeputy/worker catalog-sponsors \
 *     --stack jobdeputy-dev-iad --uscis ~/sponsors/h1b_datahubexport-2025.csv \
 *     [--uscis-earlier ~/sponsors/h1b_datahubexport-2024.csv]... \
 *     --uk ~/sponsors/register.csv [--as-of 2026-12-13] [--write [--write-prod]] \
 *     [--coverage checks.jsonl]
 *
 * It reads the files (never runs them) and prints each source's count. Without `--write` it
 * touches no AWS. `--coverage` reads an import's results file (no AWS) and prints how many passed
 * boards each source matches. Stored jobs take a new file at their next change, or at once by a
 * `catalog-reclassify` run.
 */
import { readFile } from 'node:fs/promises';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { S3Client } from '@aws-sdk/client-s3';
import { CatalogSponsorFiles, SponsorFileError, sponsorFileKey } from '@jobdeputy/db';
import { parseResults } from '../src/catalog-import.js';
import {
  buildSponsorMaps,
  describeMap,
  formatCoverage,
  olderThanStored,
  parseSponsorsArgs,
  SponsorsRefused,
  sponsorCoverage,
  tooFewPetitions,
} from '../src/catalog-sponsors-script.js';

/** The stack's documents bucket, from its output (`DocumentsBucketName`). */
async function documentsBucket(stack: string): Promise<string> {
  const { Stacks } = await new CloudFormationClient({}).send(
    new DescribeStacksCommand({ StackName: stack }),
  );
  const name = Stacks?.[0]?.Outputs?.find(
    (output) => output.OutputKey === 'DocumentsBucketName',
  )?.OutputValue;
  if (!name) throw new SponsorsRefused(`${stack} has no DocumentsBucketName output`);
  return name;
}

async function main() {
  const args = parseSponsorsArgs(process.argv.slice(2), new Date());
  // Some exports are UTF-16 (a byte order mark FF FE): read as such, else as UTF-8.
  const read = async (path: string | undefined) => {
    if (path === undefined) return undefined;
    const bytes = await readFile(path);
    return bytes[0] === 0xff && bytes[1] === 0xfe
      ? bytes.subarray(2).toString('utf16le')
      : bytes.toString('utf8');
  };
  const [uscis, uk, uscisEarlier] = await Promise.all([
    read(args.uscis),
    read(args.uk),
    Promise.all((args.uscisEarlier ?? []).map(async (path) => (await read(path)) as string)),
  ]);
  const maps = buildSponsorMaps(
    {
      ...(uscis !== undefined ? { uscis, uscisEarlier } : {}),
      ...(uk !== undefined ? { uk } : {}),
    },
    args.asOf,
  );
  for (const map of [maps.us, maps.gb]) if (map) console.log(describeMap(map));
  const tooFew = maps.us && tooFewPetitions(maps.us);
  if (tooFew && args.write && !args.partial) throw new SponsorsRefused(tooFew);
  if (tooFew) console.log(tooFew);

  if (args.coverage !== undefined) {
    const records = parseResults(await readFile(args.coverage, 'utf8'));
    for (const line of formatCoverage(sponsorCoverage(records, maps))) console.log(line);
  }

  if (!args.write) {
    console.log('A dry run: nothing written (add --write to store the files).');
    return;
  }
  process.env.AWS_REGION ??= 'us-east-1';
  const bucket = await documentsBucket(args.stack);
  const files = new CatalogSponsorFiles(new S3Client({}), bucket);
  const written = [maps.us, maps.gb].filter((map) => map !== undefined);
  for (const map of written) {
    // A stored file that is no map is replaced; any other failure stops the write.
    const stored = await files.read(map.source).catch((error: unknown) => {
      if (error instanceof SponsorFileError) return undefined;
      throw error;
    });
    const refused = olderThanStored(stored, map);
    if (refused) throw new SponsorsRefused(refused);
  }
  for (const map of written) {
    await files.save(map.source, map);
    console.log(`Wrote s3://${bucket}/${sponsorFileKey(map.source)}`);
  }
  console.log(
    `Visits load them within the hour. Stored jobs take them by a reclassify run (--again: the classifier version is the same): pnpm --filter @jobdeputy/worker catalog-reclassify --stack ${args.stack} --version <n> --again --write`,
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof SponsorsRefused ? error.message : error);
  process.exit(1);
});
