/**
 * Region cells (decision 0004). Each cell is a self-contained deployment;
 * user data never leaves its cell's Region.
 */
export const CELLS = {
  iad: { region: 'us-east-1', label: 'United States' },
  bom: { region: 'ap-south-1', label: 'India' },
  lhr: { region: 'eu-west-2', label: 'United Kingdom' },
} as const;

export type CellId = keyof typeof CELLS;

/**
 * #1228 (decision 0037): AWS locks an account from its newer sign-up to one Region, chosen by
 * country, so a contributor's own account may have none of the cells' Regions. Only the stacks
 * named here may be deployed elsewhere, and only through `contributorRegion` (build-app.ts). They
 * hold test data only: no cell of JobDeputy's ever runs outside its Region.
 */
export const CONTRIBUTOR_STACK =
  /^jobdeputy-(fork-ci|dev-pr\d+-iad|dev-iad-keys|dev-iad-test-users)$/;

const REGION_NAME = /^[a-z]{2}-[a-z]+-\d$/;

/** `-c forkRegion=<Region>`; undefined when not given. Anything else is refused, never guessed. */
export function contributorRegionFromContext(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string' && REGION_NAME.test(value)) return value;
  throw new Error(`Not an AWS Region: "${String(value)}".`);
}

export const ALL_REGIONS: readonly string[] = Object.values(CELLS).map((c) => c.region);
