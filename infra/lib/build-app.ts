import { existsSync } from 'node:fs';
import {
  App,
  type AppProps,
  CliCredentialsStackSynthesizer,
  type IStackSynthesizer,
} from 'aws-cdk-lib';
import { CELLS, type CellId } from '../config/cells.js';
import { accountEnvVar, isStageName, STAGES, type StageName } from '../config/stages.js';
import {
  apiDomainName,
  signInDomainName,
  siteZoneStack,
  WEB_SITES,
  type WebSite,
} from '../config/web.js';
import { CellStack } from './cell-stack.js';
import { KeysStack } from './keys-stack.js';
import { TestUsersStack } from './test-users-stack.js';
import { WebDnsStack, webZoneIdParameter } from './web-dns-stack.js';
import { WebStack } from './web-stack.js';

export interface BuildAppOptions {
  readonly stage: StageName;
  /** Personal dev stack owner; only allowed with the dev stage. */
  readonly owner?: string;
  /** Source of account IDs and JD_ALERT_EMAIL; defaults to process.env. */
  readonly env?: Record<string, string | undefined>;
  readonly appProps?: AppProps;
  /** Existing app to add stacks to (the CLI entry point passes its own). */
  readonly app?: App;
  /**
   * Deploy with the caller's own credentials instead of CDK's bootstrap roles.
   * Used for PR stacks, whose CI role may only touch `jobdeputy-dev-pr*` stacks
   * (T11). The caller passes the CDK execution role with `cdk deploy --role-arn`.
   */
  readonly cliCredentials?: boolean;
  /**
   * The built web app, uploaded by the stage's web stack (decision 0011). Must exist when
   * given; left out (unit tests) the web stack is built without uploading anything.
   */
  readonly webContentDir?: string;
  /**
   * #111: false leaves managed login's custom domain out (`-c signInDomain=off`): a stage's first
   * deploy or a rebuild, before the site's own record exists (decision 0021). Default true.
   */
  readonly signInDomain?: boolean;
  /**
   * #31: Google on a personal stack's managed login (`-c googleSignIn=on`), for a by-hand check;
   * shared stacks take it from their site (WEB_SITES). PR stacks never have it.
   */
  readonly googleSignIn?: boolean;
  /**
   * #168: prod's API limits on a personal dev stack (`-c throttle=prod`), so a load test measures
   * the app rather than dev's 5 requests a second. Personal stacks only; never a PR or shared one.
   */
  readonly prodThrottle?: boolean;
  /**
   * #1228: a stand-in for GuardDuty (`-c malwareScan=stand-in`), for a contributor's test stack.
   * Never a shared or personal one.
   */
  readonly scanStandIn?: boolean;
  /**
   * #1228: the Region of a contributor's own account (`-c forkRegion=…`), when it isn't the cell's.
   * With a `pr<number>` owner and the scan stand-in, their test stack; without an owner, only the
   * two shared stacks it needs (the key and the test users). Nothing else can be built with it.
   */
  readonly contributorRegion?: string;
}

const OWNER_PATTERN = /^[a-z][a-z0-9-]{1,15}$/;

/** The cell the site lives beside and signs people in to (US-only launch), in its account. */
const SITE_CELL: CellId = 'iad';

/** PR stacks' owner: `pr<number>` (integration.yml). */
export const PR_OWNER = /^pr\d+$/;

export function buildApp(options: BuildAppOptions): App {
  const { stage, owner } = options;
  const env = options.env ?? process.env;

  if (options.cliCredentials && owner === undefined) {
    throw new Error('cliCredentials is only for personal or PR stacks (set an owner).');
  }
  if (options.googleSignIn && owner === undefined) {
    throw new Error(
      'googleSignIn is only for personal stacks: shared ones take it from WEB_SITES.',
    );
  }
  if (options.prodThrottle && (owner === undefined || PR_OWNER.test(owner))) {
    throw new Error('throttle=prod is only for personal stacks (set an owner; not a PR stack).');
  }
  if (options.scanStandIn && (owner === undefined || !PR_OWNER.test(owner))) {
    throw new Error('malwareScan=stand-in is only for a test stack named pr<number>.');
  }
  if (
    options.contributorRegion &&
    (stage !== 'dev' || (owner !== undefined && !options.scanStandIn))
  ) {
    throw new Error('forkRegion is only for a contributor’s own test stacks (decision 0037).');
  }
  if (owner !== undefined) {
    if (stage !== 'dev') throw new Error('Personal stacks are only allowed in the dev stage.');
    if (!OWNER_PATTERN.test(owner)) {
      throw new Error(`Invalid owner "${owner}": use lowercase letters, digits, and dashes.`);
    }
  }

  const app = options.app ?? new App(options.appProps);
  // The site's zone comes first: its cell serves managed login on an address in it (#111).
  // A contributor's account has no site.
  const site = owner || options.contributorRegion ? undefined : WEB_SITES[stage];
  const dns = site ? webDnsStack(app, stage, env, site.domain, siteZoneStack(site)) : undefined;
  const cellStacks: Partial<Record<CellId, CellStack>> = {};
  for (const cell of STAGES[stage].cells) {
    const account = env[accountEnvVar(stage, cell)];
    const id = owner ? `jobdeputy-${stage}-${owner}-${cell}` : `jobdeputy-${stage}-${cell}`;
    const region = options.contributorRegion ?? CELLS[cell].region;
    const stackEnv = { region, ...(account ? { account } : {}) };
    // T08b2: the cell's KMS key, in its own stack. Personal and PR stacks use the shared one.
    const keys = owner
      ? undefined
      : new KeysStack(app, `jobdeputy-${stage}-${cell}-keys`, {
          stage,
          cell,
          env: stackEnv,
          crossRegionReferences: false,
        });
    // #232: the shared pool PR stacks sign their tests in to (decision 0026). Dev only.
    const testUsers =
      owner || stage !== 'dev'
        ? undefined
        : new TestUsersStack(app, `jobdeputy-${stage}-${cell}-test-users`, {
            cell,
            env: stackEnv,
            crossRegionReferences: false,
          });
    // Their test stack is built on its own, with its owner.
    if (options.contributorRegion && !owner) continue;
    const cellStack = new CellStack(app, id, {
      stage,
      cell,
      ...(owner ? { owner } : {}),
      // #232 (decision 0026): PR stacks sign their tests in to the shared test pool.
      ...(owner && PR_OWNER.test(owner) ? { sharedTestPool: true } : {}),
      ...(options.prodThrottle ? { prodThrottle: true } : {}),
      ...(options.scanStandIn ? { scanStandIn: true } : {}),
      alertEmails: parseAlertEmails(env.JD_ALERT_EMAIL),
      ...(cell === SITE_CELL &&
      (owner ? options.googleSignIn === true : site?.googleSignIn === true)
        ? { googleSignIn: true }
        : {}),
      // The site's cell answers CORS for the site's origin, and serves managed login at
      // auth.<site> (shared stacks only).
      ...(site && dns && cell === SITE_CELL
        ? {
            siteOrigin: `https://${site.domain}`,
            // #359: the API at api.<site>, in the site's zone.
            apiDomain: {
              name: apiDomainName(site),
              zoneName: site.domain,
              zoneIdParameter: webZoneIdParameter(site.domain),
              ...(site.glamaClaim ? { glamaClaim: site.glamaClaim } : {}),
            },
            ...(site.signInDomain && options.signInDomain !== false
              ? {
                  signInDomain: {
                    name: signInDomainName(site),
                    zoneName: site.domain,
                    zoneIdParameter: webZoneIdParameter(site.domain),
                  },
                }
              : {}),
          }
        : {}),
      env: stackEnv,
      // Decision 0004: never share values across Regions.
      crossRegionReferences: false,
      ...(options.cliCredentials ? { synthesizer: cliSynthesizer() } : {}),
    });
    // The cell reads the key's ARN from SSM at deploy time, so the key must exist first.
    if (keys) cellStack.addDependency(keys);
    // #303: the reaper reads the test pool's ID from SSM at deploy time.
    if (testUsers) cellStack.addDependency(testUsers);
    // …and the site's zone, whose ID it reads from SSM for auth.<site> (#111).
    if (dns && cell === SITE_CELL) cellStack.addDependency(dns);
    cellStacks[cell] = cellStack;
  }
  if (site && dns) {
    addWebStack(app, stage, env, site, dns, options.webContentDir, cellStacks[SITE_CELL]);
  }
  return app;
}

/** Decision 0011: the site's Route 53 zone, in the site cell's account and Region. */
function webDnsStack(
  app: App,
  stage: StageName,
  env: Record<string, string | undefined>,
  domain: string,
  suffix: string,
): WebDnsStack {
  return new WebDnsStack(app, `jobdeputy-${stage}-${suffix}`, {
    domain,
    env: siteStackEnv(stage, env),
  });
}

function siteStackEnv(stage: StageName, env: Record<string, string | undefined>) {
  const account = env[accountEnvVar(stage, SITE_CELL)];
  return { region: CELLS[SITE_CELL].region, ...(account ? { account } : {}) };
}

/**
 * Decision 0011: the stage's web app, served by CloudFront from the US cell's account
 * (CloudFront's certificate must be in us-east-1). Shared stacks only: personal and PR
 * stacks have no web app.
 */
function addWebStack(
  app: App,
  stage: StageName,
  env: Record<string, string | undefined>,
  site: WebSite,
  dns: WebDnsStack,
  contentDir: string | undefined,
  siteCell: CellStack | undefined,
): void {
  if (contentDir !== undefined && !existsSync(contentDir)) {
    throw new Error(
      `The web app is not built (${contentDir} is missing): run pnpm --filter @jobdeputy/web build.`,
    );
  }
  if (!siteCell) {
    throw new Error(`The ${stage} site signs people in to the ${SITE_CELL} cell, which it lacks.`);
  }
  // Decision 0032: addresses that redirect to the site, each in the site's zone or its own.
  const redirects = (site.redirectFrom ?? []).map((r) => ({
    domain: r.domain,
    zone: r.zoneStack ? webDnsStack(app, stage, env, r.domain, r.zoneStack).zone : dns.zone,
    // The records in prod's first zone (app.jobdeputy.com, stack web-dns) keep the ids they had
    // when it was the site's own (SiteA, SiteAaaa): a new id would add a second record of the same
    // name before the old one is removed, which Route 53 refuses.
    ...(r.zoneStack === 'web-dns' ? { recordId: 'Site' } : {}),
  }));
  new WebStack(app, `jobdeputy-${stage}-web`, {
    domain: site.domain,
    zone: dns.zone,
    ...(siteZoneStack(site) !== 'web-dns' ? { recordId: 'Apex' } : {}),
    ...(redirects.length > 0 ? { redirects } : {}),
    env: siteStackEnv(stage, env),
    ...(contentDir !== undefined ? { contentDir } : {}),
    searchable: site.searchable ?? false,
    signIn: siteCell,
  });
}

// Cast: the class's optional getters do not satisfy exactOptionalPropertyTypes.
function cliSynthesizer(): IStackSynthesizer {
  return new CliCredentialsStackSynthesizer() as unknown as IStackSynthesizer;
}

/** `-c signInDomain=on|off` (#111); left out, on. Anything else is refused, never guessed. */
export function signInDomainFromContext(value: unknown): boolean {
  if (value === undefined || value === 'on') return true;
  if (value === 'off') return false;
  throw new Error(`Unknown signInDomain "${String(value)}". Use on or off.`);
}

/** #168: `-c throttle=prod` (personal stacks only); the stage's own limits when not given. */
export function prodThrottleFromContext(value: unknown): boolean {
  if (value === undefined || value === 'stage') return false;
  if (value === 'prod') return true;
  throw new Error(`Unknown throttle "${String(value)}". Use prod or stage.`);
}

/** #1228: `-c malwareScan=stand-in` (test stacks only); GuardDuty when not given. */
export function scanStandInFromContext(value: unknown): boolean {
  if (value === undefined || value === 'guardduty') return false;
  if (value === 'stand-in') return true;
  throw new Error(`Unknown malwareScan "${String(value)}". Use guardduty or stand-in.`);
}

/** #31: `-c googleSignIn=on` (personal stacks only); off when not given. */
export function googleSignInFromContext(value: unknown): boolean {
  if (value === undefined || value === 'off') return false;
  if (value === 'on') return true;
  throw new Error(`Unknown googleSignIn "${String(value)}". Use on or off.`);
}

export function stageFromContext(value: unknown): StageName {
  const stage = value ?? 'dev';
  if (!isStageName(stage)) throw new Error(`Unknown stage "${String(stage)}". Use dev or prod.`);
  return stage;
}

const EMAIL_PATTERN = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
/** At most this many alarm recipients per cell (each must confirm by email). */
export const MAX_ALERT_EMAILS = 5;

/** Parses JD_ALERT_EMAIL: one address, or several separated by commas. */
export function parseAlertEmails(value: string | undefined): string[] {
  const emails = (value ?? '')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  const invalid = emails.filter((e) => !EMAIL_PATTERN.test(e));
  if (invalid.length > 0)
    throw new Error(`JD_ALERT_EMAIL has ${invalid.length} invalid address(es).`);
  if (emails.length > MAX_ALERT_EMAILS) {
    throw new Error(`JD_ALERT_EMAIL allows at most ${MAX_ALERT_EMAILS} addresses.`);
  }
  return [...new Set(emails)];
}
