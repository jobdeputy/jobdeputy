import { siteCsp } from '@jobdeputy/shared/web-csp';
import { APP_ONLY_PATHS } from '@jobdeputy/shared/web-paths';
import {
  Annotations,
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  Token,
} from 'aws-cdk-lib';
import { Certificate, CertificateValidation } from 'aws-cdk-lib/aws-certificatemanager';
import {
  AllowedMethods,
  Distribution,
  Function as EdgeFunction,
  FunctionCode,
  FunctionEventType,
  FunctionRuntime,
  HeadersFrameOption,
  HeadersReferrerPolicy,
  HttpVersion,
  PriceClass,
  ResponseHeadersPolicy,
  SecurityPolicyProtocol,
  ViewerProtocolPolicy,
} from 'aws-cdk-lib/aws-cloudfront';
import { S3BucketOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import { AaaaRecord, ARecord, type IHostedZone, RecordTarget } from 'aws-cdk-lib/aws-route53';
import { CloudFrontTarget } from 'aws-cdk-lib/aws-route53-targets';
import { BlockPublicAccess, Bucket, BucketEncryption, type IBucket } from 'aws-cdk-lib/aws-s3';
import { BucketDeployment, CacheControl, Source } from 'aws-cdk-lib/aws-s3-deployment';
import { StringParameter } from 'aws-cdk-lib/aws-ssm';
import type { Construct } from 'constructs';
import type { CellStack, WebConfig } from './cell-stack.js';

/** #167: the browser features the web app never asks for, turned off for its pages. */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=()';

/**
 * #734: what a site search engines must not list (dev) answers with on every page. Its robots.txt
 * turns no crawler away: one that can't read a page never sees this, and may list its address.
 */
export const NOINDEX_HEADER = { header: 'X-Robots-Tag', value: 'noindex' } as const;
/** The build's folder of scripts and styles, each named by its content (Vite's default). */
const ASSETS = 'assets';
export const UNLISTED_ROBOTS_TXT = 'User-agent: *\nDisallow:\n';

export interface WebStackProps extends StackProps {
  /** The site's address; also the zone's name (the site sits at the zone apex). */
  readonly domain: string;
  readonly zone: IHostedZone;
  /** The id prefix of the site's own records (default `Site`: `SiteA`, `SiteAaaa`). */
  readonly recordId?: string;
  /**
   * Decision 0032: addresses that answer with a 301 to `domain`, on the same distribution and
   * certificate. A domain that is its zone's name sits at the zone apex.
   */
  readonly redirects?: readonly WebRedirectTarget[];
  /**
   * The built web app to upload. Left out in unit tests, which check the
   * infrastructure only; bin/app.ts always passes it (and fails if it is missing).
   */
  readonly contentDir?: string;
  /**
   * #604: search engines may list this site, so it keeps the build's robots.txt (prod's). Left
   * out, every answer carries NOINDEX_HEADER, and UNLISTED_ROBOTS_TXT takes that file's place (dev
   * and prod upload the same build).
   */
  readonly searchable?: boolean;
  /**
   * Where people sign in (#14): the shared cell whose sign-in config (an SSM parameter, read at
   * deploy time, so this stack deploys after it) becomes the site's `/config.json`, and whose
   * Cognito the CSP lets the app call. It must be in this stack's Region (decision 0004). Left
   * out, the site has no sign-in.
   */
  readonly signIn?: CellStack;
}

export interface WebRedirectTarget {
  readonly domain: string;
  readonly zone: IHostedZone;
  /** The id prefix of its records; default from its first label (`www` gives `WwwA`). */
  readonly recordId?: string;
}

/**
 * The site's CloudFront Function (viewer request; a behaviour takes only one).
 *
 * Decision 0032: it sends any other host to `domain` with a 301, keeping the path and query.
 *
 * #603: on the site's own host, a path without an extension asks S3 for the page the build
 * rendered for it (`/help` for `/help.html`, `/` for `/home.html`), so this needs no list of those.
 *
 * The signed-in app's own addresses (`APP_ONLY_PATHS`) have no file: they ask for index.html, the
 * app, and get a 200. Any other path with no file (an old site's page, a mistyped address) gets the
 * same app with a 404 (`errorResponses`), so search engines drop it and a person still has a page.
 */
export function viewerRequestCode(domain: string): string {
  return `var APP_PATHS = ${JSON.stringify(APP_ONLY_PATHS.map((path) => path.replace(/\/$/, '')))};
function handler(event) {
  var request = event.request;
  var host = request.headers.host ? request.headers.host.value : '';
  if (host === ${JSON.stringify(domain)}) {
    var path = request.uri.replace(/\\/+$/, '');
    for (var p = 0; p < APP_PATHS.length; p++) {
      if (path === APP_PATHS[p] || path.indexOf(APP_PATHS[p] + '/') === 0) {
        request.uri = '/index.html';
        return request;
      }
    }
    if (path === '') request.uri = '/home.html';
    else if (path.slice(path.lastIndexOf('/')).indexOf('.') === -1) request.uri = path + '.html';
    return request;
  }
  var parts = [];
  var query = request.querystring;
  for (var key in query) {
    var item = query[key];
    if (item.multiValue) {
      for (var i = 0; i < item.multiValue.length; i++) parts.push(key + '=' + item.multiValue[i].value);
    } else {
      parts.push(item.value === '' ? key : key + '=' + item.value);
    }
  }
  return {
    statusCode: 301,
    statusDescription: 'Moved Permanently',
    headers: {
      location: { value: ${JSON.stringify(`https://${domain}`)} + request.uri + (parts.length ? '?' + parts.join('&') : '') },
      'cache-control': { value: 'max-age=3600' }
    }
  };
}
`;
}

/** Cognito's sign-in endpoint in a Region. */
export function cognitoOrigin(region: string): string {
  return `https://cognito-idp.${region}.amazonaws.com`;
}

/**
 * Content-Security-Policy for the static app: everything from this origin only, plus, when the
 * site signs people in to a cell, calls to Cognito in that cell's Region (#14) and to the cell's
 * own origins: its API and its documents bucket (#33; a deploy-time value from the cell).
 */
export const webCsp = (signInRegion?: string, cellOrigins?: string): string =>
  siteCsp([
    ...(signInRegion ? [cognitoOrigin(signInRegion)] : []),
    ...(cellOrigins ? [cellOrigins] : []),
  ]);

/**
 * Decision 0011: the web app as static files in a private S3 bucket behind CloudFront,
 * at the stage's own domain. CloudFront reads the bucket through Origin Access Control;
 * nothing is public. No idle cost: S3 and CloudFront bill per use (always-free tier:
 * 1 TB and 10 million requests a month), and the certificate is free.
 *
 * Decision 0004: global CloudFront serves static app files only, never user data.
 */
export class WebStack extends Stack {
  readonly bucket: Bucket;
  readonly distribution: Distribution;

  constructor(scope: Construct, id: string, props: WebStackProps) {
    super(scope, id, props);

    // The config is read in this stack's account and Region: a cell elsewhere (or a Region not
    // known yet) could mean a hand-off across Regions, which decision 0004 rules out.
    const signIn = props.signIn;
    const signInParameters = signIn ? checkedSignIn(this, signIn) : undefined;
    // The zone comes from the DNS stack as a strong reference on purpose: that stack can't
    // drop the zone while this one uses it (the delegation names its name servers).
    Annotations.of(this).acknowledgeWarning(
      '@aws-cdk/core:crossStackReferencesDefaultStrong',
      'The web stack must keep its zone; a strong reference is intended.',
    );

    this.bucket = new Bucket(this, 'Site', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Only built files live here; the next deploy uploads them again.
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });
    // Cast: Bucket's optional getters do not satisfy exactOptionalPropertyTypes.
    const siteBucket = this.bucket as unknown as IBucket;

    // CloudFront certificates must be in us-east-1 (decision 0004).
    const redirects = props.redirects ?? [];
    const certificate = new Certificate(this, 'Certificate', {
      domainName: props.domain,
      ...(redirects.length > 0
        ? {
            subjectAlternativeNames: redirects.map((r) => r.domain),
            validation: CertificateValidation.fromDnsMultiZone(
              Object.fromEntries([
                [props.domain, props.zone],
                ...redirects.map((r) => [r.domain, r.zone] as const),
              ]),
            ),
          }
        : { validation: CertificateValidation.fromDns(props.zone) }),
    });
    // Its id is from when it only redirected; a new one would replace prod's function.
    const viewerRequest = new EdgeFunction(this, 'Redirect', {
      comment: `Rendered pages (#603), and 301 to ${props.domain} (decision 0032)`,
      runtime: FunctionRuntime.JS_2_0,
      code: FunctionCode.fromInline(viewerRequestCode(props.domain)),
    });

    const headers = new ResponseHeadersPolicy(this, 'SecurityHeaders', {
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: webCsp(
            signIn?.region,
            signInParameters
              ? StringParameter.valueForStringParameter(this, signInParameters.connectSrc)
              : undefined,
          ),
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: { frameOption: HeadersFrameOption.DENY, override: true },
        referrerPolicy: {
          referrerPolicy: HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
      // #167 (ZAP baseline): browser features the app never uses are off (it does write to the
      // clipboard, so that stays); the site keeps its own window (no other site's page shares its
      // browsing context) and its files load only on its own pages. Cross-Origin-Embedder-Policy is
      // not set: the app needs no cross-origin isolation, and it would make every cross-origin
      // file a page loads opt in.
      customHeadersBehavior: {
        customHeaders: [
          { header: 'Permissions-Policy', value: PERMISSIONS_POLICY, override: true },
          { header: 'Cross-Origin-Opener-Policy', value: 'same-origin', override: true },
          { header: 'Cross-Origin-Resource-Policy', value: 'same-origin', override: true },
          ...(props.searchable ? [] : [{ ...NOINDEX_HEADER, override: true }]),
        ],
      },
      // S3's own `Server: AmazonS3` says nothing useful to a visitor.
      removeHeaders: ['Server'],
    });

    this.distribution = new Distribution(this, 'Cdn', {
      comment: `JobDeputy web app (${props.domain})`,
      domainNames: [props.domain, ...redirects.map((r) => r.domain)],
      certificate,
      defaultRootObject: 'index.html',
      defaultBehavior: {
        origin: S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD,
        responseHeadersPolicy: headers,
        compress: true,
        functionAssociations: [
          { function: viewerRequest, eventType: FunctionEventType.VIEWER_REQUEST },
        ],
      },
      // No file at this path and not one of the app's addresses (viewerRequestCode): a real 404,
      // with the app as its page. The bucket is private, so a missing object answers 403, not 404.
      errorResponses: [403, 404].map((httpStatus) => ({
        httpStatus,
        responseHttpStatus: 404,
        responsePagePath: '/index.html',
        ttl: Duration.seconds(0),
      })),
      // The cheapest edge set (North America and Europe); others are served from there.
      priceClass: PriceClass.PRICE_CLASS_100,
      httpVersion: HttpVersion.HTTP2_AND_3,
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
    });

    const target = RecordTarget.fromAlias(new CloudFrontTarget(this.distribution));
    const site = props.recordId ?? 'Site';
    new ARecord(this, `${site}A`, { zone: props.zone, target });
    new AaaaRecord(this, `${site}Aaaa`, { zone: props.zone, target });
    for (const r of redirects) {
      const label = r.domain.split('.')[0] ?? 'Redirect';
      const id = r.recordId ?? label.charAt(0).toUpperCase() + label.slice(1);
      // At its zone's apex when the zone is its own, else a name in the site's zone.
      const recordName = r.zone === props.zone ? r.domain : undefined;
      new ARecord(this, `${id}A`, { zone: r.zone, target, ...(recordName ? { recordName } : {}) });
      new AaaaRecord(this, `${id}Aaaa`, {
        zone: r.zone,
        target,
        ...(recordName ? { recordName } : {}),
      });
    }

    if (props.contentDir) {
      const build = Source.asset(
        props.contentDir,
        props.searchable ? {} : { exclude: ['robots.txt'] },
      );
      // Decision 0005: the upload function's logs are kept 14 days.
      const logGroup = new LogGroup(this, 'ContentLogs', {
        retention: RetentionDays.TWO_WEEKS,
        removalPolicy: RemovalPolicy.DESTROY,
      });
      // The built scripts and styles, named by their content. First, so no page ever asks for one
      // that isn't there yet; and the earlier releases' stay, for the tabs still open on them (the
      // signed-in pages load when they are needed). Never expire them by age: a file still in use
      // may be as old as the last release.
      const assets = new BucketDeployment(this, 'Assets', {
        sources: [build],
        destinationBucket: siteBucket,
        exclude: ['*'],
        include: [`${ASSETS}/*`],
        prune: false,
        // A name never gets other content.
        cacheControl: [CacheControl.fromString('public, max-age=31536000, immutable')],
        logGroup,
      });
      const content = new BucketDeployment(this, 'Content', {
        sources: [
          build,
          ...(props.searchable ? [] : [Source.data('robots.txt', UNLISTED_ROBOTS_TXT)]),
          // Fetched with cache: 'no-store' (src/lib/auth/amplify.ts), so browsers never keep it;
          // each deploy clears CloudFront's copy.
          ...(signInParameters
            ? [
                Source.data(
                  'config.json',
                  StringParameter.valueForStringParameter(this, signInParameters.config),
                ),
              ]
            : []),
        ],
        destinationBucket: siteBucket,
        // Every deploy replaces all the rest of the site; one '/*' invalidation counts as one path
        // (1,000 free a month).
        exclude: [`${ASSETS}/*`],
        distribution: this.distribution,
        distributionPaths: ['/*'],
        prune: true,
        logGroup,
      });
      content.node.addDependency(assets);
    }

    new CfnOutput(this, 'SiteUrl', { value: `https://${props.domain}` });
    new CfnOutput(this, 'DistributionId', { value: this.distribution.distributionId });
  }
}

/**
 * The cell's web config parameters, once the site can read them: the cell writes them (a shared stack),
 * both stacks are in the same known Region, and their accounts are both given and equal, or both
 * left to the deploy's credentials (as in local synths). The site then deploys after the cell.
 */
function checkedSignIn(site: Stack, cell: CellStack): WebConfig {
  if (!cell.webConfig) {
    throw new Error(`${cell.stackName} writes no web config (a personal or PR stack).`);
  }
  if (Token.isUnresolved(site.region) || Token.isUnresolved(cell.region)) {
    throw new Error(
      `${site.stackName} and ${cell.stackName} need a known Region to sign people in.`,
    );
  }
  if (cell.region !== site.region) {
    throw new Error(
      `The site in ${site.region} cannot sign people in to a cell in ${cell.region}.`,
    );
  }
  const siteAccount = !Token.isUnresolved(site.account);
  const cellAccount = !Token.isUnresolved(cell.account);
  if (siteAccount !== cellAccount) {
    throw new Error(`${site.stackName} and ${cell.stackName} need their accounts given alike.`);
  }
  if (siteAccount && site.account !== cell.account) {
    throw new Error(`${site.stackName} and ${cell.stackName} must be in the same account.`);
  }
  site.addDependency(cell);
  return cell.webConfig;
}
