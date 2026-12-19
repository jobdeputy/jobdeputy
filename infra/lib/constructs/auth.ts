import { createHash } from 'node:crypto';
import {
  MONITOR_EMAIL,
  MONITOR_GROUP,
  PREMIUM_GROUP,
  TEST_USERS_GROUP,
  WEB_SCOPES,
  WEB_SIGN_IN_CALLBACK_PATH,
} from '@jobdeputy/shared';
import { ADMIN_GROUP } from '@jobdeputy/shared/admin';
import { EXTENSION_SCOPES, extensionRedirectUrl } from '@jobdeputy/shared/extension';
import {
  CLAUDE_CODE_CALLBACK_URLS,
  CLIENT_DOCUMENTS,
  codexClientDocument,
  GENERIC_MCP_CALLBACK_URLS,
  MCP_CALLBACK_URLS,
  MCP_SCOPES,
} from '@jobdeputy/shared/mcp';
import {
  Aws,
  CfnResource,
  CustomResource,
  Duration,
  Fn,
  type RemovalPolicy,
  Stack,
} from 'aws-cdk-lib';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AccountRecovery,
  CfnUserPoolGroup,
  FeaturePlan,
  type IUserPool,
  ManagedLoginVersion,
  Mfa,
  OAuthScope,
  UserPool,
  type UserPoolClient,
  UserPoolClientIdentityProvider,
  type UserPoolDomain,
  UserPoolEmail,
} from 'aws-cdk-lib/aws-cognito';
import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { AaaaRecord, ARecord, type IHostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { loginBranding } from './login-branding.js';
import { AppFunction } from './node-function.js';

/**
 * #120: how long one sign-in (managed login's shared session) signs in the other client too: the
 * refresh tokens' life, so either side stays signed in as long as the other could.
 */
export const SSO_SESSION = Duration.days(30);
/** #120: Cognito's default cap of token sessions per user, kept. */
const SESSIONS_PER_USER = 20;

/** #111 (decision 0021): managed login's own address, in a zone this account holds. */
export interface SignInDomain {
  /** For example auth.dev.jobdeputy.com. */
  readonly name: string;
  /** Holds `name`'s certificate check and alias record. */
  readonly zone: IHostedZone;
}

/**
 * #31 (decision 0025): where a stack's Google sign-in settings live in SSM, written by
 * `scripts/google-sign-in.sh`: the client ID and a revision as plain strings, the client secret as
 * a SecureString (free, encrypted at rest; never in the template or the repo).
 */
export function googleSignInParameters(stackId: string) {
  const prefix = `/jobdeputy/${stackId}/google-sign-in`;
  return {
    clientId: `${prefix}/client-id`,
    clientSecret: `${prefix}/client-secret`,
    revision: `${prefix}/revision`,
  } as const;
}

export type GoogleSignInParameters = ReturnType<typeof googleSignInParameters>;

/**
 * #250 (decision 0029): where a stack keeps its monitor's password, under this prefix. The deploy
 * role may read only these (the maintainer's statement in decision 0029).
 */
export function monitorParameterPrefix(stackId: string): string {
  return `/jobdeputy/${stackId}/monitor/`;
}

/**
 * The monitor's SecureString, named by its pool: a replaced pool gets a new account and password,
 * and removing the old one's never touches the new one's.
 */
export function monitorPasswordParameter(stackId: string, userPoolId: string): string {
  return `${monitorParameterPrefix(stackId)}${userPoolId}/password`;
}

/**
 * #250: change it (in a PR) to give the monitor a fresh password on the next deploy, and make its
 * account again if it was removed (runbook monitor.md).
 */
export const MONITOR_REVISION = '1';

export interface AuthProps {
  readonly namePrefix: string;
  readonly removalPolicy: RemovalPolicy;
  /** Prod pools cannot be deleted by accident: deleting one deletes every account. */
  readonly deletionProtection: boolean;
  /**
   * Chrome extension IDs that may sign in (#54): dev stacks trust the dev ID too, whose key is
   * public; prod only the store item's. None: no extension client, managed login, or branding.
   */
  readonly extensionIds: readonly string[];
  /**
   * Origins the web app signs in from through managed login, coming back to
   * `WEB_SIGN_IN_CALLBACK_PATH` (#111). None (prod, until its site exists): the web client cannot
   * sign anyone in; sessions made before only refresh.
   */
  readonly webOrigins: readonly string[];
  /** Serves managed login here as well as on the prefix domain (#111). Needs us-east-1. */
  readonly signInDomain?: SignInDomain;
  /** Adds an app client for integration tests (admin sign-in, IAM only). Dev only. */
  readonly testsClient: boolean;
  /**
   * #250 (decision 0029): the monitor account the deploy checks sign in as, made by this stack,
   * with its own admin-sign-in client and its password in an SSM SecureString. Shared stacks
   * only (prod, and dev-iad); never with a shared pool.
   */
  readonly monitor?: boolean;
  /**
   * #31: Google on managed login, from these SSM parameters. Only where the Google OAuth client
   * lists this stack's sign-in address (decision 0025), so never on PR stacks.
   */
  readonly google?: GoogleSignInParameters;
  /**
   * #232 (decision 0026): use this existing pool (the shared test pool, `TestUsersStack`) instead
   * of making one. Only this stack's app clients are made, each with its own look and session
   * setting; the pool's groups, domain, session tracking and trigger belong to the pool's stack.
   * PR stacks only: never with Google, a sign-in domain or deletion protection.
   */
  readonly sharedPool?: { readonly userPoolId: string; readonly signInUrl: string };
  /**
   * #582 (decision 0023, amended 2026-12-18): admit the apps' own client documents
   * (`CLIENT_DOCUMENTS`), so Claude, Claude Code and VS Code sign in with the address alone. Only
   * a cell's own pool asks for it: never a stack on a shared pool, and never the shared test pool
   * itself, whose discovery would then tell those apps to send their documents to every PR stack,
   * where no MCP server knows them.
   */
  readonly clientDocuments?: boolean;
  /**
   * #586: the MCP server's address, where it is known as the stack is built (an API domain of our
   * own, so dev and prod). Codex's client document is one per server, found from this address
   * (`codexCallbackId`); a stack whose address AWS picks at deploy time admits none for Codex.
   */
  readonly mcpUrl?: string;
}

/**
 * #582: how long Cognito keeps its copy of a client document: a day, the shortest it allows, so a
 * change at the publisher (a new return address, a document taken down) reaches the pool within
 * one.
 */
export const CLIENT_DOCUMENT_CACHE_SECONDS = 24 * 60 * 60;

/** #582: a client document the pool admits, and the agent platform its tokens belong to. */
export type ClientDocument = Pick<(typeof CLIENT_DOCUMENTS)[number], 'url' | 'platform'>;

/**
 * #586: the "callback ID" Codex gives an MCP server: the first nine bytes of the SHA-256 of the
 * server's whole address (as a URL parser writes it, without a fragment), in URL-safe base64. Codex
 * computes it itself (`callback_id_from_server_url` in openai/codex's `rmcp-client`, read
 * 2026-12-19) and asks for the document at that ID, so ours must be the same to the letter: the
 * address hashed is the one the Connect page shows.
 */
export function codexCallbackId(mcpUrl: string): string {
  const address = new URL(mcpUrl);
  address.hash = '';
  return createHash('sha256').update(address.href).digest().subarray(0, 9).toString('base64url');
}

/**
 * One Cognito user pool per cell (0004, T05). Email is the only sign-in and
 * required attribute; this cannot change after creation, so everything else
 * about the user lives in our own tables (0006).
 */
export class Auth extends Construct {
  readonly userPool: IUserPool;
  /** The pool, where this construct made it (not with `sharedPool`). */
  readonly ownPool?: UserPool;
  readonly webClient: UserPoolClient;
  /** The browser extension's sign-in (#54), when the stage trusts an extension ID. */
  readonly extension?: {
    /** Its client: managed login, code + PKCE. */
    client: UserPoolClient;
  };
  /**
   * Where both clients sign in through managed login, when either does: `https://<signInDomain>`
   * where there is one (#111), else `https://jobdeputy-<stack ID part>.auth.<region>.amazoncognito.com`.
   * Managed login's session is a cookie on this address, so signing in to one signs in the other.
   */
  readonly signInUrl?: string;
  /** The custom domain's name, where there is one (#111). */
  readonly signInDomainName?: string;
  /** Where the web client's managed login may return (#111); none without web origins. */
  readonly webCallbackUrls: readonly string[];
  readonly testsClient?: UserPoolClient;
  /**
   * #122: the MCP server's sign-in client: only where managed login is up (the web app has
   * origins). Never the web app's scope or return addresses.
   */
  readonly mcpClient?: UserPoolClient;
  /**
   * #243: Claude Code's own sign-in client (its fixed localhost port only), a platform of its
   * own: a local return can be any program on the machine. Alongside the MCP client.
   */
  readonly claudeCodeClient?: UserPoolClient;
  /** #246: any other MCP app (one shared grant, half the limits). */
  readonly genericMcpClient?: UserPoolClient;
  /**
   * #582 (decision 0023, amended 2026-12-18): the client documents this pool admits
   * (`CLIENT_DOCUMENTS`: Claude's, Claude Code's, VS Code's; #586: Codex's, and Codex's for this
   * server, where `AuthProps.mcpUrl` says which), each as the platform whose client
   * its policy names. The document's address is the `client_id` of the tokens it gets. None on a
   * shared pool.
   */
  readonly clientDocuments: readonly ClientDocument[];
  /** #31: the pool's Google provider (a custom resource), when the stack has one. */
  readonly google?: CustomResource;
  /** #250 (decision 0029): the monitor account, its client, and its password's SecureString. */
  readonly monitor?: {
    client: UserPoolClient;
    /** The parameter's name (its pool's ID in it), never its value. */
    passwordParameter: string;
    account: CustomResource;
  };

  constructor(scope: Construct, id: string, props: AuthProps) {
    super(scope, id);

    const shared = props.sharedPool;
    if (
      shared &&
      (props.google || props.signInDomain || props.deletionProtection || props.monitor)
    ) {
      throw new Error(
        'A shared pool takes no Google, sign-in domain, deletion protection or monitor.',
      );
    }
    this.userPool = shared
      ? UserPool.fromUserPoolId(this, 'UserPool', shared.userPoolId)
      : this.makePool(props);
    if (!shared) this.ownPool = this.userPool as UserPool;

    const tokenValidity = {
      accessTokenValidity: Duration.hours(1),
      idTokenValidity: Duration.hours(1),
      refreshTokenValidity: SSO_SESSION,
    };

    // The browser app, a public client (no secret). It signs in only through managed login (#111):
    // authorization code only (Amplify sends PKCE), back to the site's own callback, and sign-out
    // back to the site. No direct sign-in flow: `authFlows` leaves only refresh (sessions made
    // before #111 refresh on). Without origins (prod, until its site exists) it cannot sign in.
    const webOAuth = props.webOrigins.length > 0;
    // #31: Google first, so the clients can name it. Only with managed login. On every client, so
    // an account made with Google can sign in to the extension and Claude too. Only the web app
    // signs in again by itself after a first Google sign-in joins an account (#222: the others say
    // it failed, and the next try works).
    if (props.google && webOAuth) this.google = this.googleSignIn(props);
    const providers = [
      UserPoolClientIdentityProvider.COGNITO,
      ...(this.google ? [UserPoolClientIdentityProvider.GOOGLE] : []),
    ];
    this.webCallbackUrls = props.webOrigins.map((origin) => origin + WEB_SIGN_IN_CALLBACK_PATH);
    this.webClient = this.userPool.addClient('WebClient', {
      userPoolClientName: 'web',
      authFlows: { userSrp: false },
      generateSecret: false,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      ...(webOAuth
        ? {
            supportedIdentityProviders: providers,
            oAuth: {
              flows: { authorizationCodeGrant: true },
              scopes: WEB_SCOPES.map((scope) => OAuthScope.custom(scope)),
              callbackUrls: [...this.webCallbackUrls],
              logoutUrls: props.webOrigins.map((origin) => `${origin}/`),
            },
          }
        : { disableOAuth: true }),
      ...tokenValidity,
    });

    const oauthClients: { id: string; client: UserPoolClient }[] = [];
    if (webOAuth) oauthClients.push({ id: 'WebBranding', client: this.webClient });

    // #122 (decision 0023): Claude and other assistants, through the MCP server. Public (no
    // secret: Claude Code runs on the person's machine), authorization code only (PKCE), back
    // only to Claude's hosted apps or Claude Code's fixed local port. Its tokens carry no web
    // scope, so the API's routes refuse them; only the MCP server accepts this client. Alongside
    // the web app (managed login is up only then).
    if (webOAuth) {
      this.mcpClient = this.userPool.addClient('McpClient', {
        userPoolClientName: 'mcp',
        authFlows: { userSrp: false },
        generateSecret: false,
        preventUserExistenceErrors: true,
        enableTokenRevocation: true,
        supportedIdentityProviders: providers,
        oAuth: {
          flows: { authorizationCodeGrant: true },
          scopes: MCP_SCOPES.map((scope) => OAuthScope.custom(scope)),
          callbackUrls: [...MCP_CALLBACK_URLS],
        },
        ...tokenValidity,
      });
      // #243: Claude Code, on the person's machine: public, PKCE, back to its fixed port only.
      this.claudeCodeClient = this.userPool.addClient('ClaudeCodeClient', {
        userPoolClientName: 'claude-code',
        authFlows: { userSrp: false },
        generateSecret: false,
        preventUserExistenceErrors: true,
        enableTokenRevocation: true,
        supportedIdentityProviders: providers,
        oAuth: {
          flows: { authorizationCodeGrant: true },
          scopes: MCP_SCOPES.map((scope) => OAuthScope.custom(scope)),
          callbackUrls: [...CLAUDE_CODE_CALLBACK_URLS],
        },
        ...tokenValidity,
      });
      // #246: every other MCP app, through one shared client: public, PKCE, back to where the
      // popular ones return (shared/mcp.ts).
      this.genericMcpClient = this.userPool.addClient('GenericMcpClient', {
        userPoolClientName: 'mcp-generic',
        authFlows: { userSrp: false },
        generateSecret: false,
        preventUserExistenceErrors: true,
        enableTokenRevocation: true,
        supportedIdentityProviders: providers,
        oAuth: {
          flows: { authorizationCodeGrant: true },
          scopes: MCP_SCOPES.map((scope) => OAuthScope.custom(scope)),
          callbackUrls: [...GENERIC_MCP_CALLBACK_URLS],
        },
        ...tokenValidity,
      });
    }

    if (props.extensionIds.length > 0) {
      // Public (no secret: an extension can't keep one), authorization code only (the extension
      // sends PKCE), back to the extension's own chromiumapp.org address, which only Chrome can
      // open for that extension. No direct sign-in flow: `authFlows` leaves only refresh. No
      // sign-out address: "Use a different account" goes through /logout back to sign-in.
      const client = this.userPool.addClient('ExtensionClient', {
        userPoolClientName: 'extension',
        authFlows: { userSrp: false },
        generateSecret: false,
        preventUserExistenceErrors: true,
        enableTokenRevocation: true,
        supportedIdentityProviders: providers,
        oAuth: {
          flows: { authorizationCodeGrant: true },
          scopes: EXTENSION_SCOPES.map((scope) => OAuthScope.custom(scope)),
          callbackUrls: props.extensionIds.map(extensionRedirectUrl),
        },
        ...tokenValidity,
      });
      oauthClients.push({ id: 'ExtensionBranding', client });
      this.extension = { client };
    }
    // Last in the chain of managed login's changes (one at a time): after the web app's and the
    // extension's.
    if (this.mcpClient) oauthClients.push({ id: 'McpBranding', client: this.mcpClient });
    if (this.claudeCodeClient) {
      oauthClients.push({ id: 'ClaudeCodeBranding', client: this.claudeCodeClient });
    }
    if (this.genericMcpClient) {
      oauthClients.push({ id: 'GenericMcpBranding', client: this.genericMcpClient });
    }
    // #31: first in that chain, the Google provider the clients name.
    const google = this.google;
    if (google) for (const { client } of oauthClients) client.node.addDependency(google);

    // #120: one sign-in for the web app and the extension. Managed login's shared (SSO) session is
    // reused by each client for as long as its refresh tokens last (Cognito's default: an hour,
    // which made the other side ask for the password again). Session tracking (pool level, on
    // the Essentials plan) is what lets each client set it, and lets the extension's Sign out
    // end the shared session too (a linked revoke). Each client still gets its own tokens and
    // scopes (decisions 0020, 0021, 0022).
    let tracking: CfnResource | undefined;
    const ssoSessions: CfnResource[] = [];
    if (oauthClients.length > 0 && !shared) {
      tracking = new CfnResource(this, 'SessionTracking', {
        type: 'AWS::Cognito::UserPoolSessionConfigurationAttachment',
        properties: {
          UserPoolId: this.userPool.userPoolId,
          UserSessionTracking: 'ENABLED',
          TokenSession: { MaxPerUser: SESSIONS_PER_USER },
        },
      });
      // One at a time (Cognito refuses concurrent changes to a pool's managed login): after the
      // clients, the domain and their look (below), then each client's setting in turn.
      for (const { client } of oauthClients) tracking.node.addDependency(client);
    }
    // A shared pool's tracking is already on (its own stack set it); each client's setting here.
    if (oauthClients.length > 0) {
      let previous: CfnResource | undefined = tracking;
      for (const { id, client } of oauthClients) {
        const sso = new CfnResource(this, `${id.replace(/Branding$/, '')}SsoSession`, {
          type: 'AWS::Cognito::UserPoolClientSessionConfigurationAttachment',
          properties: {
            UserPoolId: this.userPool.userPoolId,
            ClientId: client.userPoolClientId,
            SSOSession: { MaxValidityMinutes: SSO_SESSION.toMinutes() },
          },
        });
        // A client's setting needs the pool's tracking on first.
        if (tracking) sso.addDependency(tracking);
        if (previous && previous !== tracking) sso.addDependency(previous);
        sso.node.addDependency(client);
        ssoSessions.push(sso);
        previous = sso;
      }
    }

    if (props.signInDomain && oauthClients.length === 0) {
      throw new Error('signInDomain needs a client that signs in through managed login.');
    }
    if (oauthClients.length > 0 && shared) {
      // The shared pool's domain (its own stack's); each client's look, one after the other.
      this.signInUrl = shared.signInUrl;
      let previous: Construct | undefined;
      for (const { id, client } of oauthClients) {
        const branding = loginBranding(this, id, {
          userPoolId: this.userPool.userPoolId,
          clientId: client.userPoolClientId,
        });
        if (previous) branding.node.addDependency(previous);
        previous = branding;
      }
      if (previous) for (const sso of ssoSessions) sso.node.addDependency(previous);
    } else if (oauthClients.length > 0) {
      const domains = this.addDomains(props.signInDomain);
      this.signInUrl = (domains.custom ?? domains.prefix).baseUrl();
      if (domains.custom && props.signInDomain) this.signInDomainName = props.signInDomain.name;
      // One change to the pool's managed login at a time: the clients, then the custom domain
      // (minutes to make), then each client's look.
      for (const { client } of oauthClients) domains.custom?.node.addDependency(client);
      // Managed login's look, set per client: the same for both (login-branding.ts), one after
      // the other.
      let previous: Construct = domains.custom ?? domains.prefix;
      for (const { id, client } of oauthClients) {
        const branding = loginBranding(this, id, {
          userPoolId: this.userPool.userPoolId,
          clientId: client.userPoolClientId,
        });
        branding.node.addDependency(previous);
        previous = branding;
      }
      // #120: session tracking (and so each client's setting) after the last of these.
      tracking?.node.addDependency(previous);
    }

    this.clientDocuments = props.clientDocuments
      ? this.admitClientDocuments(ssoSessions.at(-1), props.mcpUrl)
      : [];

    // #74: higher limits for members; an admin adds a user by hand (runbook crawl-limits.md).
    // A shared pool has its groups already.
    if (!shared) {
      new CfnUserPoolGroup(this, 'PremiumGroup', {
        userPoolId: this.userPool.userPoolId,
        groupName: PREMIUM_GROUP,
        description: 'Premium tier: higher usage limits. Added by an admin only.',
      });
      // #324: who may manage the private beta's invites. The maintainer adds someone by hand
      // (scripts/make-admin.sh); the app never does.
      new CfnUserPoolGroup(this, 'AdminGroup', {
        userPoolId: this.userPool.userPoolId,
        groupName: ADMIN_GROUP,
        description: 'Admins: manage the private beta invites. Added by the maintainer only.',
      });
    }

    if (props.testsClient) {
      // Every integration-test user joins this group; the dev reaper only looks inside it (T13).
      if (!shared) {
        new CfnUserPoolGroup(this, 'TestUsersGroup', {
          userPoolId: this.userPool.userPoolId,
          groupName: TEST_USERS_GROUP,
          description: 'Integration-test users only (created by CI). Never add real accounts.',
        });
      }
      // Admin sign-in needs AWS credentials (cognito-idp:AdminInitiateAuth); never usable from a browser.
      this.testsClient = this.userPool.addClient('TestsClient', {
        userPoolClientName: 'integration-tests',
        authFlows: { adminUserPassword: true },
        generateSecret: false,
        preventUserExistenceErrors: true,
        disableOAuth: true,
        ...tokenValidity,
      });
    }

    if (props.monitor) this.monitor = this.monitorAccount(props);
  }

  /**
   * #582 (decision 0023, amended 2026-12-18): the apps' own client documents (`CLIENT_DOCUMENTS`),
   * admitted by one policy per platform (Cognito's Client ID Metadata Documents, on the Essentials
   * plan the pool already has).
   * - **Why:** Claude, Claude Code and VS Code then sign in with the server's address alone. Nobody
   *   pastes a client ID, and no client is ever registered at run time (open registration stays
   *   off).
   * - **What a policy does:** it maps exact document addresses to one app client, whose scopes and
   *   grant apply; the return addresses come from the document. So each app stays the platform its
   *   client ID already was, with the same grant.
   * - **Exact addresses only:** a pattern would let another document on that host sign in as the
   *   platform (the infra guard refuses a `*`).
   * - **A cell's own pool only** (`AuthProps.clientDocuments`): a policy is the whole pool's (10
   *   at most, the most specific pattern wins), and so is what its discovery then says. PR stacks
   *   share one pool (0026): policies there would collide, and each PR stack's MCP server would
   *   be sent documents it doesn't know. So neither they nor the shared test pool have any.
   * - **One change at a time:** after the last of managed login's own changes, then each in turn.
   * `aws-cdk-lib` 2.271 has no class for it yet (2.279 has `CfnCIMDPolicy`).
   */
  private admitClientDocuments(
    after: CfnResource | undefined,
    mcpUrl: string | undefined,
  ): ClientDocument[] {
    const { mcpClient, claudeCodeClient, genericMcpClient } = this;
    if (!this.ownPool || !mcpClient || !claudeCodeClient || !genericMcpClient) return [];
    const documents = [
      ...CLIENT_DOCUMENTS,
      // #586: Codex's document for this one server, where its address is known now.
      ...(mcpUrl ? [codexClientDocument(codexCallbackId(mcpUrl))] : []),
    ];
    // One policy per platform, on that platform's client. #586: and one more for Codex's
    // documents, on the shared client too (a policy holds five addresses at most).
    const policies = [
      { id: 'ClaudeClientDocument', name: 'claude' as const, client: mcpClient },
      { id: 'ClaudeCodeClientDocument', name: 'claude-code' as const, client: claudeCodeClient },
      { id: 'GenericClientDocuments', name: 'generic' as const, client: genericMcpClient },
      { id: 'CodexClientDocuments', name: 'codex' as const, client: genericMcpClient },
    ];
    let previous = after;
    for (const { id, name, client } of policies) {
      const urls = documents.filter((d) => (d.policy ?? d.platform) === name).map((d) => d.url);
      // #586: Codex's policy holds only this server's document, so a stack that can't name it
      // has none (a policy needs at least one address).
      if (urls.length === 0) continue;
      const policy = new CfnResource(this, id, {
        type: 'AWS::Cognito::CIMDPolicy',
        properties: {
          UserPoolId: this.userPool.userPoolId,
          ClientId: client.userPoolClientId,
          PolicyName: name,
          URLPatterns: urls,
          CacheDuration: CLIENT_DOCUMENT_CACHE_SECONDS,
        },
      });
      if (previous) policy.addDependency(previous);
      previous = policy;
    }
    return documents.map(({ url, platform }) => ({ url, platform }));
  }

  /**
   * #250 (decision 0029): the monitor account. Its client signs in only through the admin flow,
   * which needs AWS credentials allowed `cognito-idp:AdminInitiateAuth` on this pool (the stage's
   * deploy role): its password alone signs in nowhere. No OAuth, so managed login never shows it;
   * its tokens last minutes. The API holds them to the monitor and its read routes
   * (`callerFromEvent`). A deploy-time Lambda makes the login, puts it in the monitor group, and
   * keeps a random password in an SSM SecureString.
   */
  private monitorAccount(props: AuthProps): NonNullable<Auth['monitor']> {
    const stack = Stack.of(this);
    const group = new CfnUserPoolGroup(this, 'MonitorGroup', {
      userPoolId: this.userPool.userPoolId,
      groupName: MONITOR_GROUP,
      description:
        'The deploy checks monitor account only (#250), added by the deploy. Never add anyone.',
    });
    const client = this.userPool.addClient('MonitorClient', {
      userPoolClientName: 'monitor',
      authFlows: { adminUserPassword: true },
      generateSecret: false,
      preventUserExistenceErrors: true,
      enableTokenRevocation: true,
      disableOAuth: true,
      // Cognito's shortest: the checks take seconds, and nothing refreshes.
      accessTokenValidity: Duration.minutes(5),
      idTokenValidity: Duration.minutes(5),
      refreshTokenValidity: Duration.minutes(60),
    });
    const passwordParameter = monitorPasswordParameter(props.namePrefix, this.userPool.userPoolId);
    const fn = new AppFunction(this, 'MonitorAccountFn', {
      entry: 'apps/api/src/monitor-account-provider.ts',
      timeout: Duration.seconds(30),
      removalPolicy: props.removalPolicy,
    });
    fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminListGroupsForUser',
          'cognito-idp:AdminAddUserToGroup',
          'cognito-idp:AdminSetUserPassword',
        ],
        resources: [this.userPool.userPoolArn],
      }),
    );
    fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter', 'ssm:DeleteParameter'],
        resources: [
          stack.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: `${monitorParameterPrefix(props.namePrefix).slice(1)}*`,
          }),
        ],
      }),
    );
    const provider = new Provider(this, 'MonitorAccountProvider', {
      onEventHandler: fn.fn,
      logGroup: new LogGroup(this, 'MonitorAccountProviderLogs', {
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: props.removalPolicy,
      }),
    });
    const account = new CustomResource(this, 'MonitorAccount', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::MonitorAccount',
      properties: {
        UserPoolId: this.userPool.userPoolId,
        Email: MONITOR_EMAIL,
        PasswordParameter: passwordParameter,
        Revision: MONITOR_REVISION,
      },
    });
    // The group first: the account is put in it as it is made.
    account.node.addDependency(group);
    return { client, passwordParameter, account };
  }

  /** One Cognito user pool per cell (0004, T05); the settings can't change after creation. */
  private makePool(props: AuthProps): UserPool {
    return new UserPool(this, 'UserPool', {
      userPoolName: `${props.namePrefix}-users`,
      // $0 up to 10,000 monthly active users; keeps passwordless and passkeys possible.
      featurePlan: FeaturePlan.ESSENTIALS,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      signInCaseSensitive: false,
      autoVerify: { email: true },
      standardAttributes: { email: { required: true, mutable: true } },
      // Length over composition rules (current NIST guidance).
      passwordPolicy: {
        minLength: 12,
        requireLowercase: false,
        requireUppercase: false,
        requireDigits: false,
        requireSymbols: false,
      },
      // Authenticator apps only: SMS costs money per message and is weaker.
      mfa: Mfa.OPTIONAL,
      mfaSecondFactor: { otp: true, sms: false },
      accountRecovery: AccountRecovery.EMAIL_ONLY,
      // 50 emails a day; production switches to SES (release blocker #13).
      email: UserPoolEmail.withCognito(),
      deletionProtection: props.deletionProtection,
      removalPolicy: props.removalPolicy,
    });
  }

  /**
   * Managed login (v2, in the Essentials plan) on the pool's prefix domain (#54, decision 0020)
   * and, given a sign-in domain, on that too (#111, decision 0021). A pool may have one of each;
   * the prefix one stays for stacks and extension builds made before the custom one.
   */
  /**
   * #31 (decision 0025): the pool's Google provider, made by a deploy-time Lambda that reads the
   * client secret from its SSM SecureString (CloudFormation can't resolve a SecureString for
   * Cognito, and Secrets Manager costs money while idle). It runs again when the client ID or the
   * revision changes (`scripts/google-sign-in.sh` writes both).
   */
  private googleSignIn(props: AuthProps): CustomResource {
    const parameters = props.google as GoogleSignInParameters;
    const stack = Stack.of(this);
    const fn = new AppFunction(this, 'GoogleSignInFn', {
      entry: 'apps/api/src/google-sign-in-provider.ts',
      timeout: Duration.seconds(30),
      removalPolicy: props.removalPolicy,
    });
    fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          stack.formatArn({
            service: 'ssm',
            resource: 'parameter',
            resourceName: parameters.clientSecret.slice(1),
          }),
        ],
      }),
    );
    fn.fn.addToRolePolicy(
      new PolicyStatement({
        actions: [
          'cognito-idp:CreateIdentityProvider',
          'cognito-idp:UpdateIdentityProvider',
          'cognito-idp:DeleteIdentityProvider',
        ],
        resources: [this.userPool.userPoolArn],
      }),
    );
    const provider = new Provider(this, 'GoogleSignInProvider', {
      onEventHandler: fn.fn,
      logGroup: new LogGroup(this, 'GoogleSignInProviderLogs', {
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: props.removalPolicy,
      }),
    });
    return new CustomResource(this, 'GoogleSignIn', {
      serviceToken: provider.serviceToken,
      resourceType: 'Custom::GoogleSignIn',
      properties: {
        UserPoolId: this.userPool.userPoolId,
        ClientId: StringParameter.valueForStringParameter(this, parameters.clientId),
        // The SecureString's name only: the Lambda reads its value.
        ClientSecretParameter: parameters.clientSecret,
        Revision: StringParameter.valueForStringParameter(this, parameters.revision),
      },
    });
  }

  private addDomains(signIn: SignInDomain | undefined): {
    prefix: UserPoolDomain;
    custom?: UserPoolDomain;
  } {
    // Prefixes are global to a Region and may not contain `aws`, `amazon` or `cognito` (an owner
    // such as "dawson" would), so the prefix is not the stack's name but `jobdeputy-` and the
    // first part of the stack's own ID: no one else can take it first, and a stack made again
    // gets a fresh one.
    const stackUuid = Fn.select(2, Fn.split('/', Aws.STACK_ID));
    const prefix = this.userPool.addDomain('Domain', {
      cognitoDomain: {
        domainPrefix: Fn.join('', ['jobdeputy-', Fn.select(0, Fn.split('-', stackUuid))]),
      },
      managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    if (!signIn) return { prefix };

    // Cognito serves a custom domain through CloudFront, so its certificate must be in us-east-1.
    if (Stack.of(this).region !== 'us-east-1') {
      throw new Error(`A sign-in domain needs us-east-1, not ${Stack.of(this).region}.`);
    }
    const certificate = new Certificate(this, 'SignInCertificate', {
      domainName: signIn.name,
      validation: CertificateValidation.fromDns(signIn.zone),
    });
    // Cognito also requires the parent (the site's own address) to resolve: the web stack's
    // alias record (decision 0021, consequences).
    const custom = this.userPool.addDomain('SignInDomain', {
      customDomain: { domainName: signIn.name, certificate },
      managedLoginVersion: ManagedLoginVersion.NEWER_MANAGED_LOGIN,
    });
    // One domain change at a time on a pool.
    custom.node.addDependency(prefix);
    // The domain's own CloudFront attribute (UserPoolDomainTarget would add a lookup Lambda).
    // IPv6 too, as the site has.
    const target = RecordTarget.fromAlias({
      bind: (record) => ({
        dnsName: custom.cloudFrontEndpoint,
        hostedZoneId: CloudFrontTarget.getHostedZoneId(record),
      }),
    });
    new ARecord(this, 'SignInRecord', { zone: signIn.zone, recordName: signIn.name, target });
    new AaaaRecord(this, 'SignInAaaa', { zone: signIn.zone, recordName: signIn.name, target });
    return { prefix, custom };
  }
}
